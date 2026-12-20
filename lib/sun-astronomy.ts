import { formatHourMinute12h, formatIstDateShort } from "./time";
import { getStandardMeridianDeg } from "./timezone";

export type KeralaSeason =
  | "Winter"
  | "Summer"
  | "Southwest Monsoon"
  | "Northeast Monsoon";

export interface SolarPosition {
  dateStr: string;
  month: number;
  day: number;
  minuteOfDay: number;
  time12h: string;
  shortDateLabel: string;
  season: KeralaSeason;
  elevationDeg: number;
  azimuthDeg: number;
  compassLabel: string;
  isDaylight: boolean;
}

export interface SunPathPoint3D {
  x: number;
  y: number;
  z: number;
  minuteOfDay: number;
  elevationDeg: number;
  azimuthDeg: number;
}

export interface SunWindowBounds {
  sunriseMinute: number;
  sunsetMinute: number;
  sunriseDecimalHour: number;
  sunsetDecimalHour: number;
  startHour: number;
  endHour: number;
  sunriseIso: string;
  sunsetIso: string;
  sunrise12h: string;
  sunset12h: string;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export const DEFAULT_KERALA_LAT = 11.0;
export const DEFAULT_KERALA_LNG = 75.9;

/**
 * Uses synced Deye/plant GPS coordinates when valid, falling back to Kerala defaults only if empty.
 */
export function resolvePlantCoordinates(
  lat?: number | null,
  lng?: number | null
): { latitude: number; longitude: number; isDeyeGps: boolean } {
  const validLat =
    typeof lat === "number" && Number.isFinite(lat) && Math.abs(lat) > 0.01 && Math.abs(lat) <= 90;
  const validLng =
    typeof lng === "number" && Number.isFinite(lng) && Math.abs(lng) > 0.01 && Math.abs(lng) <= 180;

  if (validLat && validLng) {
    return { latitude: lat, longitude: lng, isDeyeGps: true };
  }
  return {
    latitude: DEFAULT_KERALA_LAT,
    longitude: DEFAULT_KERALA_LNG,
    isDeyeGps: false,
  };
}

/**
 * Classifies India/Kerala seasons from the active calendar month.
 */
export function detectSeasonFromMonth(month1To12: number): KeralaSeason {
  if (month1To12 === 12 || month1To12 === 1 || month1To12 === 2) {
    return "Winter";
  }
  if (month1To12 >= 3 && month1To12 <= 5) {
    return "Summer";
  }
  if (month1To12 >= 6 && month1To12 <= 9) {
    return "Southwest Monsoon";
  }
  return "Northeast Monsoon";
}

export function getCompassDirection(azimuthDeg: number): string {
  const normalized = ((azimuthDeg % 360) + 360) % 360;
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const idx = Math.round(normalized / 45) % 8;
  return dirs[idx] ?? "S";
}

function getDayOfYear(year: number, month: number, day: number): number {
  const start = Date.UTC(year, 0, 1);
  const current = Date.UTC(year, month - 1, day);
  return Math.floor((current - start) / 86_400_000) + 1;
}

/**
 * Converts solar day-of-year (1-365) and year into YYYY-MM-DD cleanly.
 */
export function dayOfYearToDateStr(year: number, doy: number): string {
  const safeDoy = Math.min(365, Math.max(1, Math.round(doy)));
  const dt = new Date(Date.UTC(year, 0, safeDoy));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function dateStrToDayOfYear(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return 1;
  return Math.min(365, Math.max(1, getDayOfYear(y, m, d)));
}

/**
 * Calculates real astronomical solar elevation and azimuth (Spencer / NOAA equations)
 * for a local clock timestamp in `plantTimezone` at the plant's GPS coordinates.
 */
export function calculateSolarPosition(params: {
  latitude: number;
  longitude: number;
  dateStr: string;
  minuteOfDay: number;
  plantTimezone?: string | null;
}): SolarPosition {
  const [rawY, rawM, rawD] = params.dateStr.split("-").map(Number);
  const year = rawY || 2026;
  const month = rawM || 12;
  const day = rawD || 14;

  const doy = getDayOfYear(year, month, day);
  const hour24 = Math.floor(params.minuteOfDay / 60) % 24;
  const minute = Math.round(params.minuteOfDay % 60);

  // Fractional year (radians) using local plant clock hour
  const gamma = ((2 * Math.PI) / 365) * (doy - 1 + (hour24 - 12) / 24);

  // Equation of time (minutes)
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));

  // Solar declination angle (radians)
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  // True solar time in minutes using the plant timezone's exact standard meridian
  const meridianDeg = getStandardMeridianDeg(params.plantTimezone, params.dateStr);
  const timeOffsetMin = eqTime + 4 * (params.longitude - meridianDeg);
  const trueSolarTimeMin = (params.minuteOfDay + timeOffsetMin + 1440) % 1440;
  const hourAngleDeg = trueSolarTimeMin / 4 - 180;
  const hourAngleRad = hourAngleDeg * DEG_TO_RAD;
  const latRad = params.latitude * DEG_TO_RAD;

  const cosZenith = Math.min(
    1,
    Math.max(
      -1,
      Math.sin(latRad) * Math.sin(decl) +
        Math.cos(latRad) * Math.cos(decl) * Math.cos(hourAngleRad)
    )
  );
  const zenithRad = Math.acos(cosZenith);
  const elevationDeg = Number((90 - zenithRad * RAD_TO_DEG).toFixed(1));

  // Clockwise azimuth from North (0°=N, 90°=E, 180°=S, 270°=W)
  const denom = Math.cos(latRad) * Math.sin(zenithRad);
  let azimuthDeg = 180;
  if (Math.abs(denom) > 1e-6) {
    const cosAzRaw = Math.min(
      1,
      Math.max(
        -1,
        (Math.sin(latRad) * cosZenith - Math.sin(decl)) / denom
      )
    );
    const azBase = Math.acos(cosAzRaw) * RAD_TO_DEG;
    azimuthDeg = hourAngleDeg > 0 ? (azBase + 180) % 360 : (540 - azBase) % 360;
  }
  const roundedAz = Number(azimuthDeg.toFixed(1));

  return {
    dateStr: params.dateStr,
    month,
    day,
    minuteOfDay: params.minuteOfDay,
    time12h: formatHourMinute12h(hour24, minute),
    shortDateLabel: formatIstDateShort(params.dateStr),
    season: detectSeasonFromMonth(month),
    elevationDeg,
    azimuthDeg: roundedAz,
    compassLabel: getCompassDirection(roundedAz),
    isDaylight: elevationDeg > 0.5,
  };
}

/**
 * Projects solar elevation & azimuth into Three.js world space:
 * +X = East, -X = West, +Y = Up, -Z = North, +Z = South.
 */
export function solarAnglesToWorldPoint(
  elevationDeg: number,
  azimuthDeg: number,
  radius: number,
  minHeight = 0
): { x: number; y: number; z: number } {
  const elRad = elevationDeg * DEG_TO_RAD;
  const azRad = azimuthDeg * DEG_TO_RAD;
  const cosEl = Math.cos(elRad);
  return {
    x: radius * cosEl * Math.sin(azRad),
    y: Math.max(minHeight, radius * Math.sin(elRad)),
    z: -radius * cosEl * Math.cos(azRad),
  };
}

/**
 * Computes astronomical local sunrise & sunset (standard 90.833° refraction horizon)
 * in `plantTimezone` for the plant's GPS coordinates and date.
 */
export function computeSunriseSunsetForDate(params: {
  latitude: number;
  longitude: number;
  dateStr: string;
  plantTimezone?: string | null;
}): SunWindowBounds {
  const [rawY, rawM, rawD] = params.dateStr.split("-").map(Number);
  const year = rawY || 2026;
  const month = rawM || 12;
  const day = rawD || 14;
  const doy = getDayOfYear(year, month, day);

  const gamma = ((2 * Math.PI) / 365) * (doy - 1);
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  const latRad = params.latitude * DEG_TO_RAD;
  const cosHa = Math.min(
    0.999,
    Math.max(
      -0.999,
      Math.cos(90.833 * DEG_TO_RAD) / (Math.cos(latRad) * Math.cos(decl)) -
        Math.tan(latRad) * Math.tan(decl)
    )
  );
  const haDeg = Math.acos(cosHa) * RAD_TO_DEG;
  const meridianDeg = getStandardMeridianDeg(params.plantTimezone, params.dateStr);
  const solarNoonMin = 720 - 4 * (params.longitude - meridianDeg) - eqTime;

  const sunriseMinute = Math.min(
    720,
    Math.max(0, Math.round(solarNoonMin - 4 * haDeg))
  );
  const sunsetMinute = Math.min(
    1439,
    Math.max(sunriseMinute + 60, Math.round(solarNoonMin + 4 * haDeg))
  );

  const srH = Math.floor(sunriseMinute / 60);
  const srM = sunriseMinute % 60;
  const ssH = Math.floor(sunsetMinute / 60);
  const ssM = sunsetMinute % 60;
  const sunriseDecimalHour = Number((sunriseMinute / 60).toFixed(3));
  const sunsetDecimalHour = Number((sunsetMinute / 60).toFixed(3));

  return {
    sunriseMinute,
    sunsetMinute,
    sunriseDecimalHour,
    sunsetDecimalHour,
    startHour: Math.floor(sunriseDecimalHour),
    endHour: Math.ceil(sunsetDecimalHour),
    sunriseIso: `${params.dateStr}T${String(srH).padStart(2, "0")}:${String(srM).padStart(2, "0")}`,
    sunsetIso: `${params.dateStr}T${String(ssH).padStart(2, "0")}:${String(ssM).padStart(2, "0")}`,
    sunrise12h: formatHourMinute12h(srH, srM),
    sunset12h: formatHourMinute12h(ssH, ssM),
  };
}

function parseClockMinutesFromIso(iso?: string | null): number | null {
  if (!iso || typeof iso !== "string") return null;
  const match = iso.match(/T(\d{2}):(\d{2})/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

/**
 * Resolves exact local sunrise-to-sunset window preferring live Weather API timestamps,
 * falling back cleanly to astronomical solar calculation for the plant's GPS coordinates.
 */
export function resolveSunWindow(params: {
  sunriseIso?: string | null;
  sunsetIso?: string | null;
  latitude: number;
  longitude: number;
  dateStr: string;
  plantTimezone?: string | null;
}): SunWindowBounds {
  const astro = computeSunriseSunsetForDate({
    latitude: params.latitude,
    longitude: params.longitude,
    dateStr: params.dateStr,
    plantTimezone: params.plantTimezone,
  });

  const apiSrMin = parseClockMinutesFromIso(params.sunriseIso);
  const apiSsMin = parseClockMinutesFromIso(params.sunsetIso);
  if (apiSrMin === null || apiSsMin === null || apiSsMin <= apiSrMin + 60) {
    return astro;
  }

  const srH = Math.floor(apiSrMin / 60);
  const srM = apiSrMin % 60;
  const ssH = Math.floor(apiSsMin / 60);
  const ssM = apiSsMin % 60;
  const sunriseDecimalHour = Number((apiSrMin / 60).toFixed(3));
  const sunsetDecimalHour = Number((apiSsMin / 60).toFixed(3));

  return {
    sunriseMinute: apiSrMin,
    sunsetMinute: apiSsMin,
    sunriseDecimalHour,
    sunsetDecimalHour,
    startHour: Math.floor(sunriseDecimalHour),
    endHour: Math.ceil(sunsetDecimalHour),
    sunriseIso: params.sunriseIso!,
    sunsetIso: params.sunsetIso!,
    sunrise12h: formatHourMinute12h(srH, srM),
    sunset12h: formatHourMinute12h(ssH, ssM),
  };
}

/**
 * Generates the single active day's daylight trajectory arc strictly bounded
 * between today's exact sunrise and sunset timestamps.
 */
export function computeSunPathPoints(params: {
  latitude: number;
  longitude: number;
  dateStr: string;
  sunriseMinute?: number;
  sunsetMinute?: number;
  radius?: number;
  stepMinutes?: number;
  plantTimezone?: string | null;
}): SunPathPoint3D[] {
  const radius = params.radius ?? 11.2;
  const step = params.stepMinutes ?? 15;
  const astro = computeSunriseSunsetForDate({
    latitude: params.latitude,
    longitude: params.longitude,
    dateStr: params.dateStr,
    plantTimezone: params.plantTimezone,
  });
  const startMin = params.sunriseMinute ?? astro.sunriseMinute;
  const endMin = params.sunsetMinute ?? astro.sunsetMinute;

  const sampleMinutes: number[] = [startMin];
  for (let m = Math.ceil((startMin + 1) / step) * step; m < endMin; m += step) {
    sampleMinutes.push(m);
  }
  sampleMinutes.push(endMin);

  return sampleMinutes.map((m) => {
    const pos = calculateSolarPosition({
      latitude: params.latitude,
      longitude: params.longitude,
      dateStr: params.dateStr,
      minuteOfDay: m,
      plantTimezone: params.plantTimezone,
    });
    const clampedEl =
      m === startMin || m === endMin ? 0.4 : Math.max(0.4, pos.elevationDeg);
    const world = solarAnglesToWorldPoint(clampedEl, pos.azimuthDeg, radius, 0.16);
    return {
      ...world,
      minuteOfDay: m,
      elevationDeg: pos.elevationDeg,
      azimuthDeg: pos.azimuthDeg,
    };
  });
}

export type RoofFacingDirection =
  | "South"
  | "South-East"
  | "South-West"
  | "East"
  | "West"
  | "North";

/**
 * Estimates daylight simulated PV/AC curves cleanly when the user drags the time/date scrubber.
 * When no external CT sensor is installed (`hasExternalCt = false`), home load is never fabricated.
 */
export function simulateSolarPowerAtTime(params: {
  elevationDeg: number;
  capacityKw: number;
  cloudCoverPct: number;
  hasExternalCt?: boolean;
  baseLoadW?: number;
}): {
  pvDcW: number;
  acOutputW: number;
  homeLoadW: number | null;
  exportW: number;
  importW: number;
} {
  const hasCt = Boolean(params.hasExternalCt);
  const measuredLoadW = hasCt ? Math.max(0, Math.round(params.baseLoadW ?? 0)) : null;

  if (params.elevationDeg <= 1) {
    return {
      pvDcW: 0,
      acOutputW: 0,
      homeLoadW: measuredLoadW,
      exportW: 0,
      importW: measuredLoadW ?? 0,
    };
  }

  const airMassFactor = Math.sin(params.elevationDeg * DEG_TO_RAD);
  const cloudFactor = 1 - Math.min(0.85, Math.max(0, params.cloudCoverPct / 100) * 0.72);
  const acOutputW = Math.round(
    params.capacityKw * 1000 * 0.86 * Math.pow(airMassFactor, 1.15) * cloudFactor
  );
  const pvDcW = acOutputW > 20 ? Math.round(acOutputW / 0.968) : 0;

  if (!hasCt || measuredLoadW === null) {
    return {
      pvDcW,
      acOutputW,
      homeLoadW: null,
      exportW: acOutputW,
      importW: 0,
    };
  }

  const net = acOutputW - measuredLoadW;
  return {
    pvDcW,
    acOutputW,
    homeLoadW: measuredLoadW,
    exportW: Math.max(0, net),
    importW: Math.max(0, -net),
  };
}
