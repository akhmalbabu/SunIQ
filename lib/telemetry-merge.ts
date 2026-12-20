import { TelemetryLog, TelemetryReading } from "@prisma/client";
import { formatHourMinute12h, getIstParts } from "./time";
import { computeSunriseSunsetForDate, resolvePlantCoordinates } from "./sun-astronomy";
import {
  HourlySolarWeather,
  interpolatePredictedPowerForMinute,
  interpolateWeatherForMinute,
} from "./weather-service";

export interface MergedMinuteTelemetry {
  minuteKey: string; // HH:mm
  minuteOfDay: number;
  actualPowerW: number;
  gridVoltageV: number;
  exportPowerW: number;
  importPowerW: number;
  source: "history" | "live";
}

function parseMinuteKey(minuteKey: string): number {
  const [hStr, mStr] = minuteKey.split(":");
  return Number(hStr) * 60 + Number(mStr);
}

/**
 * Merges coarse 5-min Deye history (`TelemetryReading`) with high-resolution
 * 1-minute snapshots (`TelemetryLog`) in chronological plant-local `HH:mm` order,
 * preferring 1-minute `TelemetryLog` entries whenever present.
 */
export function mergeActualMinuteMap(
  readings: Pick<
    TelemetryReading,
    "timestamp" | "powerW" | "gridVoltageV" | "exportPowerW" | "importPowerW"
  >[],
  logs: Pick<
    TelemetryLog,
    "minuteKey" | "generationPowerW" | "gridVoltageV" | "gridPowerW" | "purchasePowerW"
  >[],
  plantTimezone?: string | null
): Map<string, MergedMinuteTelemetry> {
  const map = new Map<string, MergedMinuteTelemetry>();

  for (const r of readings) {
    const p = getIstParts(r.timestamp, plantTimezone);
    const minuteKey = `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
    map.set(minuteKey, {
      minuteKey,
      minuteOfDay: p.hour * 60 + p.minute,
      actualPowerW: Math.round(r.powerW),
      gridVoltageV: Number(r.gridVoltageV.toFixed(1)),
      exportPowerW: Math.round(r.exportPowerW),
      importPowerW: Math.round(r.importPowerW),
      source: "history",
    });
  }

  for (const log of logs) {
    if (!/^\d{2}:\d{2}$/.test(log.minuteKey)) continue;
    map.set(log.minuteKey, {
      minuteKey: log.minuteKey,
      minuteOfDay: parseMinuteKey(log.minuteKey),
      actualPowerW: Math.round(log.generationPowerW),
      gridVoltageV: Number(log.gridVoltageV.toFixed(1)),
      exportPowerW: Math.round(log.gridPowerW),
      importPowerW: Math.round(log.purchasePowerW),
      source: "live",
    });
  }

  return map;
}

/**
 * Calibrates the merged intraday power curve (W) against Deye's official hardware
 * daily generation counter (`officialDayKwh`) via trapezoidal integration so the
 * integrated curve area matches the inverter accumulator cleanly.
 */
export function calibrateIntradayActualMap(
  actualMap: Map<string, MergedMinuteTelemetry>,
  officialDayKwh?: number | null,
  capacityKw?: number | null
): Map<string, MergedMinuteTelemetry> {
  const targetKwh = Number(officialDayKwh ?? 0);
  if (!Number.isFinite(targetKwh) || targetKwh <= 0.05 || actualMap.size < 2) {
    return actualMap;
  }

  const sorted = Array.from(actualMap.values()).sort(
    (a, b) => a.minuteOfDay - b.minuteOfDay
  );

  let integratedKwh = 0;
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    const dtMin = curr.minuteOfDay - prev.minuteOfDay;
    if (dtMin <= 0 || dtMin > 90) continue;
    const avgKw = (prev.actualPowerW + curr.actualPowerW) / 2000;
    integratedKwh += avgKw * (dtMin / 60);
  }

  if (integratedKwh <= 0.05) {
    return actualMap;
  }

  const rawScale = targetKwh / integratedKwh;
  const scale = Math.min(1.35, Math.max(0.7, rawScale));
  if (Math.abs(scale - 1) < 0.015) {
    return actualMap;
  }

  const maxPlausibleW =
    capacityKw && capacityKw > 0 ? Math.round(capacityKw * 1080) : 15000;

  const calibrated = new Map<string, MergedMinuteTelemetry>();
  for (const [k, pt] of actualMap) {
    calibrated.set(k, {
      ...pt,
      actualPowerW: Math.min(maxPlausibleW, Math.round(pt.actualPowerW * scale)),
    });
  }
  return calibrated;
}

/**
 * Collects sorted minute-of-day timeline keys combining recorded telemetry minutes
 * with forecast skeleton intervals, without injecting fake null breaks between close samples.
 */
function buildUnifiedTimelineMinutes(
  actualMap: Map<string, MergedMinuteTelemetry>,
  startMin: number,
  endMin: number,
  skeletonStepMin: number
): number[] {
  const recordedMins = Array.from(actualMap.values())
    .map((v) => v.minuteOfDay)
    .filter((m) => m >= startMin && m <= endMin)
    .sort((a, b) => a - b);

  const uniqueRecorded = Array.from(new Set(recordedMins));
  const firstActual = uniqueRecorded[0] ?? Infinity;
  const lastActual = uniqueRecorded[uniqueRecorded.length - 1] ?? -Infinity;

  const timelineSet = new Set<number>(uniqueRecorded);

  for (let m = startMin; m <= endMin; m += skeletonStepMin) {
    if (timelineSet.has(m)) continue;

    if (uniqueRecorded.length === 0 || m < firstActual || m > lastActual) {
      timelineSet.add(m);
      continue;
    }

    // Only keep an empty skeleton gap inside recorded hours when there is a real outage (>= 20 min)
    let prev = firstActual;
    let next = lastActual;
    for (let i = 0; i < uniqueRecorded.length; i++) {
      if (uniqueRecorded[i] < m) prev = uniqueRecorded[i];
      if (uniqueRecorded[i] > m) {
        next = uniqueRecorded[i];
        break;
      }
    }
    if (next - prev >= 20 && m - prev >= 10 && next - m >= 10) {
      timelineSet.add(m);
    }
  }

  return Array.from(timelineSet).sort((a, b) => a - b);
}

export function buildCombinedIntradaySeries(params: {
  readings: Pick<
    TelemetryReading,
    "timestamp" | "powerW" | "gridVoltageV" | "exportPowerW" | "importPowerW"
  >[];
  logs: Pick<
    TelemetryLog,
    "minuteKey" | "generationPowerW" | "gridVoltageV" | "gridPowerW" | "purchasePowerW"
  >[];
  hourlyForSelected: HourlySolarWeather[];
  synthesizeFallbackW: (hour24: number, minute: number) => number;
  voltageThresholdV: number;
  officialDayKwh?: number | null;
  capacityKw?: number | null;
  startHour?: number;
  endHour?: number;
  plantTimezone?: string | null;
}) {
  const actualMap = calibrateIntradayActualMap(
    mergeActualMinuteMap(params.readings, params.logs, params.plantTimezone),
    params.officialDayKwh,
    params.capacityKw
  );
  const fallbackSunWin = computeSunriseSunsetForDate({
    ...resolvePlantCoordinates(null, null),
    dateStr: getIstParts(new Date(), params.plantTimezone).dateStr,
    plantTimezone: params.plantTimezone,
  });
  const minHour =
    params.startHour ??
    (params.hourlyForSelected.length > 0
      ? Math.min(...params.hourlyForSelected.map((h) => h.hour))
      : fallbackSunWin.startHour);
  const maxHour =
    params.endHour ??
    (params.hourlyForSelected.length > 0
      ? Math.max(...params.hourlyForSelected.map((h) => h.hour))
      : fallbackSunWin.endHour);
  const timeline = buildUnifiedTimelineMinutes(
    actualMap,
    minHour * 60,
    Math.min(23 * 60 + 59, maxHour * 60),
    15
  );

  return timeline.map((m) => {
    const h = Math.floor(m / 60);
    const min = m % 60;
    const key = `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
    const rec = actualMap.get(key);
    const predW =
      params.hourlyForSelected.length > 0
        ? interpolatePredictedPowerForMinute(params.hourlyForSelected, h, min)
        : params.synthesizeFallbackW(h, min);

    return {
      timeKey: key,
      timeLabel: formatHourMinute12h(h, min),
      actualPowerW: rec ? rec.actualPowerW : null,
      predictedPowerW: predW,
      gridVoltageV: rec ? rec.gridVoltageV : null,
      voltageThresholdV: params.voltageThresholdV,
    };
  });
}

export interface WeatherCurvePoint {
  timeKey: string;
  hour: number;
  timeLabel12h: string;
  tempC: number;
  cloudCoverPct: number;
  irradianceWm2: number;
  predictedPowerW: number;
  actualPowerW: number | null;
}

export function buildWeatherMergedCurve(params: {
  readings: Pick<
    TelemetryReading,
    "timestamp" | "powerW" | "gridVoltageV" | "exportPowerW" | "importPowerW"
  >[];
  logs: Pick<
    TelemetryLog,
    "minuteKey" | "generationPowerW" | "gridVoltageV" | "gridPowerW" | "purchasePowerW"
  >[];
  selectedHourly: HourlySolarWeather[];
  isFuture: boolean;
  officialDayKwh?: number | null;
  capacityKw?: number | null;
  startHour?: number;
  endHour?: number;
  plantTimezone?: string | null;
}): WeatherCurvePoint[] {
  const fallbackSunWin = computeSunriseSunsetForDate({
    ...resolvePlantCoordinates(null, null),
    dateStr: getIstParts(new Date(), params.plantTimezone).dateStr,
    plantTimezone: params.plantTimezone,
  });
  const minHour =
    params.startHour ??
    (params.selectedHourly.length > 0
      ? Math.min(...params.selectedHourly.map((h) => h.hour))
      : fallbackSunWin.startHour);
  const maxHour =
    params.endHour ??
    (params.selectedHourly.length > 0
      ? Math.max(...params.selectedHourly.map((h) => h.hour))
      : fallbackSunWin.endHour);
  const dayHours = params.selectedHourly.filter(
    (h) => h.hour >= minHour && h.hour <= maxHour
  );

  if (params.isFuture || (params.readings.length === 0 && params.logs.length === 0)) {
    return dayHours.map((h) => ({
      timeKey: `${String(h.hour).padStart(2, "0")}:00`,
      hour: h.hour,
      timeLabel12h: h.timeLabel12h,
      tempC: h.tempC,
      cloudCoverPct: h.cloudCoverPct,
      irradianceWm2: h.irradianceWm2,
      predictedPowerW: h.predictedPowerW,
      actualPowerW: null,
    }));
  }

  const actualMap = calibrateIntradayActualMap(
    mergeActualMinuteMap(params.readings, params.logs, params.plantTimezone),
    params.officialDayKwh,
    params.capacityKw
  );
  const timeline = buildUnifiedTimelineMinutes(
    actualMap,
    minHour * 60,
    Math.min(23 * 60 + 59, maxHour * 60),
    60
  );

  return timeline.map((m) => {
    const h = Math.floor(m / 60);
    const min = m % 60;
    const key = `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
    const rec = actualMap.get(key);
    const w = interpolateWeatherForMinute(dayHours, h, min);

    return {
      timeKey: key,
      hour: h,
      timeLabel12h: formatHourMinute12h(h, min),
      tempC: w.tempC,
      cloudCoverPct: w.cloudCoverPct,
      irradianceWm2: w.irradianceWm2,
      predictedPowerW: w.predictedPowerW,
      actualPowerW: rec ? rec.actualPowerW : null,
    };
  });
}
