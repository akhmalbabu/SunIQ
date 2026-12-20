import {
  evaluateMidnightStandbyReset,
  formatPlantIso,
  getPlantDateString,
  getPlantTimeParts,
  resolvePlantTimezone,
} from "./timezone";

export const DEFAULT_CAPACITY_KW = 5.0;
export const DEFAULT_VOLTAGE_LIMIT_V = 264.0;
export const DEFAULT_SUNRISE_MINUTE = 360; // 06:00 local fallback
export const DEFAULT_SUNSET_MINUTE = 1110; // 18:30 local fallback
export const ACTIVE_GENERATION_THRESHOLD_W = 25;

/**
 * Guarantees a finite number. Rejects NaN, Infinity, null, undefined, and strings with units.
 */
export function safeFinite(value: unknown, fallback = 0): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

/**
 * Rounds a value strictly to a finite number with `decimals` precision (normalizing -0 to 0).
 */
export function roundTo(value: unknown, decimals = 2, fallback = 0): number {
  const safe = safeFinite(value, fallback);
  const factor = Math.pow(10, Math.max(0, Math.floor(decimals)));
  const rounded = Math.round(safe * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Normalizes a raw power reading to Watts (W) strictly from its reported unit.
 * Distinguishes milliwatts ("mW") from megawatts ("MW").
 */
export function normalizePowerToWatts(rawValue: unknown, rawUnit?: string | null): number {
  const val = safeFinite(rawValue, 0);
  const unit = (rawUnit ?? "").trim();
  if (!unit) return val;
  if (unit === "mW") return val / 1000;
  if (unit === "MW" || unit.toLowerCase() === "mw" && unit.startsWith("M")) return val * 1_000_000;
  const lower = unit.toLowerCase();
  if (lower === "kw") return val * 1000;
  if (lower === "w") return val;
  return val;
}

/**
 * Normalizes a raw energy reading to kilowatt-hours (kWh) strictly from its reported unit.
 */
export function normalizeEnergyToKwh(rawValue: unknown, rawUnit?: string | null): number {
  const val = safeFinite(rawValue, 0);
  const lower = (rawUnit ?? "").trim().toLowerCase();
  if (!lower || lower === "kwh") return val;
  if (lower === "wh") return val / 1000;
  if (lower === "mwh") return val * 1000;
  if (lower === "gwh") return val * 1_000_000;
  return val;
}

/**
 * Normalizes a raw voltage reading to Volts (V).
 */
export function normalizeVoltageToVolts(rawValue: unknown, rawUnit?: string | null): number {
  const val = safeFinite(rawValue, 0);
  const lower = (rawUnit ?? "").trim().toLowerCase();
  if (!lower || lower === "v") return val;
  if (lower === "mv") return val / 1000;
  if (lower === "kv") return val * 1000;
  return val;
}

/**
 * Normalizes a raw current reading to Amperes (A).
 */
export function normalizeCurrentToAmps(rawValue: unknown, rawUnit?: string | null): number {
  const val = safeFinite(rawValue, 0);
  const lower = (rawUnit ?? "").trim().toLowerCase();
  if (!lower || lower === "a") return val;
  if (lower === "ma") return val / 1000;
  if (lower === "ka") return val * 1000;
  return val;
}

/**
 * Normalizes a raw frequency reading to Hertz (Hz).
 */
export function normalizeFrequencyToHz(rawValue: unknown, rawUnit?: string | null): number {
  const val = safeFinite(rawValue, 0);
  const lower = (rawUnit ?? "").trim().toLowerCase();
  if (!lower || lower === "hz") return val;
  if (lower === "khz") return val * 1000;
  return val;
}

/**
 * Converts Watts (W) to Kilowatts (kW) with consistent 2-decimal rounding.
 */
export function wattsToKw(watts: unknown): number {
  return roundTo(Math.max(0, safeFinite(watts, 0)) / 1000, 2);
}

/**
 * Computes normalized sunrise-to-sunset solar day progress in [0, 1] strictly in `plantTimezone`.
 */
export function computeSolarDayProgress(params: {
  plantTimezone?: string | null;
  sunriseMinute?: number | null;
  sunsetMinute?: number | null;
  now?: Date;
}): number {
  const tz = resolvePlantTimezone(params.plantTimezone);
  const now = params.now ?? new Date();
  const { hour, minute } = getPlantTimeParts(now, tz);
  const nowMinute = hour * 60 + minute;
  const sunrise = safeFinite(params.sunriseMinute, DEFAULT_SUNRISE_MINUTE);
  const sunset = safeFinite(params.sunsetMinute, DEFAULT_SUNSET_MINUTE);
  if (sunset <= sunrise) return 0;
  const raw = (nowMinute - sunrise) / (sunset - sunrise);
  return roundTo(Math.min(1, Math.max(0, raw)), 2);
}

/**
 * Shared plant name formatter so dashboard, Mac menu bar, and widgets display the same title.
 */
export function formatWidgetPlantName(
  plantName?: string | null,
  capacityKw?: number | null
): string {
  const cap = safeFinite(capacityKw, DEFAULT_CAPACITY_KW);
  const safeCap = cap > 0 ? cap : DEFAULT_CAPACITY_KW;
  const rawName = plantName?.trim() ?? "";
  if (!rawName || rawName === "My Solar Plant") {
    return `${safeCap.toFixed(1)} kWp Deye Inverter`;
  }
  if (/kw/i.test(rawName)) return rawName;
  return `${safeCap.toFixed(1)} kWp ${rawName}`;
}

/**
 * Shared status classifier used by both the main dashboard and `/api/widget/summary`.
 */
export function resolveSolarSystemStatus(params: {
  deyeConnected: boolean;
  isOk: boolean;
  isStale: boolean;
  isNightStandbyReset: boolean;
  powerW: number;
  exportPowerW: number;
  importPowerW: number;
  externalCtInstalled: boolean;
  acVoltage: number;
  voltageLimit: number;
  localHour: number;
  hasData: boolean;
}): string {
  if (!params.deyeConnected && !params.isOk) {
    return "Offline";
  }
  if (params.acVoltage > 0 && params.voltageLimit > 0 && params.acVoltage >= params.voltageLimit) {
    return "Over-Voltage Alert";
  }
  if (params.isStale && params.powerW <= 0 && params.acVoltage <= 0) {
    return "Offline";
  }
  if (
    !params.isNightStandbyReset &&
    (params.exportPowerW > 15 ||
      (!params.externalCtInstalled && params.powerW >= ACTIVE_GENERATION_THRESHOLD_W))
  ) {
    return "Exporting to KSEB";
  }
  if (params.externalCtInstalled && params.importPowerW > 15) {
    return "Importing from KSEB";
  }
  if (!params.isNightStandbyReset && params.powerW >= ACTIVE_GENERATION_THRESHOLD_W) {
    return "Generating";
  }
  if (!params.hasData) {
    return "Awaiting Sync";
  }
  if (params.localHour >= 6 && params.localHour < 18) {
    return "Low Light";
  }
  return "Grid Standby";
}

export interface UnifiedSolarMetricsInput {
  plantTimezone?: string | null;
  now?: Date;
  lastReadingTimestamp?: Date | string | number | null;
  powerW: unknown;
  dcInputW?: unknown;
  todayKwh: unknown;
  targetKwh: unknown;
  gridVoltageV?: unknown;
  acVoltageV?: unknown;
  acCurrentA?: unknown;
  gridCurrentA?: unknown;
  pvVoltageV?: unknown;
  pvCurrentA?: unknown;
  exportPowerW?: unknown;
  importPowerW?: unknown;
  externalCtInstalled?: boolean;
  voltageThreshold?: unknown;
  sunriseMinute?: number | null;
  sunsetMinute?: number | null;
  hasActiveTodayGeneration?: boolean;
  deyeConnected?: boolean;
  isOk?: boolean;
  isStale?: boolean;
  hasData?: boolean;
}

export interface UnifiedSolarMetrics {
  timezone: string;
  localDate: string;
  localTime: string;
  solarKw: number;
  powerW: number;
  dcInputW: number;
  todayKwh: number;
  targetKwh: number;
  acVoltage: number;
  acCurrent: number;
  pvVoltage: number;
  pvCurrent: number;
  voltageLimit: number;
  isVoltageAlert: boolean;
  isGenerating: boolean;
  isNightStandbyReset: boolean;
  status: string;
  solarProgress: number;
}

/**
 * Single Source of Truth for ALL solar values displayed across the website dashboard,
 * Mac menu bar, and `/api/widget/summary`.
 */
export function computeUnifiedSolarMetrics(
  input: UnifiedSolarMetricsInput
): UnifiedSolarMetrics {
  const timezone = resolvePlantTimezone(input.plantTimezone);
  const now = input.now ?? new Date();
  const localDate = getPlantDateString(now, timezone);
  const localTime = formatPlantIso(now, timezone);
  const { hour: localHour } = getPlantTimeParts(now, timezone);

  const rawPowerW = Math.max(0, Math.round(safeFinite(input.powerW, 0)));
  const rawDcInputW = Math.max(0, Math.round(safeFinite(input.dcInputW, 0)));
  const rawTodayKwh = Math.max(0, safeFinite(input.todayKwh, 0));
  const targetKwh = roundTo(Math.max(0, safeFinite(input.targetKwh, 0)), 2);

  // Apply Midnight Rollover & Night Standby Reset strictly in plantTimezone
  const standby = evaluateMidnightStandbyReset({
    lastReadingTimestamp: input.lastReadingTimestamp,
    plantTimezone: timezone,
    now,
    powerW: rawPowerW,
    dcInputW: rawDcInputW,
    todayKwh: rawTodayKwh,
    hasActiveTodayGeneration: input.hasActiveTodayGeneration,
  });

  const powerW = Math.max(0, Math.round(standby.powerW));
  const solarKw = wattsToKw(powerW);
  const todayKwh = roundTo(Math.max(0, standby.todayKwh), 2);
  const isGenerating = powerW >= ACTIVE_GENERATION_THRESHOLD_W;

  const gridV = safeFinite(input.gridVoltageV, 0);
  const fallbackAcV = safeFinite(input.acVoltageV, 0);
  const acVoltage = roundTo(Math.max(0, gridV > 0 ? gridV : fallbackAcV), 1);

  const rawAcA = safeFinite(input.acCurrentA, 0);
  const fallbackGridA = safeFinite(input.gridCurrentA, 0);
  const acCurrent = roundTo(Math.max(0, rawAcA > 0 ? rawAcA : fallbackGridA), 2);

  const pvVoltage = roundTo(Math.max(0, safeFinite(input.pvVoltageV, 0)), 1);
  const pvCurrent = roundTo(Math.max(0, safeFinite(input.pvCurrentA, 0)), 2);

  const rawLimit = safeFinite(input.voltageThreshold, DEFAULT_VOLTAGE_LIMIT_V);
  const voltageLimit = roundTo(rawLimit > 0 ? rawLimit : DEFAULT_VOLTAGE_LIMIT_V, 1);
  const isVoltageAlert = acVoltage > 0 && acVoltage >= voltageLimit;

  const exportPowerW = Math.max(0, Math.round(safeFinite(input.exportPowerW, 0)));
  const importPowerW = Math.max(0, Math.round(safeFinite(input.importPowerW, 0)));

  const status = resolveSolarSystemStatus({
    deyeConnected: Boolean(input.deyeConnected ?? true),
    isOk: Boolean(input.isOk ?? true),
    isStale: Boolean(input.isStale ?? false),
    isNightStandbyReset: standby.isNightStandbyNewDay,
    powerW,
    exportPowerW: standby.isNightStandbyNewDay ? 0 : exportPowerW,
    importPowerW,
    externalCtInstalled: Boolean(input.externalCtInstalled),
    acVoltage,
    voltageLimit,
    localHour,
    hasData: Boolean(input.hasData ?? true),
  });

  const solarProgress = computeSolarDayProgress({
    plantTimezone: timezone,
    sunriseMinute: input.sunriseMinute,
    sunsetMinute: input.sunsetMinute,
    now,
  });

  return {
    timezone,
    localDate,
    localTime,
    solarKw,
    powerW,
    dcInputW: standby.isNightStandbyNewDay ? 0 : rawDcInputW,
    todayKwh,
    targetKwh,
    acVoltage,
    acCurrent,
    pvVoltage,
    pvCurrent,
    voltageLimit,
    isVoltageAlert,
    isGenerating,
    isNightStandbyReset: standby.isNightStandbyNewDay,
    status,
    solarProgress,
  };
}
