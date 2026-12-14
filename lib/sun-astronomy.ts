import { formatHourMinute12h, formatIstDateShort } from "./time";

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

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const IST_MERIDIAN_DEG = 82.5;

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
 * for an Indian Standard Time (IST = UTC+5:30) timestamp at the plant's GPS coordinates.
 */
export function calculateSolarPosition(params: {
  latitude: number;
  longitude: number;
  dateStr: string;
  minuteOfDay: number;
}): SolarPosition {
  const [rawY, rawM, rawD] = params.dateStr.split("-").map(Number);
  const year = rawY || 2026;
  const month = rawM || 12;
  const day = rawD || 14;

  const doy = getDayOfYear(year, month, day);
  const hour24 = Math.floor(params.minuteOfDay / 60) % 24;
  const minute = Math.round(params.minuteOfDay % 60);

  // Fractional year (radians) using local IST clock hour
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

  // True solar time in minutes (IST standard meridian = 82.5° E)
  const timeOffsetMin = eqTime + 4 * (params.longitude - IST_MERIDIAN_DEG);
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
 * Generates the single active day's daylight trajectory arc (sunrise to sunset).
 */
export function computeSunPathPoints(params: {
  latitude: number;
  longitude: number;
  dateStr: string;
  radius?: number;
  stepMinutes?: number;
}): SunPathPoint3D[] {
  const radius = params.radius ?? 11.2;
  const step = params.stepMinutes ?? 15;
  const pts: SunPathPoint3D[] = [];

  for (let m = 300; m <= 1170; m += step) {
    const pos = calculateSolarPosition({
      latitude: params.latitude,
      longitude: params.longitude,
      dateStr: params.dateStr,
      minuteOfDay: m,
    });
    if (pos.elevationDeg >= -1.5) {
      const world = solarAnglesToWorldPoint(
        Math.max(0.2, pos.elevationDeg),
        pos.azimuthDeg,
        radius,
        0.18
      );
      pts.push({
        ...world,
        minuteOfDay: m,
        elevationDeg: pos.elevationDeg,
        azimuthDeg: pos.azimuthDeg,
      });
    }
  }

  return pts;
}

/**
 * Estimates daylight simulated PV/AC curves cleanly when the user drags the time/date scrubber.
 */
export function simulateSolarPowerAtTime(params: {
  elevationDeg: number;
  capacityKw: number;
  cloudCoverPct: number;
  baseLoadW: number;
}): {
  pvDcW: number;
  acOutputW: number;
  homeLoadW: number;
  exportW: number;
  importW: number;
} {
  if (params.elevationDeg <= 1) {
    const loadW = Math.max(0, Math.round(params.baseLoadW));
    return {
      pvDcW: 0,
      acOutputW: 0,
      homeLoadW: loadW,
      exportW: 0,
      importW: loadW,
    };
  }

  const airMassFactor = Math.sin(params.elevationDeg * DEG_TO_RAD);
  const cloudFactor = 1 - Math.min(0.85, Math.max(0, params.cloudCoverPct / 100) * 0.72);
  const acOutputW = Math.round(
    params.capacityKw * 1000 * 0.86 * Math.pow(airMassFactor, 1.15) * cloudFactor
  );
  const pvDcW = acOutputW > 20 ? Math.round(acOutputW / 0.968) : 0;
  const homeLoadW = Math.max(0, Math.round(params.baseLoadW));
  const net = acOutputW - homeLoadW;

  return {
    pvDcW,
    acOutputW,
    homeLoadW,
    exportW: Math.max(0, net),
    importW: Math.max(0, -net),
  };
}
