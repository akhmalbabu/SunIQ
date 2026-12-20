export interface PlantDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
  dateStr: string; // YYYY-MM-DD
  time12h: string; // hh:mm AM/PM
  dayOfWeek: number; // 0 = Sun
  timezone: string; // resolved IANA timezone
  tzOffsetMinutes: number; // east of UTC, e.g. 330 for IST, 240 for Dubai
  tzOffsetString: string; // e.g. "+05:30", "+04:00", "-05:00"
  tzAbbr: string; // e.g. "IST", "GST", "GMT", "EST", or "UTC+4"
}

export interface PlantHourAndMinute {
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
}

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const partsFormatterCache = new Map<string, Intl.DateTimeFormat>();
const abbrFormatterCache = new Map<string, Intl.DateTimeFormat>();
const tzValidCache = new Map<string, boolean>();
const coordTzCache = new Map<string, { timezone: string; fetchedAtMs: number }>();

const COORD_TZ_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Checks whether a string is a valid IANA timezone supported by the runtime's Intl API.
 */
export function isValidTimeZone(tz?: string | null): tz is string {
  if (!tz || typeof tz !== "string") return false;
  const trimmed = tz.trim();
  if (!trimmed) return false;
  const cached = tzValidCache.get(trimmed);
  if (cached !== undefined) return cached;

  let valid = false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: trimmed });
    valid = true;
  } catch {
    valid = false;
  }
  tzValidCache.set(trimmed, valid);
  return valid;
}

/**
 * Returns the runtime/browser default IANA timezone via Intl, falling back to UTC.
 */
export function getRuntimeFallbackTimezone(): string {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isValidTimeZone(resolved)) return resolved;
  } catch {
    // ignore Intl fallback errors
  }
  return "UTC";
}

/**
 * Resolves a validated IANA plantTimezone string.
 * Falls back to an optional secondary timezone, then the runtime/browser timezone, then "UTC".
 */
export function resolvePlantTimezone(
  plantTimezone?: string | null,
  fallbackTimezone?: string | null
): string {
  if (isValidTimeZone(plantTimezone)) return plantTimezone.trim();
  if (isValidTimeZone(fallbackTimezone)) return fallbackTimezone.trim();
  return getRuntimeFallbackTimezone();
}

function getPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = partsFormatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    partsFormatterCache.set(timeZone, fmt);
  }
  return fmt;
}

function getAbbrFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = abbrFormatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "short",
    });
    abbrFormatterCache.set(timeZone, fmt);
  }
  return fmt;
}

function toSafeDate(input: Date | string | number | null | undefined): Date {
  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? new Date() : input;
  }
  if (input === null || input === undefined) {
    return new Date();
  }
  const d = new Date(input);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

export function formatHourMinute12h(hour24: number, minute: number): string {
  const safeH = ((Math.floor(hour24) % 24) + 24) % 24;
  const safeM = ((Math.floor(minute) % 60) + 60) % 60;
  const period = safeH >= 12 ? "PM" : "AM";
  const h12 = safeH % 12 === 0 ? 12 : safeH % 12;
  return `${String(h12).padStart(2, "0")}:${String(safeM).padStart(2, "0")} ${period}`;
}

export function formatTimezoneOffsetIso(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const abs = Math.abs(Math.round(offsetMinutes));
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${sign}${hh}:${mm}`;
}

/**
 * Extracts raw calendar/clock fields in the specified IANA timezone using Intl.DateTimeFormat.
 */
function extractRawFields(
  date: Date,
  timeZone: string
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dayOfWeek: number;
} {
  const parts = getPartsFormatter(timeZone).formatToParts(date);
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  let dayOfWeek = 0;

  for (const p of parts) {
    switch (p.type) {
      case "year":
        year = Number(p.value);
        break;
      case "month":
        month = Number(p.value);
        break;
      case "day":
        day = Number(p.value);
        break;
      case "hour": {
        const parsedH = Number(p.value);
        hour = parsedH === 24 ? 0 : parsedH;
        break;
      }
      case "minute":
        minute = Number(p.value);
        break;
      case "second":
        second = Number(p.value);
        break;
      case "weekday":
        dayOfWeek = WEEKDAY_MAP[p.value] ?? 0;
        break;
      default:
        break;
    }
  }

  return { year, month, day, hour, minute, second, dayOfWeek };
}

/**
 * Returns the exact UTC offset in minutes east of UTC at `date` for `plantTimezone`
 * (e.g. +330 for Asia/Kolkata, +240 for Asia/Dubai, -300/-240 for America/New_York).
 */
export function getTimezoneOffsetMinutes(
  date: Date | string | number = new Date(),
  plantTimezone?: string | null
): number {
  const tz = resolvePlantTimezone(plantTimezone);
  const d = toSafeDate(date);
  const f = extractRawFields(d, tz);
  const asUtcMs = Date.UTC(f.year, f.month - 1, f.day, f.hour, f.minute, f.second, 0);
  const actualUtcSecMs = Math.floor(d.getTime() / 1000) * 1000;
  return Math.round((asUtcMs - actualUtcSecMs) / 60_000);
}

const KNOWN_TZ_ABBR: Record<string, string> = {
  "Asia/Kolkata": "IST",
  "Asia/Calcutta": "IST",
  "Asia/Dubai": "GST",
  "Asia/Muscat": "GST",
  "Asia/Riyadh": "AST",
  "Asia/Qatar": "AST",
  "Asia/Kuwait": "AST",
  "Asia/Singapore": "SGT",
  "Asia/Tokyo": "JST",
  "Asia/Shanghai": "CST",
  "Asia/Colombo": "IST",
};

/**
 * Returns a short human-readable timezone abbreviation (e.g., "IST", "GST", "GMT", "BST", "EST").
 */
export function getTimezoneShortLabel(
  plantTimezone?: string | null,
  date: Date | string | number = new Date()
): string {
  const tz = resolvePlantTimezone(plantTimezone);
  if (KNOWN_TZ_ABBR[tz]) return KNOWN_TZ_ABBR[tz];
  try {
    const parts = getAbbrFormatter(tz).formatToParts(toSafeDate(date));
    const namePart = parts.find((p) => p.type === "timeZoneName")?.value;
    if (namePart) {
      return namePart.replace(/^GMT([+-]\d+(?::\d+)?)$/, "UTC$1");
    }
  } catch {
    // ignore
  }
  const offsetMin = getTimezoneOffsetMinutes(date, tz);
  return `UTC${formatTimezoneOffsetIso(offsetMin)}`;
}

/**
 * Returns "YYYY-MM-DD" strictly in the plant's local IANA timezone.
 */
export function getPlantDateString(
  date: Date | string | number = new Date(),
  plantTimezone?: string | null
): string {
  const tz = resolvePlantTimezone(plantTimezone);
  const f = extractRawFields(toSafeDate(date), tz);
  return `${f.year}-${String(f.month).padStart(2, "0")}-${String(f.day).padStart(2, "0")}`;
}

/**
 * Returns local hour (0-23), minute (0-59), and second (0-59) at the plant site.
 */
export function getPlantHourAndMinute(
  date: Date | string | number = new Date(),
  plantTimezone?: string | null
): PlantHourAndMinute {
  const tz = resolvePlantTimezone(plantTimezone);
  const f = extractRawFields(toSafeDate(date), tz);
  return { hour: f.hour, minute: f.minute, second: f.second };
}

/**
 * Alias for `getPlantHourAndMinute` returning `{ hour, minute, second }` in `plantTimezone`.
 */
export function getPlantTimeParts(
  date: Date | string | number = new Date(),
  plantTimezone?: string | null
): PlantHourAndMinute {
  return getPlantHourAndMinute(date, plantTimezone);
}

/**
 * Returns true as soon as 12:00 AM passes in `plantTimezone` since `lastReadingTimestamp`.
 */
export function isNewPlantDay(
  lastReadingTimestamp: Date | string | number | null | undefined,
  plantTimezone?: string | null,
  referenceNow: Date | string | number = new Date()
): boolean {
  if (lastReadingTimestamp === null || lastReadingTimestamp === undefined) {
    return true;
  }
  const lastDate =
    lastReadingTimestamp instanceof Date
      ? lastReadingTimestamp
      : new Date(lastReadingTimestamp);
  if (Number.isNaN(lastDate.getTime())) {
    return true;
  }
  const tz = resolvePlantTimezone(plantTimezone);
  const lastDayStr = getPlantDateString(lastDate, tz);
  const currentDayStr = getPlantDateString(toSafeDate(referenceNow), tz);
  return lastDayStr < currentDayStr;
}

/**
 * Returns complete calendar, clock, and timezone offset parts strictly in `plantTimezone`.
 */
export function getPlantDateParts(
  date: Date | string | number = new Date(),
  plantTimezone?: string | null
): PlantDateParts {
  const tz = resolvePlantTimezone(plantTimezone);
  const d = toSafeDate(date);
  const f = extractRawFields(d, tz);
  const asUtcMs = Date.UTC(f.year, f.month - 1, f.day, f.hour, f.minute, f.second, 0);
  const actualUtcSecMs = Math.floor(d.getTime() / 1000) * 1000;
  const tzOffsetMinutes = Math.round((asUtcMs - actualUtcSecMs) / 60_000);
  const tzOffsetString = formatTimezoneOffsetIso(tzOffsetMinutes);
  const dateStr = `${f.year}-${String(f.month).padStart(2, "0")}-${String(f.day).padStart(2, "0")}`;
  const time12h = formatHourMinute12h(f.hour, f.minute);
  const tzAbbr = getTimezoneShortLabel(tz, d);

  return {
    year: f.year,
    month: f.month,
    day: f.day,
    hour: f.hour,
    minute: f.minute,
    second: f.second,
    dateStr,
    time12h,
    dayOfWeek: f.dayOfWeek,
    timezone: tz,
    tzOffsetMinutes,
    tzOffsetString,
    tzAbbr,
  };
}

/**
 * Formats a timestamp as ISO-8601 with the exact local offset in `plantTimezone`,
 * e.g. "2026-12-21T00:30:00+05:30" or "2026-12-20T23:00:00+04:00".
 */
export function formatPlantIso(
  date: Date | string | number = new Date(),
  plantTimezone?: string | null
): string {
  const p = getPlantDateParts(date, plantTimezone);
  return `${p.dateStr}T${String(p.hour).padStart(2, "0")}:${String(
    p.minute
  ).padStart(2, "0")}:${String(p.second).padStart(2, "0")}${p.tzOffsetString}`;
}

export function formatPlantTime12h(
  input: Date | string | number,
  plantTimezone?: string | null
): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return "--:--";
  return getPlantDateParts(d, plantTimezone).time12h;
}

export function formatPlantDateTime12h(
  input: Date | string | number,
  plantTimezone?: string | null
): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return "--";
  const p = getPlantDateParts(d, plantTimezone);
  return `${MONTH_NAMES[p.month - 1]} ${p.day}, ${p.time12h}`;
}

export function formatPlantDateShort(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  return `${MONTH_NAMES[m - 1]} ${d}`;
}

export function formatPlantDateFull(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  return `${MONTH_NAMES[m - 1]} ${d}, ${y}`;
}

/**
 * Converts a local wall-clock date/time in `plantTimezone` into an exact UTC Date.
 * Performs a two-pass offset adjustment to remain accurate across DST transitions.
 */
export function makePlantDate(
  dateStr: string,
  hour = 0,
  minute = 0,
  second = 0,
  plantTimezone?: string | null
): Date {
  const tz = resolvePlantTimezone(plantTimezone);
  const [y, m, d] = dateStr.split("-").map(Number);
  const baseUtcMs = Date.UTC(y, m - 1, d, hour, minute, second, 0);
  const offset1 = getTimezoneOffsetMinutes(new Date(baseUtcMs), tz);
  const candidate1 = new Date(baseUtcMs - offset1 * 60_000);
  const offset2 = getTimezoneOffsetMinutes(candidate1, tz);
  if (offset2 !== offset1) {
    return new Date(baseUtcMs - offset2 * 60_000);
  }
  return candidate1;
}

/**
 * Returns exact UTC start/end bounds for a calendar date ("YYYY-MM-DD") in `plantTimezone`.
 * Handles 23-hour and 25-hour DST days accurately.
 */
export function getPlantDayBounds(
  dateStr: string,
  plantTimezone?: string | null
): { startUtc: Date; endUtc: Date } {
  const tz = resolvePlantTimezone(plantTimezone);
  const startUtc = makePlantDate(dateStr, 0, 0, 0, tz);
  const nextDateStr = shiftPlantDate(dateStr, 1);
  const nextStartUtc = makePlantDate(nextDateStr, 0, 0, 0, tz);
  const endUtc = new Date(nextStartUtc.getTime() - 1);
  return { startUtc, endUtc };
}

export function shiftPlantDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 0, 0, 0));
  const ny = dt.getUTCFullYear();
  const nm = dt.getUTCMonth() + 1;
  const nd = dt.getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(nd).padStart(2, "0")}`;
}

export function diffDaysPlant(startDateStr: string, endDateStr: string): number {
  const [sy, sm, sd] = startDateStr.split("-").map(Number);
  const [ey, em, ed] = endDateStr.split("-").map(Number);
  const s = Date.UTC(sy, sm - 1, sd);
  const e = Date.UTC(ey, em - 1, ed);
  return Math.round((e - s) / 86_400_000);
}

export function isDaytimeWindowPlant(
  date: Date,
  plantTimezone?: string | null
): boolean {
  const { hour, minute } = getPlantHourAndMinute(date, plantTimezone);
  const minutesOfDay = hour * 60 + minute;
  // 09:00 AM (540) to 04:00 PM (960) local plant time
  return minutesOfDay >= 540 && minutesOfDay <= 960;
}

/**
 * Computes the solar standard meridian longitude (degrees) for a timezone at `date`
 * (e.g., +82.5° for IST UTC+5:30, +60° for Dubai UTC+4:00, 0° for GMT UTC+0).
 */
export function getStandardMeridianDeg(
  plantTimezone?: string | null,
  dateStr?: string
): number {
  const tz = resolvePlantTimezone(plantTimezone);
  const refDate =
    dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
      ? makePlantDate(dateStr, 12, 0, 0, tz)
      : new Date();
  const offsetMinutes = getTimezoneOffsetMinutes(refDate, tz);
  return offsetMinutes / 4;
}

/**
 * Centralized Midnight Rollover & Night Standby Reset rule.
 * As soon as 00:00 local time passes in `plantTimezone` while the inverter is in night standby
 * (no active PV/DC generation on the new local date), immediately resets `todayKwh` and
 * `powerW` (`solarKw`) to 0.0 without mutating historical daily totals.
 */
export function evaluateMidnightStandbyReset(params: {
  lastReadingTimestamp?: Date | string | number | null;
  plantTimezone?: string | null;
  now?: Date;
  powerW: number;
  dcInputW?: number;
  todayKwh: number;
  hasActiveTodayGeneration?: boolean;
}): {
  isNightStandbyNewDay: boolean;
  powerW: number;
  todayKwh: number;
} {
  const tz = resolvePlantTimezone(params.plantTimezone);
  const now = params.now ?? new Date();
  const { hour } = getPlantHourAndMinute(now, tz);
  const safePowerW = Number.isFinite(params.powerW) ? Math.max(0, params.powerW) : 0;
  const safeDcW = Number.isFinite(params.dcInputW ?? 0)
    ? Math.max(0, params.dcInputW ?? 0)
    : 0;
  const safeTodayKwh = Number.isFinite(params.todayKwh)
    ? Math.max(0, params.todayKwh)
    : 0;

  const isNoActivePv = safePowerW <= 25 && safeDcW <= 25;
  const isNewDayFromLastReading = isNewPlantDay(
    params.lastReadingTimestamp,
    tz,
    now
  );

  // Case 1: The reading timestamp is from a previous local calendar date and there is no active PV/DC output.
  if (isNewDayFromLastReading && isNoActivePv) {
    return {
      isNightStandbyNewDay: true,
      powerW: 0,
      todayKwh: 0,
    };
  }

  // Case 2: Past 00:00 local time (pre-dawn 00:00–05:59) in night standby before any generation
  // has been recorded on the new local date, even if the inverter register still echoes yesterday's total.
  if (
    hour < 6 &&
    isNoActivePv &&
    !params.hasActiveTodayGeneration &&
    safeTodayKwh > 0
  ) {
    return {
      isNightStandbyNewDay: true,
      powerW: 0,
      todayKwh: 0,
    };
  }

  return {
    isNightStandbyNewDay: false,
    powerW: safePowerW,
    todayKwh: safeTodayKwh,
  };
}

/**
 * Resolves the exact IANA timezone string for GPS coordinates using Open-Meteo `timezone=auto`.
 * Caches results in memory keyed by rounded coordinates (~1 km resolution).
 */
export async function resolveTimezoneFromCoordinates(
  latitude: number,
  longitude: number
): Promise<string | null> {
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  ) {
    return null;
  }

  const key = `${latitude.toFixed(2)},${longitude.toFixed(2)}`;
  const cached = coordTzCache.get(key);
  if (cached && Date.now() - cached.fetchedAtMs < COORD_TZ_CACHE_TTL_MS) {
    return cached.timezone;
  }

  try {
    const url =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${encodeURIComponent(String(latitude))}` +
      `&longitude=${encodeURIComponent(String(longitude))}` +
      `&current=temperature_2m&timezone=auto&forecast_days=1`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(4500),
      cache: "no-store",
    });
    if (res.ok) {
      const json = (await res.json()) as { timezone?: unknown };
      if (typeof json.timezone === "string" && isValidTimeZone(json.timezone)) {
        const tz = json.timezone.trim();
        coordTzCache.set(key, { timezone: tz, fetchedAtMs: Date.now() });
        return tz;
      }
    }
  } catch {
    // Gracefully return null if offline or unreachable
  }

  return null;
}
