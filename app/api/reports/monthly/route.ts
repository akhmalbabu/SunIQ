import { NextRequest, NextResponse, connection } from "next/server";
import { requireAuthWithConfig } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { calculateKsebBillingAndRoi } from "@/lib/billing-service";
import { getWeatherAndSolarForecast } from "@/lib/weather-service";
import { analyzeShadowProfileAndHealth } from "@/lib/shadow-profiler";
import { computeMonthlyGridLossReport } from "@/lib/grid-loss-tracker";
import { computePanelCleaningStatus } from "@/lib/smart-features";
import {
  sanitizePanelLayoutPrefs,
  summarizePanelLayout,
} from "@/lib/solar-3d-config";
import { resolvePlantCoordinates } from "@/lib/sun-astronomy";
import {
  formatIstDateShort,
  formatIstDateTime12h,
  getBillingCycleWindowByOffset,
  getIstDayBounds,
  getIstParts,
  shiftIstDate,
} from "@/lib/time";
import { resolvePlantTimezone } from "@/lib/timezone";
import type { MonthlyReportPayload } from "@/lib/pdf-builder";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const SHORT_MONTH_NAMES = [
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
];

function formatMonthLong(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) return ym;
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

function formatMonthShort(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) return ym;
  return `${SHORT_MONTH_NAMES[m - 1]} ${y}`;
}

function shiftYearMonth(ym: string, deltaMonths: number): string {
  const [y, m] = ym.split("-").map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1 + deltaMonths, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(
    2,
    "0"
  )}`;
}

export async function GET(request: NextRequest) {
  await connection();
  const auth = await requireAuthWithConfig(request);
  if (!auth.ok) return auth.response;

  try {
    const config = auth.config;
    const userId = auth.user.id;
    const plantTz = resolvePlantTimezone(config.plantTimezone);
    const ist = getIstParts(new Date(), plantTz);
    const todayIst = ist.dateStr;
    const currentMonth = todayIst.slice(0, 7);

    const reqMonth = request.nextUrl.searchParams.get("month")?.trim();
    const selectedMonth =
      reqMonth && /^\d{4}-\d{2}$/.test(reqMonth) && reqMonth <= currentMonth
        ? reqMonth
        : currentMonth;

    const monthStart = `${selectedMonth}-01`;
    const monthEnd =
      selectedMonth === currentMonth ? todayIst : `${selectedMonth}-31`;
    const { startUtc: monthStartUtc } = getIstDayBounds(monthStart, plantTz);
    const { endUtc: monthEndUtc } = getIstDayBounds(
      monthEnd > todayIst ? todayIst : monthEnd,
      plantTz
    );

    const fourteenDaysAgoDate = shiftIstDate(todayIst, -14);
    const { startUtc: fourteenDaysStartUtc } = getIstDayBounds(
      fourteenDaysAgoDate,
      plantTz
    );
    const { endUtc: todayEndUtc } = getIstDayBounds(todayIst, plantTz);

    // Find matching billing cycle for the selected month
    const [selY, selM] = selectedMonth.split("-").map(Number);
    const [curY, curM] = currentMonth.split("-").map(Number);
    const monthDiff = ((selY || curY) - curY) * 12 + ((selM || curM) - curM);
    const cycleWindow = getBillingCycleWindowByOffset(
      config.billingResetDay,
      Math.min(0, Math.max(-36, monthDiff)),
      new Date(),
      plantTz
    );

    const [
      monthDailyRows,
      monthSummaryRow,
      cycleDailyRows,
      cycleCalibration,
      allMonthsList,
      allLifetimeDailyAgg,
      allLifetimeYearlyAgg,
      latestReading,
      weatherCacheRow,
      pastCompletedRows,
      monthReadings,
      monthLogs,
      monthVoltageEvents,
      recentShadowReadings,
      recentShadowLogs,
    ] = await Promise.all([
      prisma.dailySummary.findMany({
        where: { userId, date: { gte: monthStart, lte: monthEnd } },
        orderBy: { date: "asc" },
      }),
      prisma.monthlySummary.findUnique({
        where: { userId_yearMonth: { userId, yearMonth: selectedMonth } },
      }),
      prisma.dailySummary.findMany({
        where: {
          userId,
          date: {
            gte: cycleWindow.cycleStart,
            lte: cycleWindow.effectiveEndDate,
          },
        },
        orderBy: { date: "asc" },
      }),
      prisma.billingCalibration.findUnique({
        where: {
          userId_cycleStart: {
            userId,
            cycleStart: cycleWindow.cycleStart,
          },
        },
      }),
      prisma.monthlySummary.findMany({
        where: { userId },
        select: { yearMonth: true },
        orderBy: { yearMonth: "desc" },
        take: 24,
      }),
      prisma.dailySummary.aggregate({
        where: { userId },
        _sum: { generationKwh: true, savingsInr: true },
      }),
      prisma.yearlySummary.aggregate({
        where: { userId },
        _sum: { generationKwh: true, savingsInr: true },
      }),
      prisma.telemetryReading.findFirst({
        where: { userId },
        select: { totalEnergyKwh: true },
        orderBy: { timestamp: "desc" },
      }),
      prisma.weatherCache.findUnique({ where: { userId } }),
      prisma.dailySummary.findMany({
        where: {
          userId,
          isCompleted: true,
          date: { lt: todayIst },
          generationKwh: { gt: 3.0 },
        },
        select: { date: true, generationKwh: true },
        orderBy: { date: "desc" },
        take: 7,
      }),
      prisma.telemetryReading.findMany({
        where: {
          userId,
          timestamp: { gte: monthStartUtc, lte: monthEndUtc },
        },
        select: { timestamp: true, powerW: true, gridVoltageV: true },
        orderBy: { timestamp: "asc" },
      }),
      prisma.telemetryLog.findMany({
        where: {
          userId,
          dateStr: { gte: monthStart, lte: monthEnd },
        },
        select: {
          dateStr: true,
          minuteKey: true,
          generationPowerW: true,
          gridVoltageV: true,
        },
        orderBy: [{ dateStr: "asc" }, { minuteKey: "asc" }],
      }),
      prisma.voltageEvent.findMany({
        where: {
          userId,
          timestamp: { gte: monthStartUtc, lte: monthEndUtc },
        },
        orderBy: { timestamp: "desc" },
      }),
      prisma.telemetryReading.findMany({
        where: {
          userId,
          timestamp: { gte: fourteenDaysStartUtc, lte: todayEndUtc },
        },
        select: { timestamp: true, powerW: true, gridVoltageV: true },
        orderBy: { timestamp: "asc" },
      }),
      prisma.telemetryLog.findMany({
        where: {
          userId,
          dateStr: { gte: fourteenDaysAgoDate, lte: todayIst },
        },
        select: {
          dateStr: true,
          minuteKey: true,
          generationPowerW: true,
          gridVoltageV: true,
        },
        orderBy: [{ dateStr: "asc" }, { minuteKey: "asc" }],
      }),
    ]);

    const weather = await getWeatherAndSolarForecast({
      userId,
      configOverride: config,
      weatherCacheOverride: weatherCacheRow,
      pastCompletedOverride: pastCompletedRows,
      allowStaleCache: true,
    });

    const coords = resolvePlantCoordinates(config.latitude, config.longitude);
    const panelLayout = sanitizePanelLayoutPrefs(config.panelLayoutConfig);
    const layoutSummary = summarizePanelLayout(panelLayout);

    // 1. Solar Generation Summary for the Reporting Month
    const dailyTotalKwh = monthDailyRows.reduce((s, d) => s + d.generationKwh, 0);
    const totalKwh = Number(
      Math.max(dailyTotalKwh, monthSummaryRow?.generationKwh ?? 0).toFixed(2)
    );
    const activeRows = monthDailyRows.filter((d) => d.generationKwh > 0);
    const activeDaysCount = activeRows.length;
    const dailyAvgKwh =
      activeDaysCount > 0
        ? Number((totalKwh / activeDaysCount).toFixed(2))
        : 0;
    const bestRow = [...activeRows].sort(
      (a, b) => b.generationKwh - a.generationKwh
    )[0];

    // 2. KSEB Net-Metering & Cumulative ROI
    const lifetimeAnchorKwh = Math.max(
      config.lifetimeTotalKwh,
      latestReading?.totalEnergyKwh ?? 0,
      allLifetimeYearlyAgg._sum.generationKwh ?? 0,
      allLifetimeDailyAgg._sum.generationKwh ?? 0
    );
    const loggedSavingsInr = Math.max(
      allLifetimeYearlyAgg._sum.savingsInr ?? 0,
      allLifetimeDailyAgg._sum.savingsInr ?? 0
    );
    const loggedGenKwh = Math.max(
      allLifetimeYearlyAgg._sum.generationKwh ?? 0,
      allLifetimeDailyAgg._sum.generationKwh ?? 0
    );
    const unitRate =
      loggedSavingsInr > 0 && loggedGenKwh > 0
        ? loggedSavingsInr / loggedGenKwh
        : config.importTariffInr;
    const totalSavedInr = Math.round(
      Math.max(loggedSavingsInr, lifetimeAnchorKwh * unitRate)
    );

    const rawCycleGen = cycleDailyRows.reduce((s, d) => s + d.generationKwh, 0);
    const rawCycleExport = config.externalCtInstalled
      ? cycleDailyRows.reduce((s, d) => s + d.exportKwh, 0)
      : 0;
    const rawCycleImport = config.externalCtInstalled
      ? cycleDailyRows.reduce((s, d) => s + d.importKwh, 0)
      : 0;

    const billingCalc = calculateKsebBillingAndRoi({
      cycleGenerationKwh: rawCycleGen,
      cycleExportKwh: cycleCalibration
        ? cycleCalibration.ksebExportKwh
        : rawCycleExport,
      cycleImportKwh: cycleCalibration
        ? cycleCalibration.ksebImportKwh
        : rawCycleImport,
      carriedForwardKwh: cycleCalibration
        ? cycleCalibration.carriedForwardKwh
        : config.carriedForwardUnits,
      importTariffInr: config.importTariffInr,
      exportTariffInr: config.exportTariffInr,
      fixedMonthlyChargeInr: config.fixedMonthlyChargeInr,
      installationCostInr: config.installationCostInr,
      lifetimeGenerationKwh: lifetimeAnchorKwh,
      lifetimeSavingsInr: totalSavedInr,
      forecastRemainingGenerationKwh: 0,
      avgDailyConsumptionKwh: null,
      hasCalibration: Boolean(cycleCalibration),
      hasExternalCt: config.externalCtInstalled,
      billingResetDay: config.billingResetDay,
      calibrationNote: cycleCalibration?.note ?? null,
      calibratedAt: cycleCalibration?.calibratedAt ?? null,
      cycleWindow,
    });

    // 3. Grid Loss, Panel Health & Cleaning Status
    const gridLoss = computeMonthlyGridLossReport({
      monthPrefix: selectedMonth,
      monthLabel: formatMonthShort(selectedMonth),
      latitude: coords.latitude,
      longitude: coords.longitude,
      capacityKw: config.capacityKw,
      importTariffInr: config.importTariffInr,
      readings: monthReadings,
      logs: monthLogs,
      persistedEvents: monthVoltageEvents,
      hourlyByDateMap: weather.hourlyByDateMap,
      plantTimezone: plantTz,
    });

    const shadowProfile = analyzeShadowProfileAndHealth({
      latitude: coords.latitude,
      longitude: coords.longitude,
      capacityKw: config.capacityKw,
      voltageThresholdV: config.voltageThreshold,
      readings: recentShadowReadings,
      logs: recentShadowLogs,
      hourlyByDateMap: weather.hourlyByDateMap,
      plantTimezone: plantTz,
    });

    const todayForecastSummary =
      weather.forecast7Days.find((d) => d.date === todayIst) ?? null;
    const cleaningStatus = computePanelCleaningStatus({
      todayIst,
      lastPanelCleanDate: config.lastPanelCleanDate,
      lastSignificantRainDate: weather.lastSignificantRainDate,
      pastDaysSummary: weather.pastDaysSummary,
      todaySummary: todayForecastSummary,
      dailySummaries: pastCompletedRows.map((d) => ({ ...d, isCompleted: true })),
      efficiencyCalFactor: weather.efficiencyCalFactor,
    });

    // Build month selector options
    const monthSet = new Set<string>([currentMonth, selectedMonth]);
    for (let i = 0; i < 12; i++) {
      monthSet.add(shiftYearMonth(currentMonth, -i));
    }
    for (const m of allMonthsList) {
      if (m.yearMonth <= currentMonth) {
        monthSet.add(m.yearMonth);
      }
    }
    const availableMonths = Array.from(monthSet)
      .sort((a, b) => (a < b ? 1 : -1))
      .map((value) => ({
        value,
        label: formatMonthShort(value),
      }));

    const payload: MonthlyReportPayload = {
      generatedAtIso: new Date().toISOString(),
      generatedAtLabel: formatIstDateTime12h(new Date(), plantTz),
      monthPrefix: selectedMonth,
      monthLabel: formatMonthLong(selectedMonth),
      availableMonths,
      plant: {
        plantName: config.plantName,
        capacityKw: config.capacityKw,
        systemType: "Deye On-Grid (Single-Phase 230V)",
        arraySummary: layoutSummary.singleRoofBadge,
        panelTilt: config.panelTilt,
        panelAzimuth: config.panelAzimuth,
        coordinatesLabel: `${coords.latitude.toFixed(4)}° N, ${coords.longitude.toFixed(4)}° E`,
      },
      generation: {
        totalKwh,
        dailyAvgKwh,
        activeDaysCount,
        bestDay: bestRow
          ? {
              date: bestRow.date,
              dateLabel: formatIstDateShort(bestRow.date),
              generationKwh: Number(bestRow.generationKwh.toFixed(2)),
            }
          : null,
        dailyLedger: monthDailyRows.map((d) => ({
          date: d.date,
          dateLabel: formatIstDateShort(d.date),
          generationKwh: Number(d.generationKwh.toFixed(1)),
          exportKwh: Number(d.exportKwh.toFixed(1)),
          importKwh: Number(d.importKwh.toFixed(1)),
          savingsInr: Math.round(d.savingsInr),
        })),
      },
      billing: {
        cycleRangeLabel: `${formatIstDateShort(
          cycleWindow.cycleStart
        )} – ${formatIstDateShort(cycleWindow.cycleEnd)}`,
        exportedKwh: billingCalc.cycleExportKwh,
        importedKwh: billingCalc.cycleImportKwh,
        carriedForwardKwh: billingCalc.carriedForwardKwh,
        netBalanceKwh: billingCalc.netBalanceKwh,
        estimatedBillInr: billingCalc.estimatedPayableBillInr,
        isSurplus: billingCalc.isCreditBalance,
        monthlySavingsInr: Math.round(
          Math.max(
            monthSummaryRow?.savingsInr ?? 0,
            monthDailyRows.reduce((s, d) => s + d.savingsInr, 0)
          )
        ),
        isCalibrated: billingCalc.isMeterCalibrated,
        roiProgressPct: billingCalc.roi.paybackProgressPct,
        cumulativeSavingsInr: billingCalc.roi.cumulativeSavingsInr,
        installationCostInr: billingCalc.roi.installationCostInr,
        remainingToRecoverInr: billingCalc.roi.remainingToRecoverInr,
      },
      reliability: {
        gridLossKwh: gridLoss.totalLostKwh,
        gridLossInr: gridLoss.totalLostInr,
        gridLossEventsCount: gridLoss.eventCount,
        gridLossBanner: gridLoss.bannerText,
        topGridEvents: gridLoss.events.slice(0, 10).map((e) => ({
          dateLabel: e.dateLabel,
          timeRange: e.timeRange,
          cause: e.cause,
          lostKwh: e.lostKwh,
          lostInr: e.lostInr,
        })),
        panelHealthPct: shadowProfile.panelHealthPct,
        panelHealthLabel: shadowProfile.panelHealthLabel,
        shadowStatusBadge: shadowProfile.statusBadge,
        cleaningStatusText: cleaningStatus.statusText,
        dryDays: cleaningStatus.dryDays,
        cleaningRecommended: cleaningStatus.cleaningRecommended,
      },
    };

    return NextResponse.json(payload, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Monthly PDF report GET error:", error);
    return NextResponse.json(
      { error: "Unable to build monthly solar report." },
      { status: 500 }
    );
  }
}
