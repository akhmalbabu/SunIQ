import { NextRequest, NextResponse, connection } from "next/server";
import { requireAuthWithConfig } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  DEFAULT_VOLTAGE_LIMIT_V,
  roundTo,
  safeFinite,
} from "@/lib/solarCalculations";
import {
  formatPlantDateShort,
  formatPlantDateTime12h,
  formatPlantIso,
  formatPlantTime12h,
  getPlantDateString,
  getPlantDayBounds,
  getTimezoneShortLabel,
  resolvePlantTimezone,
  shiftPlantDate,
} from "@/lib/timezone";

export interface GridPhaseReading {
  phase: "L1" | "L2" | "L3";
  voltageV: number;
  currentA: number;
}

export interface GridVoltageTrendPoint {
  timestampIso: string;
  label: string;
  fullLabel: string;
  voltageV: number;
  currentA: number;
  minVoltageV?: number;
  maxVoltageV?: number;
  status: "normal" | "warning" | "overvoltage" | "undervoltage" | "standby";
}

export interface GridVoltageEventRow {
  id: string;
  timestampIso: string;
  localTimeLabel: string;
  eventType: "Over-Voltage" | "Warning Margin" | "Under-Voltage" | "Power Cut" | "Recovered";
  voltageV: number;
  currentA: number | null;
  deltaFromLimitV: number;
  durationSec: number;
  durationLabel: string;
  source: "event" | "telemetry";
  note: string;
}

export interface GridVoltageApiPayload {
  plantName: string;
  timezone: string;
  tzAbbr: string;
  localDate: string;
  localTime: string;
  range: "today" | "7d" | "30d";
  status: "Normal" | "Approaching Limit" | "Over-Voltage Alert" | "Under-Voltage" | "Standby";
  isStale: boolean;
  updatedAt: string;
  lastUpdatedLabel: string;
  limits: {
    nominalV: number;
    lowerSafeV: number;
    warningV: number;
    upperLimitV: number;
    warningMarginV: number;
  };
  live: {
    acVoltageV: number;
    acCurrentA: number;
    headroomV: number | null;
    frequencyHz: number | null;
    powerFactor: number | null;
    isThreePhase: boolean;
    phases: GridPhaseReading[];
  };
  todayStats: {
    peakVoltageV: number | null;
    peakTimeLabel: string | null;
    minVoltageV: number | null;
    minTimeLabel: string | null;
    thresholdEventsCount: number;
    warningEventsCount: number;
    overVoltageEventsCount: number;
    underVoltageEventsCount: number;
    samplesCount: number;
  };
  trend: GridVoltageTrendPoint[];
  events: GridVoltageEventRow[];
  historyAvailability: {
    rangeHasData: boolean;
    totalStoredDays: number;
    message: string | null;
  };
}

const HEADERS: Record<string, string> = {
  "Cache-Control": "no-store, no-cache, max-age=0, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

function classifyVoltagePoint(
  voltageV: number,
  lowerSafeV: number,
  warningV: number,
  upperLimitV: number
): GridVoltageTrendPoint["status"] {
  if (voltageV <= 0) return "standby";
  if (voltageV >= upperLimitV) return "overvoltage";
  if (voltageV < lowerSafeV) return "undervoltage";
  if (voltageV >= warningV) return "warning";
  return "normal";
}

function parseExtrasFromRawJson(rawJson?: string | null): {
  powerFactor: number | null;
  l2V: number | null;
  l3V: number | null;
  l2A: number | null;
  l3A: number | null;
} {
  if (!rawJson) {
    return { powerFactor: null, l2V: null, l3V: null, l2A: null, l3A: null };
  }
  try {
    const parsed = JSON.parse(rawJson) as {
      deviceDataList?: Array<{ key?: string; name?: string; value?: unknown }>;
    };
    const items = Array.isArray(parsed.deviceDataList)
      ? parsed.deviceDataList
      : [];
    const lookup = new Map<string, number>();
    for (const item of items) {
      const k = String(item.key ?? item.name ?? "").trim().toLowerCase();
      const v = Number(item.value);
      if (k && Number.isFinite(v)) lookup.set(k, v);
    }
    const pick = (keys: string[]) => {
      for (const k of keys) {
        const found = lookup.get(k.toLowerCase());
        if (found !== undefined) return found;
      }
      return null;
    };
    const pfRaw = pick(["PowerFactor", "PF", "ACPowerFactor", "TotalPowerFactor"]);
    const powerFactor =
      pfRaw !== null && pfRaw >= -1 && pfRaw <= 1 ? roundTo(pfRaw, 2) : null;
    const l2V = pick(["ACVoltageS", "ACVoltageSUB", "GridVoltageL2", "Ub", "VacS"]);
    const l3V = pick(["ACVoltageT", "ACVoltageTUC", "GridVoltageL3", "Uc", "VacT"]);
    const l2A = pick(["ACCurrentS", "ACCurrentSUB", "GridCurrentL2", "Ib", "IacS"]);
    const l3A = pick(["ACCurrentT", "ACCurrentTUC", "GridCurrentL3", "Ic", "IacT"]);
    return {
      powerFactor,
      l2V: l2V !== null && l2V > 0 ? roundTo(l2V, 1) : null,
      l3V: l3V !== null && l3V > 0 ? roundTo(l3V, 1) : null,
      l2A: l2A !== null && l2A >= 0 ? roundTo(l2A, 2) : null,
      l3A: l3A !== null && l3A >= 0 ? roundTo(l3A, 2) : null,
    };
  } catch {
    return { powerFactor: null, l2V: null, l3V: null, l2A: null, l3A: null };
  }
}

export async function GET(request: NextRequest) {
  await connection();
  const auth = await requireAuthWithConfig(request);
  if (!auth.ok) return auth.response;

  try {
    const config = auth.config;
    const userId = auth.user.id;
    const plantTz = resolvePlantTimezone(config.plantTimezone);
    const now = new Date();
    const todayLocal = getPlantDateString(now, plantTz);

    const rangeParam = request.nextUrl.searchParams.get("range");
    const range: "today" | "7d" | "30d" =
      rangeParam === "7d" || rangeParam === "30d" ? rangeParam : "today";

    const nominalV = roundTo(safeFinite(config.voltageNominal, 230), 1);
    const upperLimitV = roundTo(
      safeFinite(config.voltageThreshold, DEFAULT_VOLTAGE_LIMIT_V) > 0
        ? safeFinite(config.voltageThreshold, DEFAULT_VOLTAGE_LIMIT_V)
        : DEFAULT_VOLTAGE_LIMIT_V,
      1
    );
    const rawWarningV = safeFinite(config.voltageWarning, Math.max(nominalV + 10, upperLimitV - 6));
    const warningV = roundTo(Math.min(upperLimitV, Math.max(nominalV, rawWarningV)), 1);
    const lowerSafeV = roundTo(nominalV * 0.9, 1); // standard -10% nominal safe bound
    const warningMarginV = roundTo(Math.max(0, upperLimitV - warningV), 1);

    const { startUtc: todayStartUtc, endUtc: todayEndUtc } = getPlantDayBounds(
      todayLocal,
      plantTz
    );
    const rangeStartDate =
      range === "today"
        ? todayLocal
        : shiftPlantDate(todayLocal, range === "7d" ? -6 : -29);
    const { startUtc: rangeStartUtc } = getPlantDayBounds(rangeStartDate, plantTz);

    const [
      latestReading,
      latestLog,
      todayReadings,
      todayLogs,
      rangeReadings,
      rangeDailySummaries,
      storedEvents,
      totalStoredDays,
    ] = await Promise.all([
      prisma.telemetryReading.findFirst({
        where: { userId },
        orderBy: { timestamp: "desc" },
      }),
      prisma.telemetryLog.findFirst({
        where: { userId, dateStr: todayLocal },
        orderBy: { minuteKey: "desc" },
      }),
      prisma.telemetryReading.findMany({
        where: { userId, timestamp: { gte: todayStartUtc, lte: todayEndUtc } },
        select: {
          timestamp: true,
          gridVoltageV: true,
          acVoltageV: true,
          gridCurrentA: true,
          acCurrentA: true,
          gridFrequencyHz: true,
        },
        orderBy: { timestamp: "asc" },
      }),
      prisma.telemetryLog.findMany({
        where: { userId, dateStr: todayLocal },
        select: {
          timestamp: true,
          minuteKey: true,
          gridVoltageV: true,
          gridCurrentA: true,
        },
        orderBy: { minuteKey: "asc" },
      }),
      range === "today"
        ? Promise.resolve([])
        : prisma.telemetryReading.findMany({
            where: { userId, timestamp: { gte: rangeStartUtc, lte: todayEndUtc } },
            select: {
              timestamp: true,
              gridVoltageV: true,
              gridCurrentA: true,
            },
            orderBy: { timestamp: "asc" },
          }),
      range === "today"
        ? Promise.resolve([])
        : prisma.dailySummary.findMany({
            where: {
              userId,
              date: { gte: rangeStartDate, lte: todayLocal },
            },
            select: { date: true, peakVoltageV: true },
            orderBy: { date: "asc" },
          }),
      prisma.voltageEvent.findMany({
        where: { userId, timestamp: { gte: rangeStartUtc, lte: todayEndUtc } },
        orderBy: { timestamp: "desc" },
        take: 120,
      }),
      prisma.dailySummary.count({ where: { userId } }),
    ]);

    const useFreshLog =
      Boolean(latestLog) &&
      (!latestReading ||
        latestLog!.timestamp.getTime() >= latestReading.timestamp.getTime());

    const liveReadingTs = useFreshLog
      ? latestLog!.timestamp
      : latestReading?.timestamp ?? null;
    const isStale =
      !liveReadingTs || now.getTime() - liveReadingTs.getTime() > 10 * 60_000;

    const acVoltageV = roundTo(
      Math.max(
        0,
        useFreshLog
          ? latestLog!.gridVoltageV
          : latestReading?.gridVoltageV || latestReading?.acVoltageV || 0
      ),
      1
    );
    const acCurrentA = roundTo(
      Math.max(
        0,
        useFreshLog
          ? latestLog!.gridCurrentA
          : latestReading?.acCurrentA || latestReading?.gridCurrentA || 0
      ),
      2
    );
    const headroomV = acVoltageV > 0 ? roundTo(upperLimitV - acVoltageV, 1) : null;

    const extras = parseExtrasFromRawJson(latestReading?.rawJson);
    const frequencyHz =
      latestReading &&
      Number.isFinite(latestReading.gridFrequencyHz) &&
      latestReading.gridFrequencyHz >= 30 &&
      latestReading.gridFrequencyHz <= 70
        ? roundTo(latestReading.gridFrequencyHz, 2)
        : null;

    const isThreePhase = Boolean(extras.l2V !== null && extras.l3V !== null);
    const phases: GridPhaseReading[] = isThreePhase
      ? [
          { phase: "L1", voltageV: acVoltageV, currentA: acCurrentA },
          { phase: "L2", voltageV: extras.l2V!, currentA: extras.l2A ?? 0 },
          { phase: "L3", voltageV: extras.l3V!, currentA: extras.l3A ?? 0 },
        ]
      : [{ phase: "L1", voltageV: acVoltageV, currentA: acCurrentA }];

    let status: GridVoltageApiPayload["status"] = "Standby";
    if (acVoltageV <= 0) {
      status = "Standby";
    } else if (acVoltageV >= upperLimitV) {
      status = "Over-Voltage Alert";
    } else if (acVoltageV < lowerSafeV) {
      status = "Under-Voltage";
    } else if (acVoltageV >= warningV) {
      status = "Approaching Limit";
    } else {
      status = "Normal";
    }

    // Merge Today's samples strictly in plantTimezone for High/Low & Today Trend
    const todayPointMap = new Map<
      string,
      { ts: Date; voltageV: number; currentA: number }
    >();
    for (const r of todayReadings) {
      const v = r.gridVoltageV > 0 ? r.gridVoltageV : r.acVoltageV;
      if (!Number.isFinite(v) || v <= 0) continue;
      const key = formatPlantTime12h(r.timestamp, plantTz);
      todayPointMap.set(key, {
        ts: r.timestamp,
        voltageV: roundTo(v, 1),
        currentA: roundTo(r.acCurrentA > 0 ? r.acCurrentA : r.gridCurrentA, 2),
      });
    }
    for (const l of todayLogs) {
      if (!Number.isFinite(l.gridVoltageV) || l.gridVoltageV <= 0) continue;
      const key = formatPlantTime12h(l.timestamp, plantTz);
      todayPointMap.set(key, {
        ts: l.timestamp,
        voltageV: roundTo(l.gridVoltageV, 1),
        currentA: roundTo(l.gridCurrentA, 2),
      });
    }

    const todaySamples = Array.from(todayPointMap.values()).sort(
      (a, b) => a.ts.getTime() - b.ts.getTime()
    );

    let peakVoltageV: number | null = null;
    let peakTimeLabel: string | null = null;
    let minVoltageV: number | null = null;
    let minTimeLabel: string | null = null;
    let warningSamplesCount = 0;
    let overSamplesCount = 0;
    let underSamplesCount = 0;

    for (const s of todaySamples) {
      if (peakVoltageV === null || s.voltageV > peakVoltageV) {
        peakVoltageV = s.voltageV;
        peakTimeLabel = formatPlantTime12h(s.ts, plantTz);
      }
      if (minVoltageV === null || s.voltageV < minVoltageV) {
        minVoltageV = s.voltageV;
        minTimeLabel = formatPlantTime12h(s.ts, plantTz);
      }
      if (s.voltageV >= upperLimitV) overSamplesCount++;
      else if (s.voltageV < lowerSafeV) underSamplesCount++;
      else if (s.voltageV >= warningV) warningSamplesCount++;
    }

    const todayStoredEvents = storedEvents.filter(
      (ev) => getPlantDateString(ev.timestamp, plantTz) === todayLocal
    );

    // Build Trend Series strictly from real stored data
    let trend: GridVoltageTrendPoint[] = [];
    let historyMessage: string | null = null;

    if (range === "today") {
      trend = todaySamples.map((s) => ({
        timestampIso: formatPlantIso(s.ts, plantTz),
        label: formatPlantTime12h(s.ts, plantTz),
        fullLabel: formatPlantDateTime12h(s.ts, plantTz),
        voltageV: s.voltageV,
        currentA: s.currentA,
        status: classifyVoltagePoint(s.voltageV, lowerSafeV, warningV, upperLimitV),
      }));
      if (trend.length === 0) {
        historyMessage = `No grid voltage readings have been recorded yet for ${todayLocal} (${getTimezoneShortLabel(plantTz, now)}).`;
      }
    } else {
      // Group multi-day real readings by plantTimezone calendar date
      const byDay = new Map<
        string,
        { sum: number; count: number; min: number; max: number; curSum: number }
      >();
      for (const r of rangeReadings) {
        if (!Number.isFinite(r.gridVoltageV) || r.gridVoltageV <= 0) continue;
        const dStr = getPlantDateString(r.timestamp, plantTz);
        const cur = byDay.get(dStr) ?? {
          sum: 0,
          count: 0,
          min: r.gridVoltageV,
          max: r.gridVoltageV,
          curSum: 0,
        };
        cur.sum += r.gridVoltageV;
        cur.curSum += r.gridCurrentA;
        cur.count += 1;
        cur.min = Math.min(cur.min, r.gridVoltageV);
        cur.max = Math.max(cur.max, r.gridVoltageV);
        byDay.set(dStr, cur);
      }

      const summaryPeakByDay = new Map<string, number>();
      for (const ds of rangeDailySummaries) {
        if (ds.peakVoltageV > 0) summaryPeakByDay.set(ds.date, ds.peakVoltageV);
      }

      const daysCount = range === "7d" ? 7 : 30;
      for (let i = 0; i < daysCount; i++) {
        const dStr = shiftPlantDate(rangeStartDate, i);
        const agg = byDay.get(dStr);
        const summaryPeak = summaryPeakByDay.get(dStr);
        if (!agg && summaryPeak === undefined) continue;
        const maxV = roundTo(
          Math.max(agg?.max ?? 0, summaryPeak ?? 0),
          1
        );
        const avgV = agg ? roundTo(agg.sum / agg.count, 1) : maxV;
        const minV = agg ? roundTo(agg.min, 1) : maxV;
        const avgA = agg ? roundTo(agg.curSum / agg.count, 2) : 0;
        trend.push({
          timestampIso: `${dStr}T12:00:00`,
          label: formatPlantDateShort(dStr),
          fullLabel: `${formatPlantDateShort(dStr)} (Min ${minV.toFixed(1)}V · Avg ${avgV.toFixed(1)}V · Peak ${maxV.toFixed(1)}V)`,
          voltageV: maxV,
          minVoltageV: minV,
          maxVoltageV: maxV,
          currentA: avgA,
          status: classifyVoltagePoint(maxV, lowerSafeV, warningV, upperLimitV),
        });
      }
      if (trend.length === 0) {
        historyMessage = `No multi-day voltage samples are stored in the database for the last ${daysCount} days yet. Daily samples accumulate automatically as Deye telemetry syncs.`;
      }
    }

    // Build Events Log strictly from real VoltageEvents (+ threshold breaches from today's samples if no VoltageEvent covers them)
    const events: GridVoltageEventRow[] = storedEvents.map((ev) => {
      const evType: GridVoltageEventRow["eventType"] =
        ev.eventType === "power_cut" || ev.peakVoltageV <= 15
          ? "Power Cut"
          : ev.peakVoltageV >= upperLimitV
          ? "Over-Voltage"
          : ev.peakVoltageV < lowerSafeV
          ? "Under-Voltage"
          : "Warning Margin";
      const durSec = Math.max(0, Math.round(ev.durationSec || 0));
      return {
        id: ev.id,
        timestampIso: ev.timestamp.toISOString(),
        localTimeLabel: formatPlantDateTime12h(ev.timestamp, plantTz),
        eventType: evType,
        voltageV: roundTo(ev.peakVoltageV, 1),
        currentA: null,
        deltaFromLimitV: roundTo(ev.peakVoltageV - upperLimitV, 1),
        durationSec: durSec,
        durationLabel:
          durSec >= 60 ? `${Math.round(durSec / 60)} min` : `${durSec} sec`,
        source: "event",
        note: ev.title,
      };
    });

    const overVoltageCountToday = Math.max(
      todayStoredEvents.filter((e) => e.peakVoltageV >= upperLimitV).length,
      overSamplesCount
    );
    const warningCountToday = Math.max(
      todayStoredEvents.filter(
        (e) => e.peakVoltageV >= warningV && e.peakVoltageV < upperLimitV
      ).length,
      warningSamplesCount
    );
    const underCountToday = Math.max(
      todayStoredEvents.filter(
        (e) => e.peakVoltageV > 15 && e.peakVoltageV < lowerSafeV
      ).length,
      underSamplesCount
    );

    const payload: GridVoltageApiPayload = {
      plantName: config.plantName,
      timezone: plantTz,
      tzAbbr: getTimezoneShortLabel(plantTz, now),
      localDate: todayLocal,
      localTime: formatPlantIso(now, plantTz),
      range,
      status,
      isStale,
      updatedAt: liveReadingTs
        ? formatPlantIso(liveReadingTs, plantTz)
        : formatPlantIso(now, plantTz),
      lastUpdatedLabel: liveReadingTs
        ? formatPlantDateTime12h(liveReadingTs, plantTz)
        : "Awaiting Sync",
      limits: {
        nominalV,
        lowerSafeV,
        warningV,
        upperLimitV,
        warningMarginV,
      },
      live: {
        acVoltageV,
        acCurrentA,
        headroomV,
        frequencyHz,
        powerFactor: extras.powerFactor,
        isThreePhase,
        phases,
      },
      todayStats: {
        peakVoltageV,
        peakTimeLabel,
        minVoltageV,
        minTimeLabel,
        thresholdEventsCount:
          overVoltageCountToday + warningCountToday + underCountToday,
        warningEventsCount: warningCountToday,
        overVoltageEventsCount: overVoltageCountToday,
        underVoltageEventsCount: underCountToday,
        samplesCount: todaySamples.length,
      },
      trend,
      events,
      historyAvailability: {
        rangeHasData: trend.length > 0,
        totalStoredDays,
        message: historyMessage,
      },
    };

    return NextResponse.json(payload, { status: 200, headers: HEADERS });
  } catch (error) {
    console.error("Grid Voltage API error:", error);
    return NextResponse.json(
      { error: "Unable to load grid voltage telemetry." },
      { status: 500, headers: HEADERS }
    );
  }
}
