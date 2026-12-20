import type { HourlySolarWeather } from "./weather-service";
import {
  calculateSolarPosition,
  computeSunriseSunsetForDate,
  getCompassDirection,
  simulateSolarPowerAtTime,
} from "./sun-astronomy";
import { formatHourMinute12h, getIstParts } from "./time";

export type ShadowEdge = "west" | "east" | "south" | "north";

export interface RecurringShadowWindow {
  id: string;
  startMinute: number;
  endMinute: number;
  startTime12h: string;
  endTime12h: string;
  azimuthMinDeg: number;
  azimuthMaxDeg: number;
  compassDirection: string;
  affectedEdge: ShadowEdge;
  avgLossPct: number;
  sampleDays: number;
}

export interface ShadowProfilerResult {
  hasRecurringShading: boolean;
  windows: RecurringShadowWindow[];
  primaryWindow: RecurringShadowWindow | null;
  statusBadge: string;
  panelHealthPct: number | null;
  panelHealthLabel: string;
  clearSamplesCount: number;
}

function compassToEdge(compass: string): ShadowEdge {
  if (compass.includes("W")) return "west";
  if (compass.includes("E")) return "east";
  if (compass.includes("N")) return "north";
  return "south";
}

function estimateClearSkyAcWatts(params: {
  elevationDeg: number;
  tempC: number;
  capacityKw: number;
}): number {
  return simulateSolarPowerAtTime({
    elevationDeg: params.elevationDeg,
    capacityKw: params.capacityKw,
    cloudCoverPct: 8,
    hasExternalCt: false,
  }).acOutputW;
}

export function analyzeShadowProfileAndHealth(params: {
  latitude: number;
  longitude: number;
  capacityKw: number;
  voltageThresholdV: number;
  readings: Array<{
    timestamp: Date;
    powerW: number;
    gridVoltageV: number;
  }>;
  logs: Array<{
    dateStr: string;
    minuteKey: string;
    generationPowerW: number;
    gridVoltageV: number;
  }>;
  hourlyByDateMap: Record<string, HourlySolarWeather[]>;
  plantTimezone?: string | null;
}): ShadowProfilerResult {
  // Deduplicate into 5-minute buckets per plant-local date (logs override older baseline readings)
  const bucketMap = new Map<
    string,
    {
      dateStr: string;
      minuteOfDay: number;
      powerW: number;
      gridVoltageV: number;
    }
  >();

  for (const r of params.readings) {
    const parts = getIstParts(r.timestamp, params.plantTimezone);
    const min5 = Math.floor((parts.hour * 60 + parts.minute) / 5) * 5;
    const key = `${parts.dateStr}:${String(min5).padStart(4, "0")}`;
    bucketMap.set(key, {
      dateStr: parts.dateStr,
      minuteOfDay: min5,
      powerW: Math.max(0, r.powerW),
      gridVoltageV: r.gridVoltageV,
    });
  }

  for (const l of params.logs) {
    const hh = Number(l.minuteKey.slice(0, 2));
    const mm = Number(l.minuteKey.slice(3, 5));
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) continue;
    const min5 = Math.floor((hh * 60 + mm) / 5) * 5;
    const key = `${l.dateStr}:${String(min5).padStart(4, "0")}`;
    bucketMap.set(key, {
      dateStr: l.dateStr,
      minuteOfDay: min5,
      powerW: Math.max(0, l.generationPowerW),
      gridVoltageV: l.gridVoltageV,
    });
  }

  // Group into 30-minute time-of-day buckets for Azimuth + Elevation recurring pattern checks
  interface TimeBucket {
    slotIndex: number; // 0..47
    startMin: number;
    ratios: number[];
    azimuths: number[];
    days: Set<string>;
  }
  const timeBuckets = new Map<number, TimeBucket>();
  const highSunHealthRatios: number[] = [];

  for (const sample of bucketMap.values()) {
    // Skip potential grid outage / over-voltage cutoff points
    const isGridTripOrCut =
      sample.powerW < 45 &&
      (sample.gridVoltageV <= 15 || sample.gridVoltageV >= params.voltageThresholdV);
    if (isGridTripOrCut) continue;

    const sunWin = computeSunriseSunsetForDate({
      latitude: params.latitude,
      longitude: params.longitude,
      dateStr: sample.dateStr,
      plantTimezone: params.plantTimezone,
    });
    if (
      sample.minuteOfDay < sunWin.sunriseMinute + 25 ||
      sample.minuteOfDay > sunWin.sunsetMinute - 25
    ) {
      continue;
    }

    const pos = calculateSolarPosition({
      latitude: params.latitude,
      longitude: params.longitude,
      dateStr: sample.dateStr,
      minuteOfDay: sample.minuteOfDay,
      plantTimezone: params.plantTimezone,
    });
    if (pos.elevationDeg < 10) continue;

    const hour = Math.floor(sample.minuteOfDay / 60);
    const weatherHour = params.hourlyByDateMap[sample.dateStr]?.find(
      (h) => h.hour === hour
    );
    const cloudPct = weatherHour?.cloudCoverPct ?? 20;
    const ambientTempC = weatherHour?.tempC ?? 29;

    // Only analyze low-cloud / clear-sky hours so passing monsoon clouds aren't tagged as shading
    if (cloudPct > 38) continue;

    const clearExpectedW = estimateClearSkyAcWatts({
      elevationDeg: pos.elevationDeg,
      tempC: ambientTempC,
      capacityKw: params.capacityKw,
    });
    if (clearExpectedW < 600) continue;

    const rawRatio = sample.powerW / clearExpectedW;
    const slotIdx = Math.floor(sample.minuteOfDay / 30);
    const tb = timeBuckets.get(slotIdx) ?? {
      slotIndex: slotIdx,
      startMin: slotIdx * 30,
      ratios: [],
      azimuths: [],
      days: new Set<string>(),
    };
    tb.ratios.push(Math.min(1.15, rawRatio));
    tb.azimuths.push(pos.azimuthDeg);
    tb.days.add(sample.dateStr);
    timeBuckets.set(slotIdx, tb);

    // Collect high-sun STC temperature-normalized health scores
    if (
      pos.elevationDeg >= 38 &&
      cloudPct <= 30 &&
      sample.powerW >= params.capacityKw * 280
    ) {
      const approxCellTemp = ambientTempC + 18;
      const tempCorrection = Math.max(
        0.78,
        1 - 0.004 * Math.max(0, approxCellTemp - 25)
      );
      const airMass = Math.sin((pos.elevationDeg * Math.PI) / 180);
      const theoreticalPeakAtElevW =
        params.capacityKw * 1000 * Math.pow(airMass, 1.05) * 0.92 * tempCorrection;
      if (theoreticalPeakAtElevW > 400) {
        const healthPct = (sample.powerW / theoreticalPeakAtElevW) * 100;
        if (healthPct >= 50 && healthPct <= 110) {
          highSunHealthRatios.push(healthPct);
        }
      }
    }
  }

  // Detect recurring shaded 30-min azimuth buckets (observed across >= 2 days, avg < 0.65)
  const shadedSlots = Array.from(timeBuckets.values())
    .filter((tb) => tb.days.size >= 2 && tb.ratios.length >= 3)
    .map((tb) => {
      const avgRatio = tb.ratios.reduce((s, r) => s + r, 0) / tb.ratios.length;
      const minAz = Math.min(...tb.azimuths);
      const maxAz = Math.max(...tb.azimuths);
      const midAz = tb.azimuths.reduce((s, a) => s + a, 0) / tb.azimuths.length;
      return {
        ...tb,
        avgRatio,
        minAz,
        maxAz,
        midAz,
      };
    })
    .filter((tb) => tb.avgRatio < 0.64)
    .sort((a, b) => a.slotIndex - b.slotIndex);

  // Merge contiguous shaded 30-min buckets into windows
  const windows: RecurringShadowWindow[] = [];
  let curGroup: typeof shadedSlots = [];

  const flushGroup = (grp: typeof shadedSlots) => {
    if (grp.length === 0) return;
    const first = grp[0];
    const last = grp[grp.length - 1];
    const startMinute = first.startMin;
    const endMinute = Math.min(23 * 60 + 59, last.startMin + 30);
    const startH = Math.floor(startMinute / 60);
    const startM = startMinute % 60;
    const endH = Math.floor(endMinute / 60);
    const endM = endMinute % 60;

    const avgMidAz = grp.reduce((s, g) => s + g.midAz, 0) / grp.length;
    const compassDirection = getCompassDirection(avgMidAz);
    const avgRatio = grp.reduce((s, g) => s + g.avgRatio, 0) / grp.length;
    const maxDays = Math.max(...grp.map((g) => g.days.size));

    windows.push({
      id: `shadow-${first.slotIndex}-${last.slotIndex}`,
      startMinute,
      endMinute,
      startTime12h: formatHourMinute12h(startH, startM),
      endTime12h: formatHourMinute12h(endH, endM),
      azimuthMinDeg: Number(Math.min(...grp.map((g) => g.minAz)).toFixed(1)),
      azimuthMaxDeg: Number(Math.max(...grp.map((g) => g.maxAz)).toFixed(1)),
      compassDirection,
      affectedEdge: compassToEdge(compassDirection),
      avgLossPct: Math.min(90, Math.max(20, Math.round((1 - avgRatio) * 100))),
      sampleDays: maxDays,
    });
  };

  for (const s of shadedSlots) {
    if (
      curGroup.length === 0 ||
      s.slotIndex <= curGroup[curGroup.length - 1].slotIndex + 1
    ) {
      curGroup.push(s);
    } else {
      flushGroup(curGroup);
      curGroup = [s];
    }
  }
  flushGroup(curGroup);

  const sortedWindows = [...windows].sort((a, b) => b.avgLossPct - a.avgLossPct);
  const primaryWindow = sortedWindows[0] ?? null;
  const hasRecurringShading = Boolean(primaryWindow);

  const statusBadge = primaryWindow
    ? `Recurring Shading: ${primaryWindow.startTime12h} – ${primaryWindow.endTime12h} (${primaryWindow.compassDirection})`
    : "Zero Recurring Shading";

  // Top 85th percentile clear-sky peak normalized score reflects physical PV health
  let panelHealthPct: number | null = null;
  if (highSunHealthRatios.length >= 3) {
    const sorted = [...highSunHealthRatios].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.85));
    const rawHealth = sorted[idx];
    panelHealthPct = Number(Math.min(100, Math.max(72, rawHealth)).toFixed(1));
  }

  return {
    hasRecurringShading,
    windows,
    primaryWindow,
    statusBadge,
    panelHealthPct,
    panelHealthLabel:
      panelHealthPct !== null
        ? `Panel Health: ${panelHealthPct.toFixed(1)}%`
        : "Panel Health: Collecting Data",
    clearSamplesCount: highSunHealthRatios.length,
  };
}
