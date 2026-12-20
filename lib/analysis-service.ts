import type { PlantConfig } from "@prisma/client";
import { prisma } from "./prisma";
import { fetchDeyeIntradayForDate } from "./deye-service";
import {
  calibrateIntradayActualMap,
  mergeActualMinuteMap,
} from "./telemetry-merge";
import {
  computeSunriseSunsetForDate,
  resolvePlantCoordinates,
} from "./sun-astronomy";
import {
  formatHourMinute12h,
  formatIstDateFull,
  getIstDayBounds,
  getIstParts,
} from "./time";
import { resolvePlantTimezone } from "./timezone";

export type AnalysisMode = "day" | "month" | "year" | "lifetime";

export interface AnalysisChartBar {
  label: string;
  generation: number; // W for day, kWh for month/year/lifetime
  exportVal: number;
  importVal: number;
}

export interface AnalysisResponse {
  mode: AnalysisMode;
  periodKey: string;
  periodLabel: string;
  canPrev: boolean;
  canNext: boolean;
  unit: "W" | "kWh";
  totals: {
    generationKwh: number;
    exportKwh: number;
    importKwh: number;
  };
  chart: AnalysisChartBar[];
  plantStartDate: string | null;
}

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

const ANALYSIS_READING_SELECT = {
  timestamp: true,
  powerW: true,
  dayEnergyKwh: true,
  exportPowerW: true,
  importPowerW: true,
  gridVoltageV: true,
} as const;

export async function getAnalysisSnapshot(
  userId: string,
  mode: AnalysisMode,
  target?: string | null,
  options?: { configOverride?: PlantConfig }
): Promise<AnalysisResponse> {
  const config =
    options?.configOverride ??
    (await prisma.plantConfig.findUnique({ where: { userId } })) ??
    (await prisma.plantConfig.create({ data: { userId } }));

  const plantTz = resolvePlantTimezone(config.plantTimezone);
  const todayIst = getIstParts(new Date(), plantTz).dateStr;
  const currentYm = todayIst.slice(0, 7);
  const currentYear = todayIst.slice(0, 4);
  const startDate = config.plantStartDate ?? `${currentYear}-01-01`;
  const startYm = startDate.slice(0, 7);
  const startYear = startDate.slice(0, 4);

  if (mode === "day") {
    const dayKey =
      target && /^\d{4}-\d{2}-\d{2}$/.test(target) && target <= todayIst
        ? target
        : todayIst;
    const isToday = dayKey === todayIst;
    const { startUtc, endUtc } = getIstDayBounds(dayKey, plantTz);

    const [initialReadings, logs, daySummary] = await Promise.all([
      prisma.telemetryReading.findMany({
        where: { userId, timestamp: { gte: startUtc, lte: endUtc } },
        select: ANALYSIS_READING_SELECT,
        orderBy: { timestamp: "asc" },
      }),
      prisma.telemetryLog.findMany({
        where: { userId, dateStr: dayKey },
        orderBy: { minuteKey: "asc" },
      }),
      prisma.dailySummary.findUnique({ where: { userId_date: { userId, date: dayKey } } }),
    ]);
    let readings = initialReadings;

    if (!isToday && readings.length < 4 && (config.deyeAccessToken || config.stationId)) {
      const res = await fetchDeyeIntradayForDate(userId, dayKey);
      if (res.count > 0) {
        readings = await prisma.telemetryReading.findMany({
          where: { userId, timestamp: { gte: startUtc, lte: endUtc } },
          select: ANALYSIS_READING_SELECT,
          orderBy: { timestamp: "asc" },
        });
      }
    }

    const genKwh = Number(
      (
        daySummary?.generationKwh ??
        (readings.length > 0 ? Math.max(...readings.map((r) => r.dayEnergyKwh)) : 0)
      ).toFixed(2)
    );
    const expKwh = Number((daySummary?.exportKwh ?? 0).toFixed(2));
    const impKwh = Number((daySummary?.importKwh ?? 0).toFixed(2));

    const mergedMinutes = calibrateIntradayActualMap(
      mergeActualMinuteMap(readings, logs, plantTz),
      genKwh > 0 ? genKwh : undefined,
      config.capacityKw
    );

    // Aggregate to 30-min buckets across 06:00 AM – 06:30 PM using calibrated 5-min + 1-min points
    const buckets = new Map<string, { gen: number[]; exp: number[]; imp: number[] }>();
    for (const pt of mergedMinutes.values()) {
      const bMin = Math.floor(pt.minuteOfDay / 30) * 30;
      const h = Math.floor(bMin / 60);
      const m = bMin % 60;
      const key = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
      const cur = buckets.get(key) ?? { gen: [], exp: [], imp: [] };
      cur.gen.push(pt.actualPowerW);
      cur.exp.push(pt.exportPowerW);
      cur.imp.push(pt.importPowerW);
      buckets.set(key, cur);
    }

    const coords = resolvePlantCoordinates(config.latitude, config.longitude);
    const sunWin = computeSunriseSunsetForDate({
      latitude: coords.latitude,
      longitude: coords.longitude,
      dateStr: dayKey,
      plantTimezone: plantTz,
    });
    const chartStartMin = Math.floor((sunWin.startHour * 60) / 30) * 30;
    const chartEndMin = Math.min(23 * 60 + 30, Math.ceil((sunWin.endHour * 60) / 30) * 30);

    const chart: AnalysisChartBar[] = [];
    for (let m = chartStartMin; m <= chartEndMin; m += 30) {
      const h = Math.floor(m / 60);
      const min = m % 60;
      const key = `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
      const b = buckets.get(key);
      const avg = (arr?: number[]) =>
        arr && arr.length > 0
          ? Math.round(arr.reduce((s, v) => s + v, 0) / arr.length)
          : 0;
      chart.push({
        label: formatHourMinute12h(h, min),
        generation: avg(b?.gen),
        exportVal: avg(b?.exp),
        importVal: avg(b?.imp),
      });
    }

    return {
      mode: "day",
      periodKey: dayKey,
      periodLabel: isToday ? `Today, ${formatIstDateFull(dayKey)}` : formatIstDateFull(dayKey),
      canPrev: dayKey > startDate,
      canNext: dayKey < todayIst,
      unit: "W",
      totals: {
        generationKwh: genKwh,
        exportKwh: expKwh,
        importKwh: impKwh,
      },
      chart,
      plantStartDate: config.plantStartDate,
    };
  }

  if (mode === "month") {
    const ymKey =
      target && /^\d{4}-\d{2}$/.test(target) && target <= currentYm
        ? target
        : currentYm;
    const [yNum, mNum] = ymKey.split("-").map(Number);
    const daysInMonth = new Date(Date.UTC(yNum, mNum, 0)).getUTCDate();

    const [dailyRows, monthlyRow] = await Promise.all([
      prisma.dailySummary.findMany({
        where: { userId, date: { startsWith: `${ymKey}-` } },
        orderBy: { date: "asc" },
      }),
      prisma.monthlySummary.findUnique({
        where: { userId_yearMonth: { userId, yearMonth: ymKey } },
      }),
    ]);

    const byDate = new Map(dailyRows.map((d) => [d.date, d]));
    const chart: AnalysisChartBar[] = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${ymKey}-${String(d).padStart(2, "0")}`;
      const row = byDate.get(dateStr);
      chart.push({
        label: String(d),
        generation: Number((row?.generationKwh ?? 0).toFixed(2)),
        exportVal: Number((row?.exportKwh ?? 0).toFixed(2)),
        importVal: Number((row?.importKwh ?? 0).toFixed(2)),
      });
    }

    const dailyGenSum = dailyRows.reduce((s, d) => s + d.generationKwh, 0);
    const dailyExpSum = dailyRows.reduce((s, d) => s + d.exportKwh, 0);
    const dailyImpSum = dailyRows.reduce((s, d) => s + d.importKwh, 0);

    return {
      mode: "month",
      periodKey: ymKey,
      periodLabel: formatMonthLabel(ymKey),
      canPrev: ymKey > startYm,
      canNext: ymKey < currentYm,
      unit: "kWh",
      totals: {
        generationKwh: Number(
          Math.max(dailyGenSum, monthlyRow?.generationKwh ?? 0).toFixed(1)
        ),
        exportKwh: Number(
          Math.max(dailyExpSum, monthlyRow?.exportKwh ?? 0).toFixed(1)
        ),
        importKwh: Number(
          Math.max(dailyImpSum, monthlyRow?.importKwh ?? 0).toFixed(1)
        ),
      },
      chart,
      plantStartDate: config.plantStartDate,
    };
  }

  if (mode === "year") {
    const yrKey =
      target && /^\d{4}$/.test(target) && target <= currentYear
        ? target
        : currentYear;

    const [dailyRows, monthlyRows, yearlyRow] = await Promise.all([
      prisma.dailySummary.findMany({
        where: { userId, date: { startsWith: `${yrKey}-` } },
      }),
      prisma.monthlySummary.findMany({
        where: { userId, yearMonth: { startsWith: `${yrKey}-` } },
      }),
      prisma.yearlySummary.findUnique({ where: { userId_year: { userId, year: yrKey } } }),
    ]);

    const dailyByMonth = new Map<string, { gen: number; exp: number; imp: number }>();
    for (const d of dailyRows) {
      const ym = d.date.slice(0, 7);
      const cur = dailyByMonth.get(ym) ?? { gen: 0, exp: 0, imp: 0 };
      cur.gen += d.generationKwh;
      cur.exp += d.exportKwh;
      cur.imp += d.importKwh;
      dailyByMonth.set(ym, cur);
    }
    const monthlyByYm = new Map(monthlyRows.map((m) => [m.yearMonth, m]));

    const chart: AnalysisChartBar[] = [];
    let sumGen = 0;
    let sumExp = 0;
    let sumImp = 0;

    for (let m = 1; m <= 12; m++) {
      const ym = `${yrKey}-${String(m).padStart(2, "0")}`;
      const dAgg = dailyByMonth.get(ym);
      const mRow = monthlyByYm.get(ym);
      const g = Number(Math.max(dAgg?.gen ?? 0, mRow?.generationKwh ?? 0).toFixed(1));
      const e = Number(Math.max(dAgg?.exp ?? 0, mRow?.exportKwh ?? 0).toFixed(1));
      const i = Number(Math.max(dAgg?.imp ?? 0, mRow?.importKwh ?? 0).toFixed(1));
      sumGen += g;
      sumExp += e;
      sumImp += i;
      chart.push({
        label: MONTH_NAMES[m - 1],
        generation: g,
        exportVal: e,
        importVal: i,
      });
    }

    return {
      mode: "year",
      periodKey: yrKey,
      periodLabel: yrKey,
      canPrev: yrKey > startYear,
      canNext: yrKey < currentYear,
      unit: "kWh",
      totals: {
        generationKwh: Number(
          Math.max(sumGen, yearlyRow?.generationKwh ?? 0).toFixed(1)
        ),
        exportKwh: Number(Math.max(sumExp, yearlyRow?.exportKwh ?? 0).toFixed(1)),
        importKwh: Number(Math.max(sumImp, yearlyRow?.importKwh ?? 0).toFixed(1)),
      },
      chart,
      plantStartDate: config.plantStartDate,
    };
  }

  // Lifetime mode: all-time year-by-year bars
  const [allDaily, allYearly] = await Promise.all([
    prisma.dailySummary.findMany({ where: { userId }, orderBy: { date: "asc" } }),
    prisma.yearlySummary.findMany({ where: { userId }, orderBy: { year: "asc" } }),
  ]);

  const dailyByYear = new Map<string, { gen: number; exp: number; imp: number }>();
  for (const d of allDaily) {
    const y = d.date.slice(0, 4);
    const cur = dailyByYear.get(y) ?? { gen: 0, exp: 0, imp: 0 };
    cur.gen += d.generationKwh;
    cur.exp += d.exportKwh;
    cur.imp += d.importKwh;
    dailyByYear.set(y, cur);
  }
  const yearlyByYear = new Map(allYearly.map((y) => [y.year, y]));

  const minYearNum = Math.min(
    Number(startYear),
    ...Array.from(dailyByYear.keys()).map(Number),
    ...Array.from(yearlyByYear.keys()).map(Number),
    Number(currentYear)
  );
  const maxYearNum = Number(currentYear);

  const chart: AnalysisChartBar[] = [];
  let lifeGen = 0;
  let lifeExp = 0;
  let lifeImp = 0;

  for (let y = minYearNum; y <= maxYearNum; y++) {
    const yr = String(y);
    const dAgg = dailyByYear.get(yr);
    const yRow = yearlyByYear.get(yr);
    const g = Number(Math.max(dAgg?.gen ?? 0, yRow?.generationKwh ?? 0).toFixed(1));
    const e = Number(Math.max(dAgg?.exp ?? 0, yRow?.exportKwh ?? 0).toFixed(1));
    const i = Number(Math.max(dAgg?.imp ?? 0, yRow?.importKwh ?? 0).toFixed(1));
    lifeGen += g;
    lifeExp += e;
    lifeImp += i;
    chart.push({
      label: yr,
      generation: g,
      exportVal: e,
      importVal: i,
    });
  }

  const totalGenAnchored = Number(
    Math.max(lifeGen, config.lifetimeTotalKwh).toFixed(1)
  );

  return {
    mode: "lifetime",
    periodKey: "lifetime",
    periodLabel: `Since ${formatIstDateFull(startDate)}`,
    canPrev: false,
    canNext: false,
    unit: "kWh",
    totals: {
      generationKwh: totalGenAnchored,
      exportKwh: Number(lifeExp.toFixed(1)),
      importKwh: Number(lifeImp.toFixed(1)),
    },
    chart,
    plantStartDate: config.plantStartDate,
  };
}
