import type { HourlySolarWeather } from "./weather-service";
import {
  calculateSolarPosition,
  computeSunriseSunsetForDate,
  simulateSolarPowerAtTime,
} from "./sun-astronomy";
import { formatHourMinute12h, formatIstDateShort, getIstParts } from "./time";

export type GridLossCause = "High Voltage (>253V)" | "KSEB Power Cut";

export interface GridLossEventItem {
  id: string;
  dateStr: string;
  dateLabel: string;
  timeRange: string;
  startMinute: number;
  endMinute: number;
  cause: GridLossCause;
  peakVoltageV: number;
  durationSec: number;
  lostKwh: number;
  lostInr: number;
}

export interface MonthlyGridLossSummary {
  monthPrefix: string;
  monthLabel: string;
  totalLostKwh: number;
  totalLostInr: number;
  eventCount: number;
  bannerText: string;
  events: GridLossEventItem[];
}

export type VoltageHeatmapTier = "safe" | "elevated" | "spike" | "power_cut" | "no_data";

export interface VoltageHeatmapHour {
  hour: number;
  shortLabel: string;
  timeLabel12h: string;
  peakVoltageV: number | null;
  avgVoltageV: number | null;
  sampleCount: number;
  tier: VoltageHeatmapTier;
}

export interface VoltageHeatmap24hSummary {
  dateStr: string;
  hours: VoltageHeatmapHour[];
  highestHourLabel: string | null;
  highestVoltageV: number | null;
  summaryText: string;
}

function getExpectedKwAtDateHour(params: {
  dateStr: string;
  minuteOfDay: number;
  latitude: number;
  longitude: number;
  capacityKw: number;
  hourlyByDateMap: Record<string, HourlySolarWeather[]>;
  plantTimezone?: string | null;
}): number {
  const hour = Math.floor(params.minuteOfDay / 60);
  const wHour = params.hourlyByDateMap[params.dateStr]?.find((h) => h.hour === hour);
  if (wHour && wHour.predictedPowerW > 0) {
    return wHour.predictedPowerW / 1000;
  }

  const pos = calculateSolarPosition({
    latitude: params.latitude,
    longitude: params.longitude,
    dateStr: params.dateStr,
    minuteOfDay: params.minuteOfDay,
    plantTimezone: params.plantTimezone,
  });
  const sim = simulateSolarPowerAtTime({
    elevationDeg: pos.elevationDeg,
    capacityKw: params.capacityKw,
    cloudCoverPct: 20,
    hasExternalCt: false,
  });
  return sim.acOutputW / 1000;
}

function formatShortHour(hour24: number): string {
  if (hour24 === 0) return "12a";
  if (hour24 < 12) return `${hour24}a`;
  if (hour24 === 12) return "12p";
  return `${hour24 - 12}p`;
}

export function computeMonthlyGridLossReport(params: {
  monthPrefix: string;
  monthLabel: string;
  latitude: number;
  longitude: number;
  capacityKw: number;
  importTariffInr: number;
  plantTimezone?: string | null;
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
  persistedEvents: Array<{
    id: string;
    timestamp: Date;
    peakVoltageV: number;
    durationSec: number;
    eventType: string;
    isDaytimeTrip: boolean;
    estimatedLostKwh: number;
    title: string;
  }>;
  hourlyByDateMap: Record<string, HourlySolarWeather[]>;
}): MonthlyGridLossSummary {
  const byDate = new Map<
    string,
    Array<{ minuteOfDay: number; powerW: number; gridVoltageV: number }>
  >();

  // Build deduplicated intraday timeline per day in this month
  const pointKeyMap = new Map<
    string,
    { dateStr: string; minuteOfDay: number; powerW: number; gridVoltageV: number }
  >();

  for (const r of params.readings) {
    const parts = getIstParts(r.timestamp, params.plantTimezone);
    if (!parts.dateStr.startsWith(params.monthPrefix)) continue;
    const minuteOfDay = parts.hour * 60 + parts.minute;
    const key = `${parts.dateStr}:${String(minuteOfDay).padStart(4, "0")}`;
    pointKeyMap.set(key, {
      dateStr: parts.dateStr,
      minuteOfDay,
      powerW: r.powerW,
      gridVoltageV: r.gridVoltageV,
    });
  }

  for (const l of params.logs) {
    if (!l.dateStr.startsWith(params.monthPrefix)) continue;
    const hh = Number(l.minuteKey.slice(0, 2));
    const mm = Number(l.minuteKey.slice(3, 5));
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) continue;
    const minuteOfDay = hh * 60 + mm;
    const key = `${l.dateStr}:${String(minuteOfDay).padStart(4, "0")}`;
    pointKeyMap.set(key, {
      dateStr: l.dateStr,
      minuteOfDay,
      powerW: l.generationPowerW,
      gridVoltageV: l.gridVoltageV,
    });
  }

  for (const pt of pointKeyMap.values()) {
    const arr = byDate.get(pt.dateStr) ?? [];
    arr.push({
      minuteOfDay: pt.minuteOfDay,
      powerW: pt.powerW,
      gridVoltageV: pt.gridVoltageV,
    });
    byDate.set(pt.dateStr, arr);
  }

  const events: GridLossEventItem[] = [];

  for (const [dateStr, points] of byDate) {
    points.sort((a, b) => a.minuteOfDay - b.minuteOfDay);
    const sunWin = computeSunriseSunsetForDate({
      latitude: params.latitude,
      longitude: params.longitude,
      dateStr,
      plantTimezone: params.plantTimezone,
    });

    interface ActiveEpisode {
      cause: GridLossCause;
      startMin: number;
      lastMin: number;
      peakVoltageV: number;
    }

    let activeEp: ActiveEpisode | null = null;
    const flushEpisode = (ep: ActiveEpisode | null) => {
      if (!ep) return;
      const startH = Math.floor(ep.startMin / 60);
      const startM = ep.startMin % 60;
      const endMinute = Math.min(sunWin.sunsetMinute, Math.max(ep.startMin + 5, ep.lastMin + 5));
      const endH = Math.floor(endMinute / 60);
      const endM = endMinute % 60;
      const durationSec = Math.max(300, (endMinute - ep.startMin) * 60);
      const durationHours = durationSec / 3600;
      const midMin = Math.round((ep.startMin + endMinute) / 2);

      const expectedKw = getExpectedKwAtDateHour({
        dateStr,
        minuteOfDay: midMin,
        latitude: params.latitude,
        longitude: params.longitude,
        capacityKw: params.capacityKw,
        hourlyByDateMap: params.hourlyByDateMap,
      });

      const lostKwh = Number(Math.max(0.03, expectedKw * durationHours).toFixed(2));
      const lostInr = Math.round(lostKwh * params.importTariffInr);

      events.push({
        id: `gl-${dateStr}-${ep.startMin}-${ep.cause}`,
        dateStr,
        dateLabel: formatIstDateShort(dateStr),
        timeRange: `${formatHourMinute12h(startH, startM)} – ${formatHourMinute12h(
          endH,
          endM
        )}`,
        startMinute: ep.startMin,
        endMinute,
        cause: ep.cause,
        peakVoltageV: Number(ep.peakVoltageV.toFixed(1)),
        durationSec,
        lostKwh,
        lostInr,
      });
    };

    for (const pt of points) {
      if (
        pt.minuteOfDay < sunWin.sunriseMinute + 20 ||
        pt.minuteOfDay > sunWin.sunsetMinute - 20
      ) {
        flushEpisode(activeEp);
        activeEp = null;
        continue;
      }

      const isHighVoltTrip = pt.gridVoltageV > 253 && pt.powerW <= 100;
      const isPowerCut = pt.gridVoltageV <= 15 && pt.powerW <= 30;
      const cause: GridLossCause | null = isPowerCut
        ? "KSEB Power Cut"
        : isHighVoltTrip
        ? "High Voltage (>253V)"
        : null;

      if (!cause) {
        flushEpisode(activeEp);
        activeEp = null;
        continue;
      }

      if (
        activeEp &&
        activeEp.cause === cause &&
        pt.minuteOfDay - activeEp.lastMin <= 15
      ) {
        activeEp.lastMin = pt.minuteOfDay;
        activeEp.peakVoltageV = Math.max(activeEp.peakVoltageV, pt.gridVoltageV);
      } else {
        flushEpisode(activeEp);
        activeEp = {
          cause,
          startMin: pt.minuteOfDay,
          lastMin: pt.minuteOfDay,
          peakVoltageV: pt.gridVoltageV,
        };
      }
    }
    flushEpisode(activeEp);
  }

  // Include persisted VoltageEvents (e.g. Deye F35/F41 alerts) if not already covered
  for (const ev of params.persistedEvents) {
    const parts = getIstParts(ev.timestamp, params.plantTimezone);
    if (!parts.dateStr.startsWith(params.monthPrefix)) continue;
    const sunWin = computeSunriseSunsetForDate({
      latitude: params.latitude,
      longitude: params.longitude,
      dateStr: parts.dateStr,
      plantTimezone: params.plantTimezone,
    });
    const startMin = parts.hour * 60 + parts.minute;
    if (startMin < sunWin.sunriseMinute + 15 || startMin > sunWin.sunsetMinute - 15) {
      continue;
    }

    const isPowerCutEv =
      ev.eventType === "power_cut" ||
      ev.peakVoltageV <= 15 ||
      /Outage|Power\s*Line\s*Outage/i.test(ev.title);
    if (!isPowerCutEv && ev.peakVoltageV <= 253 && !ev.isDaytimeTrip) {
      continue;
    }

    const duplicate = events.some(
      (existing) =>
        existing.dateStr === parts.dateStr &&
        Math.abs(existing.startMinute - startMin) <= 15
    );
    if (duplicate) continue;

    const endMinute = Math.min(
      sunWin.sunsetMinute,
      startMin + Math.max(5, Math.round(ev.durationSec / 60))
    );
    const startH = Math.floor(startMin / 60);
    const startM = startMin % 60;
    const endH = Math.floor(endMinute / 60);
    const endM = endMinute % 60;
    const durationHours = Math.max(300, ev.durationSec) / 3600;
    const expectedKw = getExpectedKwAtDateHour({
      dateStr: parts.dateStr,
      minuteOfDay: startMin,
      latitude: params.latitude,
      longitude: params.longitude,
      capacityKw: params.capacityKw,
      hourlyByDateMap: params.hourlyByDateMap,
    });
    const computedLost = Number(Math.max(0.03, expectedKw * durationHours).toFixed(2));
    const lostKwh = ev.estimatedLostKwh > 0 ? ev.estimatedLostKwh : computedLost;
    const lostInr = Math.round(lostKwh * params.importTariffInr);

    events.push({
      id: ev.id,
      dateStr: parts.dateStr,
      dateLabel: formatIstDateShort(parts.dateStr),
      timeRange: `${formatHourMinute12h(startH, startM)} – ${formatHourMinute12h(
        endH,
        endM
      )}`,
      startMinute: startMin,
      endMinute,
      cause: isPowerCutEv ? "KSEB Power Cut" : "High Voltage (>253V)",
      peakVoltageV: Number(ev.peakVoltageV.toFixed(1)),
      durationSec: ev.durationSec,
      lostKwh: Number(lostKwh.toFixed(2)),
      lostInr,
    });
  }

  events.sort((a, b) => {
    if (a.dateStr !== b.dateStr) return a.dateStr < b.dateStr ? 1 : -1;
    return b.startMinute - a.startMinute;
  });

  const totalLostKwh = Number(
    events.reduce((s, e) => s + e.lostKwh, 0).toFixed(2)
  );
  const totalLostInr = Math.round(events.reduce((s, e) => s + e.lostInr, 0));
  const eventCount = events.length;
  const bannerText = `This Month's KSEB Grid Loss: ${totalLostKwh.toFixed(
    2
  )} kWh (~₹${totalLostInr.toLocaleString("en-IN")}) • ${eventCount} ${
    eventCount === 1 ? "Event" : "Events"
  }`;

  return {
    monthPrefix: params.monthPrefix,
    monthLabel: params.monthLabel,
    totalLostKwh,
    totalLostInr,
    eventCount,
    bannerText,
    events: events.slice(0, 40),
  };
}

export function build24HourVoltageHeatmap(params: {
  dateStr: string;
  readings: Array<{
    timestamp: Date;
    gridVoltageV: number;
  }>;
  logs: Array<{
    dateStr: string;
    minuteKey: string;
    gridVoltageV: number;
  }>;
  liveOverlay?: { hour: number; gridVoltageV: number } | null;
  plantTimezone?: string | null;
}): VoltageHeatmap24hSummary {
  const buckets: number[][] = Array.from({ length: 24 }, () => []);

  for (const r of params.readings) {
    const parts = getIstParts(r.timestamp, params.plantTimezone);
    if (parts.dateStr !== params.dateStr) continue;
    if (r.gridVoltageV >= 0 && r.gridVoltageV <= 320) {
      buckets[parts.hour].push(r.gridVoltageV);
    }
  }

  for (const l of params.logs) {
    if (l.dateStr !== params.dateStr) continue;
    const h = Number(l.minuteKey.slice(0, 2));
    if (Number.isFinite(h) && h >= 0 && h < 24 && l.gridVoltageV >= 0 && l.gridVoltageV <= 320) {
      buckets[h].push(l.gridVoltageV);
    }
  }

  if (
    params.liveOverlay &&
    params.liveOverlay.hour >= 0 &&
    params.liveOverlay.hour < 24 &&
    params.liveOverlay.gridVoltageV > 0
  ) {
    buckets[params.liveOverlay.hour].push(params.liveOverlay.gridVoltageV);
  }

  const hours: VoltageHeatmapHour[] = buckets.map((samples, hour) => {
    const timeLabel12h = formatHourMinute12h(hour, 0);
    const shortLabel = formatShortHour(hour);
    if (samples.length === 0) {
      return {
        hour,
        shortLabel,
        timeLabel12h,
        peakVoltageV: null,
        avgVoltageV: null,
        sampleCount: 0,
        tier: "no_data",
      };
    }

    const validVoltages = samples.filter((v) => v > 15);
    if (validVoltages.length === 0) {
      return {
        hour,
        shortLabel,
        timeLabel12h,
        peakVoltageV: 0,
        avgVoltageV: 0,
        sampleCount: samples.length,
        tier: "power_cut",
      };
    }

    const peakVoltageV = Number(Math.max(...validVoltages).toFixed(1));
    const avgVoltageV = Number(
      (validVoltages.reduce((s, v) => s + v, 0) / validVoltages.length).toFixed(1)
    );

    const tier: VoltageHeatmapTier =
      peakVoltageV > 253
        ? "spike"
        : peakVoltageV >= 250
        ? "elevated"
        : "safe";

    return {
      hour,
      shortLabel,
      timeLabel12h,
      peakVoltageV,
      avgVoltageV,
      sampleCount: validVoltages.length,
      tier,
    };
  });

  let highestHourLabel: string | null = null;
  let highestVoltageV: number | null = null;
  for (const h of hours) {
    if (
      h.tier !== "no_data" &&
      h.tier !== "power_cut" &&
      h.peakVoltageV !== null &&
      (highestVoltageV === null || h.peakVoltageV > highestVoltageV)
    ) {
      highestVoltageV = h.peakVoltageV;
      highestHourLabel = h.timeLabel12h;
    }
  }

  const summaryText =
    highestHourLabel && highestVoltageV !== null
      ? `Highest Voltage Hour: ${highestHourLabel} (${highestVoltageV.toFixed(1)} V)`
      : `No L1 voltage samples logged for ${params.dateStr}`;

  return {
    dateStr: params.dateStr,
    hours,
    highestHourLabel,
    highestVoltageV,
    summaryText,
  };
}
