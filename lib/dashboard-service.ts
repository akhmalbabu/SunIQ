import type { PlantConfig } from "@prisma/client";
import { prisma } from "./prisma";
import { recoverPastDateTelemetryAndAlerts } from "./deye-service";
import { classifyVoltage } from "./error-translator";
import {
  computeDcToAcEfficiencyPct,
  resolveStoredHomeLoadW,
} from "./power-balance";
import {
  getWeatherAndSolarForecast,
  isWeatherCacheStale,
} from "./weather-service";
import { buildCombinedIntradaySeries } from "./telemetry-merge";
import { calculateKsebBillingAndRoi } from "./billing-service";
import { buildSmartAdvisorCards } from "./ai-advisor";
import {
  calculateSolarPosition,
  computeSunriseSunsetForDate,
  resolvePlantCoordinates,
} from "./sun-astronomy";
import { sanitizePanelLayoutPrefs } from "./solar-3d-config";
import {
  computePanelCleaningStatus,
  computeSmartApplianceAdvice,
} from "./smart-features";
import { analyzeShadowProfileAndHealth } from "./shadow-profiler";
import {
  build24HourVoltageHeatmap,
  computeMonthlyGridLossReport,
} from "./grid-loss-tracker";
import {
  formatIstDateFull,
  formatIstDateTime12h,
  formatIstTime12h,
  getBillingCycleWindow,
  getIstDayBounds,
  getIstParts,
  shiftIstDate,
} from "./time";
import {
  formatPlantIso,
  getTimezoneShortLabel,
  resolvePlantTimezone,
} from "./timezone";
import { computeUnifiedSolarMetrics } from "./solarCalculations";

function synthesizeAstronomicalWattsForMinute(params: {
  dayPredictedKwh: number;
  dateStr: string;
  latitude: number;
  longitude: number;
  hour24: number;
  minute: number;
  sunriseMinute: number;
  sunsetMinute: number;
  plantTimezone?: string | null;
}): number {
  const m = params.hour24 * 60 + params.minute;
  if (
    m < params.sunriseMinute ||
    m > params.sunsetMinute ||
    params.dayPredictedKwh <= 0
  ) {
    return 0;
  }
  const pos = calculateSolarPosition({
    latitude: params.latitude,
    longitude: params.longitude,
    dateStr: params.dateStr,
    minuteOfDay: m,
    plantTimezone: params.plantTimezone,
  });
  if (pos.elevationDeg <= 0.5) return 0;
  const weight = Math.pow(Math.sin((pos.elevationDeg * Math.PI) / 180), 1.3);
  const daylightHours = Math.max(4, (params.sunsetMinute - params.sunriseMinute) / 60);
  const peakW = (params.dayPredictedKwh * 1000) / (daylightHours * 0.54);
  return Math.round(peakW * weight);
}

const recoveredPastDates = new Set<string>();

function sanitizeRawJson(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed.stationLatest && typeof parsed.stationLatest === "object") {
      parsed.stationLatest = Object.fromEntries(
        Object.entries(parsed.stationLatest as Record<string, unknown>).filter(
          ([k]) => !/battery|soc|chargePower|dischargePower/i.test(k)
        )
      );
    }
    if (Array.isArray(parsed.deviceDataList)) {
      parsed.deviceDataList = (
        parsed.deviceDataList as Array<Record<string, unknown>>
      ).filter((item) => {
        const k = String(item.key ?? item.name ?? "");
        return !/battery|soc|bms|charge|discharge/i.test(k);
      });
    }
    return JSON.stringify(parsed);
  } catch {
    return null;
  }
}

const READING_CHART_SELECT = {
  timestamp: true,
  powerW: true,
  dayEnergyKwh: true,
  totalEnergyKwh: true,
  gridVoltageV: true,
  gridCurrentA: true,
  gridFrequencyHz: true,
  dcVoltageV: true,
  dcCurrentA: true,
  pv1VoltageV: true,
  pv1CurrentA: true,
  pv2VoltageV: true,
  pv2CurrentA: true,
  acVoltageV: true,
  acCurrentA: true,
  inverterTempC: true,
  efficiencyPct: true,
  loggerSignalPct: true,
  exportPowerW: true,
  importPowerW: true,
  consumptionPowerW: true,
} as const;

export async function getCompleteDashboardSnapshot(options: {
  userId: string;
  date?: string | null;
  forceWeatherRefresh?: boolean;
  configOverride?: PlantConfig;
  onWeatherStale?: () => void;
}) {
  const { userId } = options;
  const config =
    options.configOverride ??
    (await prisma.plantConfig.findUnique({ where: { userId } })) ??
    (await prisma.plantConfig.create({ data: { userId } }));

  const now = new Date();
  const plantTz = resolvePlantTimezone(config.plantTimezone);
  const ist = getIstParts(now, plantTz);
  const todayIst = ist.dateStr;

  const requestedDate =
    options?.date && /^\d{4}-\d{2}-\d{2}$/.test(options.date) && options.date <= todayIst
      ? options.date
      : todayIst;

  const isToday = requestedDate === todayIst;
  const selectedMonthPrefix = requestedDate.slice(0, 7); // YYYY-MM
  const selectedYearPrefix = requestedDate.slice(0, 4); // YYYY

  const { startUtc: selectedStartUtc, endUtc: selectedEndUtc } =
    getIstDayBounds(requestedDate, plantTz);
  const { startUtc: todayStartUtc, endUtc: todayEndUtc } = getIstDayBounds(
    todayIst,
    plantTz
  );
  const cycleWindow = getBillingCycleWindow(
    config.billingResetDay,
    now,
    plantTz
  );

  const monthStartStr = `${selectedMonthPrefix}-01`;
  const analyticsRangeStartStr =
    monthStartStr < shiftIstDate(todayIst, -14)
      ? monthStartStr
      : shiftIstDate(todayIst, -14);
  const { startUtc: analyticsStartUtc } = getIstDayBounds(
    analyticsRangeStartStr,
    plantTz
  );

  // Execute all dashboard & weather DB reads in a single parallel batch
  const [
    weatherCacheRow,
    pastCompletedRows,
    initialSelectedReadings,
    initialSelectedLogs,
    initialTodayReadings,
    initialTodayLogs,
    latestReading,
    latestTodayLog,
    selectedYearDaily,
    selectedMonthSummaryRow,
    selectedYearSummaryRow,
    allLifetimeDailyAgg,
    allLifetimeYearlyAgg,
    totalSyncedDaysCount,
    voltageEvents,
    unreadAlertCount,
    calibration,
    cycleSummaries,
    currentHourAiReport,
    analyticsReadings,
    analyticsLogs,
  ] = await Promise.all([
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
        timestamp: { gte: selectedStartUtc, lte: selectedEndUtc },
      },
      select: READING_CHART_SELECT,
      orderBy: { timestamp: "asc" },
    }),
    prisma.telemetryLog.findMany({
      where: { userId, dateStr: requestedDate },
      orderBy: { minuteKey: "asc" },
    }),
    isToday
      ? Promise.resolve([])
      : prisma.telemetryReading.findMany({
          where: {
            userId,
            timestamp: { gte: todayStartUtc, lte: todayEndUtc },
          },
          select: READING_CHART_SELECT,
          orderBy: { timestamp: "asc" },
        }),
    isToday
      ? Promise.resolve([])
      : prisma.telemetryLog.findMany({
          where: { userId, dateStr: todayIst },
          orderBy: { minuteKey: "asc" },
        }),
    prisma.telemetryReading.findFirst({
      where: { userId },
      orderBy: { timestamp: "desc" },
    }),
    prisma.telemetryLog.findFirst({
      where: { userId },
      orderBy: [{ dateStr: "desc" }, { minuteKey: "desc" }],
    }),
    prisma.dailySummary.findMany({
      where: { userId, date: { startsWith: selectedYearPrefix } },
      orderBy: { date: "asc" },
    }),
    prisma.monthlySummary.findUnique({
      where: { userId_yearMonth: { userId, yearMonth: selectedMonthPrefix } },
    }),
    prisma.yearlySummary.findUnique({
      where: { userId_year: { userId, year: selectedYearPrefix } },
    }),
    prisma.dailySummary.aggregate({
      where: { userId },
      _sum: { generationKwh: true, savingsInr: true },
    }),
    prisma.yearlySummary.aggregate({
      where: { userId },
      _sum: { generationKwh: true, savingsInr: true },
    }),
    prisma.dailySummary.count({ where: { userId } }),
    prisma.voltageEvent.findMany({
      where: {
        userId,
        timestamp: { gte: new Date(Date.now() - 35 * 86_400_000) },
      },
      orderBy: { timestamp: "desc" },
      take: 200,
    }),
    prisma.inverterAlert.count({
      where: { userId, isRead: false },
    }),
    prisma.billingCalibration.findUnique({
      where: { userId_cycleStart: { userId, cycleStart: cycleWindow.cycleStart } },
    }),
    prisma.dailySummary.findMany({
      where: {
        userId,
        date: { gte: cycleWindow.cycleStart, lte: todayIst },
      },
      orderBy: { date: "asc" },
    }),
    prisma.hourlyAiReport.findUnique({
      where: {
        userId_dateStr_hourSlot: {
          userId,
          dateStr: todayIst,
          hourSlot: ist.hour,
        },
      },
      select: { id: true },
    }),
    prisma.telemetryReading.findMany({
      where: {
        userId,
        timestamp: { gte: analyticsStartUtc, lte: todayEndUtc },
      },
      select: { timestamp: true, powerW: true, gridVoltageV: true },
      orderBy: { timestamp: "asc" },
    }),
    prisma.telemetryLog.findMany({
      where: {
        userId,
        dateStr: { gte: analyticsRangeStartStr, lte: todayIst },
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

  if (!options.forceWeatherRefresh && isWeatherCacheStale(weatherCacheRow, config)) {
    options.onWeatherStale?.();
  }

  const weather = await getWeatherAndSolarForecast({
    userId,
    forceRefresh: options.forceWeatherRefresh,
    configOverride: config,
    weatherCacheOverride: weatherCacheRow,
    pastCompletedOverride: pastCompletedRows,
    allowStaleCache: !options.forceWeatherRefresh,
  });

  let selectedReadings = initialSelectedReadings;
  const selectedLogs = initialSelectedLogs;
  let todayReadings = initialTodayReadings;
  let todayLogs = initialTodayLogs;
  let allRecentVoltageEvents = voltageEvents;
  let selectedDaySummary = selectedYearDaily.find((d) => d.date === requestedDate);

  const canFetchDeye = Boolean(config.deyeAccessToken || config.stationId);
  const recoveryKey = `${userId}:${requestedDate}`;
  const needsPastRecovery =
    !isToday &&
    canFetchDeye &&
    !recoveredPastDates.has(recoveryKey) &&
    (selectedReadings.length < 4 ||
      selectedReadings.every((r) => r.pv1VoltageV === 0 && r.gridCurrentA === 0));

  // On-demand intraday history + voltage spike + Deye alert recovery for past dates
  if (needsPastRecovery) {
    const recovered = await recoverPastDateTelemetryAndAlerts(userId, requestedDate);
    if (recovered.success) {
      recoveredPastDates.add(recoveryKey);
    }
    const [freshReadings, freshDay, freshEvents] = await Promise.all([
      prisma.telemetryReading.findMany({
        where: { userId, timestamp: { gte: selectedStartUtc, lte: selectedEndUtc } },
        select: READING_CHART_SELECT,
        orderBy: { timestamp: "asc" },
      }),
      prisma.dailySummary.findUnique({ where: { userId_date: { userId, date: requestedDate } } }),
      prisma.voltageEvent.findMany({
        where: {
          userId,
          timestamp: { gte: new Date(Date.now() - 35 * 86_400_000) },
        },
        orderBy: { timestamp: "desc" },
        take: 200,
      }),
    ]);
    selectedReadings = freshReadings;
    if (freshDay) selectedDaySummary = freshDay;
    allRecentVoltageEvents = freshEvents;
  }

  if (isToday) {
    todayReadings = selectedReadings;
    todayLogs = selectedLogs;
  }

  const monthSummaries = selectedYearDaily.filter((d) =>
    d.date.startsWith(selectedMonthPrefix)
  );

  // Live Real-Time Electrical Telemetry (prefer freshest between 1-min TelemetryLog and TelemetryReading)
  const useFreshLog =
    Boolean(latestTodayLog) &&
    (!latestReading ||
      latestTodayLog!.timestamp.getTime() >= latestReading.timestamp.getTime());
  const hasLiveReading = Boolean(latestReading || latestTodayLog);
  const rawLivePowerW = useFreshLog
    ? latestTodayLog!.generationPowerW
    : latestReading?.powerW ?? 0;
  const liveGridVoltageV = hasLiveReading
    ? Number(
        (useFreshLog
          ? latestTodayLog!.gridVoltageV
          : latestReading!.gridVoltageV
        ).toFixed(1)
      )
    : 0;
  const liveGridCurrentA = Number(
    (useFreshLog ? latestTodayLog!.gridCurrentA : latestReading?.gridCurrentA ?? 0).toFixed(
      2
    )
  );
  const liveDcVoltageV = Number(
    (useFreshLog ? latestTodayLog!.dcVoltageV : latestReading?.dcVoltageV ?? 0).toFixed(1)
  );
  const liveDcCurrentA = Number(
    (useFreshLog ? latestTodayLog!.dcCurrentA : latestReading?.dcCurrentA ?? 0).toFixed(2)
  );
  const liveAcVoltageV = hasLiveReading
    ? Number((latestReading?.acVoltageV ?? liveGridVoltageV).toFixed(1))
    : 0;
  const liveAcCurrentA = Number((latestReading?.acCurrentA ?? liveGridCurrentA).toFixed(2));

  const pv1V = latestReading?.pv1VoltageV ?? 0;
  const pv1A = latestReading?.pv1CurrentA ?? 0;
  const pv2V = latestReading?.pv2VoltageV ?? 0;
  const pv2A = latestReading?.pv2CurrentA ?? 0;
  const pvStringPowerW = pv1V * pv1A + pv2V * pv2A;
  const liveDcInputW = hasLiveReading
    ? Math.max(
        0,
        Math.round(
          pvStringPowerW > 5 &&
            (!useFreshLog ||
              Math.abs(latestTodayLog!.generationPowerW - (latestReading?.powerW ?? 0)) <= 60)
            ? pvStringPowerW
            : liveDcVoltageV * liveDcCurrentA
        )
      )
    : 0;

  // Single Source of Truth for live power, energy, voltage/current, status & midnight standby reset
  const liveReadingTs = useFreshLog
    ? latestTodayLog!.timestamp
    : latestReading?.timestamp ?? null;
  const hasActiveTodayGen = Boolean(
    todayReadings.some((r) => r.powerW > 25) ||
      todayLogs.some((l) => l.generationPowerW > 25) ||
      rawLivePowerW > 25 ||
      liveDcInputW > 25
  );
  const rawTodayKwh = isToday
    ? Math.max(
        selectedDaySummary?.generationKwh ?? 0,
        useFreshLog ? latestTodayLog!.todayKwh : latestReading?.dayEnergyKwh ?? 0
      )
    : 0;
  const unifiedToday = computeUnifiedSolarMetrics({
    plantTimezone: plantTz,
    now,
    lastReadingTimestamp: liveReadingTs,
    powerW: rawLivePowerW,
    dcInputW: liveDcInputW,
    todayKwh: rawTodayKwh,
    targetKwh: weather.todayPredictedKwh,
    gridVoltageV: liveGridVoltageV,
    acVoltageV: liveAcVoltageV,
    acCurrentA: liveAcCurrentA,
    gridCurrentA: liveGridCurrentA,
    pvVoltageV: liveDcVoltageV,
    pvCurrentA: liveDcCurrentA,
    externalCtInstalled: config.externalCtInstalled,
    voltageThreshold: config.voltageThreshold,
    sunriseMinute: weather.todaySunWindow?.sunriseMinute,
    sunsetMinute: weather.todaySunWindow?.sunsetMinute,
    hasActiveTodayGeneration: hasActiveTodayGen,
    deyeConnected: Boolean(config.deyeAccessToken && config.stationId),
    isOk: hasLiveReading,
    isStale: false,
    hasData: hasLiveReading,
  });
  const livePowerW = unifiedToday.powerW;
  const liveEfficiencyPct = computeDcToAcEfficiencyPct(livePowerW, unifiedToday.dcInputW);

  const todayPeakDcV = Math.max(
    ...todayReadings.map((r) => r.dcVoltageV),
    ...todayLogs.map((l) => l.dcVoltageV),
    0
  );
  const todayPeakDcA = Math.max(
    ...todayReadings.map((r) => r.dcCurrentA),
    ...todayLogs.map((l) => l.dcCurrentA),
    0
  );
  const todayPeakAcA = Math.max(...todayReadings.map((r) => r.acCurrentA), liveAcCurrentA, 0);
  const livePeakPowerW = Math.max(
    ...todayReadings.map((r) => r.powerW),
    ...todayLogs.map((l) => l.generationPowerW),
    livePowerW
  );
  const todayPeakVoltageV = Math.max(
    ...todayReadings.map((r) => r.gridVoltageV),
    ...todayLogs.map((l) => l.gridVoltageV),
    liveGridVoltageV
  );

  // Selected Day Core Output & Prediction
  const selectedDayReadingKwh = Math.max(
    ...selectedReadings.map((r) => r.dayEnergyKwh),
    ...selectedLogs.map((l) => l.todayKwh),
    0
  );
  const dayEnergyKwh = isToday
    ? unifiedToday.todayKwh
    : Number(Math.max(selectedDaySummary?.generationKwh ?? 0, selectedDayReadingKwh).toFixed(2));
  const selectedDayPeakPowerW = Math.max(
    ...selectedReadings.map((r) => r.powerW),
    ...selectedLogs.map((l) => l.generationPowerW),
    selectedDaySummary?.peakPowerW ?? 0
  );

  const weatherCardForSelected =
    weather.forecast7Days.find((d) => d.date === requestedDate) ??
    weather.pastDaysSummary.find((d) => d.date === requestedDate);

  const selectedDayPredictedKwh = Number(
    (
      weatherCardForSelected?.predictedKwh ??
      (selectedDaySummary?.predictedKwh && selectedDaySummary.predictedKwh > 0
        ? selectedDaySummary.predictedKwh
        : config.capacityKw * 4.5 * weather.efficiencyCalFactor)
    ).toFixed(2)
  );

  const selectedDayAvgCloudPct =
    weatherCardForSelected?.avgCloudCoverPct ??
    selectedDaySummary?.avgCloudCoverPct ??
    22;
  const selectedDayPeakWindow12h =
    weatherCardForSelected?.peakWindow12h ?? weather.todayPeakWindow12h;

  // Production Summary for selected date's Month & Year
  const dailyMonthGen = monthSummaries.reduce((s, d) => s + d.generationKwh, 0);
  const thisMonthProductionKwh = Number(
    Math.max(dailyMonthGen, selectedMonthSummaryRow?.generationKwh ?? 0).toFixed(1)
  );

  const dailyYearGen = selectedYearDaily.reduce((s, d) => s + d.generationKwh, 0);
  const thisYearProductionKwh = Number(
    Math.max(dailyYearGen, selectedYearSummaryRow?.generationKwh ?? 0).toFixed(1)
  );

  const [yNum, mNum] = selectedMonthPrefix.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(yNum, mNum, 0)).getUTCDate();
  const isSelectedCurrentMonth = selectedMonthPrefix === todayIst.slice(0, 7);

  const forecastMap = new Map(weather.forecast7Days.map((f) => [f.date, f.predictedKwh]));
  const avgForecastDaily =
    weather.forecast7Days.length > 0
      ? weather.forecast7Days.reduce((s, f) => s + f.predictedKwh, 0) /
        weather.forecast7Days.length
      : config.capacityKw * 4.5;

  let thisMonthPredictedKwh = 0;
  let elapsedMonthDays = daysInMonth;

  if (isSelectedCurrentMonth) {
    elapsedMonthDays = monthSummaries.filter((d) => d.date < todayIst).length;
    let remainingMonthPredicted = 0;
    for (let d = ist.day; d <= daysInMonth; d++) {
      const dStr = `${selectedMonthPrefix}-${String(d).padStart(2, "0")}`;
      remainingMonthPredicted += forecastMap.get(dStr) ?? avgForecastDaily;
    }
    const pastElapsedMonthKwh = monthSummaries
      .filter((d) => d.date < todayIst)
      .reduce((s, d) => s + d.generationKwh, 0);
    thisMonthPredictedKwh = Number(
      (pastElapsedMonthKwh + remainingMonthPredicted).toFixed(1)
    );
  } else {
    const sumPredicted = monthSummaries.reduce(
      (s, d) => s + (d.predictedKwh > 0 ? d.predictedKwh : avgForecastDaily),
      0
    );
    thisMonthPredictedKwh = Number(
      (sumPredicted > 0 ? sumPredicted : daysInMonth * avgForecastDaily).toFixed(1)
    );
  }

  // Money Saved Summary (Selected Day, Selected Month, Selected Year, All-Time Total anchored by lifetimeTotalKwh)
  const todaySavedInr = Math.round(
    selectedDaySummary?.savingsInr ?? dayEnergyKwh * config.importTariffInr
  );
  const dailyMonthSaved = monthSummaries.reduce((s, d) => s + d.savingsInr, 0);
  const thisMonthSavedInr = Math.round(
    Math.max(dailyMonthSaved, selectedMonthSummaryRow?.savingsInr ?? 0)
  );
  const dailyYearSaved = selectedYearDaily.reduce((s, d) => s + d.savingsInr, 0);
  const thisYearSavedInr = Math.round(
    Math.max(dailyYearSaved, selectedYearSummaryRow?.savingsInr ?? 0)
  );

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
  const measuredUnitValue =
    loggedSavingsInr > 0 && loggedGenKwh > 0
      ? loggedSavingsInr / loggedGenKwh
      : config.importTariffInr;
  const totalSavedInr = Math.round(
    Math.max(
      loggedSavingsInr,
      lifetimeAnchorKwh * measuredUnitValue,
      thisYearSavedInr
    )
  );

  // Build Combined Main Chart series (baseline 5-min history + 1-min TelemetryLog overrides)
  const hourlyForSelected = weather.hourlyByDateMap?.[requestedDate] ?? [];
  const coords = resolvePlantCoordinates(config.latitude, config.longitude);
  const selectedSunBounds = weatherCardForSelected
    ? {
        sunriseMinute: Math.round(weatherCardForSelected.sunriseDecimalHour * 60),
        sunsetMinute: Math.round(weatherCardForSelected.sunsetDecimalHour * 60),
        startHour: weatherCardForSelected.startHour,
        endHour: weatherCardForSelected.endHour,
      }
    : computeSunriseSunsetForDate({
        latitude: coords.latitude,
        longitude: coords.longitude,
        dateStr: requestedDate,
        plantTimezone: plantTz,
      });

  const chartSeries = buildCombinedIntradaySeries({
    readings: selectedReadings,
    logs: selectedLogs,
    hourlyForSelected,
    synthesizeFallbackW: (h, min) =>
      synthesizeAstronomicalWattsForMinute({
        dayPredictedKwh: selectedDayPredictedKwh,
        dateStr: requestedDate,
        latitude: coords.latitude,
        longitude: coords.longitude,
        hour24: h,
        minute: min,
        sunriseMinute: selectedSunBounds.sunriseMinute,
        sunsetMinute: selectedSunBounds.sunsetMinute,
        plantTimezone: plantTz,
      }),
    voltageThresholdV: config.voltageThreshold,
    officialDayKwh: dayEnergyKwh > 0 ? dayEnergyKwh : undefined,
    capacityKw: config.capacityKw,
    startHour: selectedSunBounds.startHour,
    endHour: selectedSunBounds.endHour,
    plantTimezone: plantTz,
  });

  // KSEB 3rd-of-month billing + ROI (always current cycle & lifetime)
  const rawCycleGen = cycleSummaries.reduce((s, d) => s + d.generationKwh, 0);
  const rawCycleExport = config.externalCtInstalled
    ? cycleSummaries.reduce((s, d) => s + d.exportKwh, 0)
    : 0;
  const rawCycleImport = config.externalCtInstalled
    ? cycleSummaries.reduce((s, d) => s + d.importKwh, 0)
    : 0;
  const avgDailyConsumption = calibration
    ? Number(
        (
          Math.max(
            0,
            rawCycleGen + calibration.ksebImportKwh - calibration.ksebExportKwh
          ) / Math.max(1, cycleWindow.daysElapsed)
        ).toFixed(2)
      )
    : config.externalCtInstalled && cycleSummaries.some((d) => d.consumptionKwh > 0)
    ? Number(
        (
          cycleSummaries.reduce((s, d) => s + d.consumptionKwh, 0) /
          Math.max(1, cycleSummaries.length)
        ).toFixed(2)
      )
    : null;

  let forecastRemainingGen = 0;
  for (let offset = 1; offset <= cycleWindow.daysRemaining; offset++) {
    const dStr = shiftIstDate(todayIst, offset);
    forecastRemainingGen += forecastMap.get(dStr) ?? avgForecastDaily;
  }

  const billing = calculateKsebBillingAndRoi({
    cycleGenerationKwh: rawCycleGen,
    cycleExportKwh: calibration ? calibration.ksebExportKwh : rawCycleExport,
    cycleImportKwh: calibration ? calibration.ksebImportKwh : rawCycleImport,
    carriedForwardKwh: calibration
      ? calibration.carriedForwardKwh
      : config.carriedForwardUnits,
    importTariffInr: config.importTariffInr,
    exportTariffInr: config.exportTariffInr,
    fixedMonthlyChargeInr: config.fixedMonthlyChargeInr,
    installationCostInr: config.installationCostInr,
    lifetimeGenerationKwh: lifetimeAnchorKwh,
    lifetimeSavingsInr: totalSavedInr,
    forecastRemainingGenerationKwh: forecastRemainingGen,
    avgDailyConsumptionKwh: avgDailyConsumption,
    hasCalibration: Boolean(calibration),
    hasExternalCt: config.externalCtInstalled,
    billingResetDay: config.billingResetDay,
    cycleWindow: {
      ...cycleWindow,
      cycleOffset: 0,
      isCurrentCycle: true,
      effectiveEndDate:
        cycleWindow.todayIst < cycleWindow.cycleEnd
          ? cycleWindow.todayIst
          : cycleWindow.cycleEnd,
    },
    calibrationNote: calibration?.note ?? null,
    calibratedAt: calibration?.calibratedAt ?? null,
  });

  // Over-voltage diagnostics (both Today/7d summary and Selected Date diagnostics)
  const todayStartIso = getIstDayBounds(todayIst, plantTz).startUtc.getTime();
  const selectedStartMs = selectedStartUtc.getTime();
  const selectedEndMs = selectedEndUtc.getTime();
  const sevenDaysAgoMs = Date.now() - 7 * 86_400_000;
  const todaySpikes = allRecentVoltageEvents.filter(
    (e) =>
      e.timestamp.getTime() >= todayStartIso &&
      e.peakVoltageV >= config.voltageThreshold
  );
  const selectedDayVoltageEvents = allRecentVoltageEvents.filter(
    (e) =>
      e.timestamp.getTime() >= selectedStartMs &&
      e.timestamp.getTime() <= selectedEndMs
  );
  const selectedDaySpikes = selectedDayVoltageEvents.filter(
    (e) => e.peakVoltageV >= config.voltageThreshold
  );
  const selectedDaytimeTripsCount = selectedDayVoltageEvents.filter(
    (e) => e.isDaytimeTrip
  ).length;
  const selectedDayLostKwh = Number(
    selectedDayVoltageEvents
      .reduce((s, e) => s + e.estimatedLostKwh, 0)
      .toFixed(2)
  );
  const selectedPeakVoltageV = Number(
    Math.max(
      ...selectedReadings.map((r) => r.gridVoltageV),
      ...selectedLogs.map((l) => l.gridVoltageV),
      selectedDaySummary?.peakVoltageV ?? 0,
      ...selectedDayVoltageEvents.map((e) => e.peakVoltageV),
      isToday ? liveGridVoltageV : config.voltageNominal
    ).toFixed(1)
  );

  const spikes7d = allRecentVoltageEvents.filter(
    (e) =>
      e.timestamp.getTime() >= sevenDaysAgoMs &&
      e.peakVoltageV >= config.voltageThreshold
  );
  const daytimeTripsTotal = allRecentVoltageEvents.filter(
    (e) => e.isDaytimeTrip
  ).length;
  const totalLostKwh = Number(
    allRecentVoltageEvents.reduce((s, e) => s + e.estimatedLostKwh, 0).toFixed(2)
  );

  // 2. Smart Panel Cleaning & Rain Auto-Reset Status
  const todayForecastSummary =
    weather.forecast7Days.find((d) => d.date === todayIst) ?? null;
  const panelCleaning = computePanelCleaningStatus({
    todayIst,
    lastPanelCleanDate: config.lastPanelCleanDate,
    lastSignificantRainDate: weather.lastSignificantRainDate,
    pastDaysSummary: weather.pastDaysSummary,
    todaySummary: todayForecastSummary,
    dailySummaries: selectedYearDaily,
    efficiencyCalFactor: weather.efficiencyCalFactor,
  });

  // 3. 3D Shadow Profiler & Temperature-Normalized Panel Efficiency Health (%)
  const fourteenDaysAgoMs = Date.now() - 14 * 86_400_000;
  const fourteenDaysAgoDate = shiftIstDate(todayIst, -14);
  const shadowProfile = analyzeShadowProfileAndHealth({
    latitude: coords.latitude,
    longitude: coords.longitude,
    capacityKw: config.capacityKw,
    voltageThresholdV: config.voltageThreshold,
    readings: analyticsReadings.filter((r) => r.timestamp.getTime() >= fourteenDaysAgoMs),
    logs: analyticsLogs.filter((l) => l.dateStr >= fourteenDaysAgoDate),
    hourlyByDateMap: weather.hourlyByDateMap,
    plantTimezone: plantTz,
  });

  // 4. Monthly KSEB Grid Outage & Over-Voltage (>253V) Loss Tracker + 24-Hour Heatmap
  const monthNames = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const [mYr, mMo] = selectedMonthPrefix.split("-").map(Number);
  const monthLabel =
    mYr && mMo ? `${monthNames[mMo - 1]} ${mYr}` : selectedMonthPrefix;

  const monthlyGridLoss = computeMonthlyGridLossReport({
    monthPrefix: selectedMonthPrefix,
    monthLabel,
    latitude: coords.latitude,
    longitude: coords.longitude,
    capacityKw: config.capacityKw,
    importTariffInr: config.importTariffInr,
    readings: analyticsReadings,
    logs: analyticsLogs,
    persistedEvents: allRecentVoltageEvents,
    hourlyByDateMap: weather.hourlyByDateMap,
    plantTimezone: plantTz,
  });

  const voltageHeatmap24h = build24HourVoltageHeatmap({
    dateStr: requestedDate,
    readings: selectedReadings,
    logs: selectedLogs,
    liveOverlay:
      isToday && liveGridVoltageV > 0
        ? { hour: ist.hour, gridVoltageV: liveGridVoltageV }
        : null,
    plantTimezone: plantTz,
  });

  const advisorCards = buildSmartAdvisorCards({
    livePowerW,
    liveGridVoltageV,
    voltageWarningV: config.voltageWarning,
    voltageThresholdV: config.voltageThreshold,
    weather,
    recentPeakVoltageV: todayPeakVoltageV,
    recentTripCount7d: spikes7d.length,
    daysSinceLastRainOrClean: panelCleaning.dryDays,
    efficiencyCalFactor: weather.efficiencyCalFactor,
  });

  const isGeneratingDaylight =
    livePowerW >= 25 &&
    ist.hour >= weather.todaySunWindow.startHour &&
    ist.hour <= weather.todaySunWindow.endHour;
  const applianceAdvice = computeSmartApplianceAdvice({
    todayHourly: weather.todayHourly,
    sunWindow: weather.todaySunWindow,
    livePowerW,
    isGeneratingDaylight,
  });

  const voltageStatus = classifyVoltage(
    liveGridVoltageV,
    config.voltageWarning,
    config.voltageThreshold
  );

  const liveExportPowerW = Math.max(
    0,
    Math.round(useFreshLog ? latestTodayLog!.gridPowerW : latestReading?.exportPowerW ?? 0)
  );
  const liveImportPowerW = Math.max(
    0,
    Math.round(useFreshLog ? latestTodayLog!.purchasePowerW : latestReading?.importPowerW ?? 0)
  );
  const rawConsumptionW = Math.max(
    0,
    Math.round(
      useFreshLog ? latestTodayLog!.consumptionPowerW : latestReading?.consumptionPowerW ?? 0
    )
  );
  const liveConsumptionPowerW = resolveStoredHomeLoadW({
    generationPowerW: livePowerW,
    exportPowerW: liveExportPowerW,
    importPowerW: liveImportPowerW,
    consumptionPowerW: rawConsumptionW,
    externalCtInstalled: config.externalCtInstalled,
  });

  const resolvedGridPowerW = config.externalCtInstalled
    ? liveExportPowerW
    : livePowerW > 0
    ? liveExportPowerW > 0
      ? liveExportPowerW
      : Math.round(livePowerW)
    : 0;
  const resolvedImportPowerW = config.externalCtInstalled ? liveImportPowerW : 0;

  const co2AvoidedKg = Number((lifetimeAnchorKwh * 0.82).toFixed(1));
  const treesPlanted = Math.round((lifetimeAnchorKwh * 0.82) / 21.77);
  const coalSavedKg = Number((lifetimeAnchorKwh * 0.4).toFixed(1));

  const selectedDateLabel = isToday
    ? `Today, ${formatIstDateFull(requestedDate)}`
    : formatIstDateFull(requestedDate);

  const liveTimestamp = useFreshLog
    ? latestTodayLog!.timestamp
    : latestReading?.timestamp ?? null;

  const unifiedStatus = computeUnifiedSolarMetrics({
    plantTimezone: plantTz,
    now,
    lastReadingTimestamp: liveTimestamp,
    powerW: livePowerW,
    dcInputW: unifiedToday.dcInputW,
    todayKwh: dayEnergyKwh,
    targetKwh: weather.todayPredictedKwh,
    gridVoltageV: liveGridVoltageV,
    acVoltageV: liveAcVoltageV,
    acCurrentA: liveAcCurrentA,
    gridCurrentA: liveGridCurrentA,
    pvVoltageV: liveDcVoltageV,
    pvCurrentA: liveDcCurrentA,
    exportPowerW: resolvedGridPowerW,
    importPowerW: resolvedImportPowerW,
    externalCtInstalled: config.externalCtInstalled,
    voltageThreshold: config.voltageThreshold,
    sunriseMinute: weather.todaySunWindow?.sunriseMinute,
    sunsetMinute: weather.todaySunWindow?.sunsetMinute,
    hasActiveTodayGeneration: hasActiveTodayGen,
    deyeConnected: Boolean(config.deyeAccessToken && config.stationId),
    isOk: hasLiveReading,
    isStale: false,
    hasData: hasLiveReading,
  });

  return {
    powerFlow: {
      externalCtInstalled: config.externalCtInstalled,
      generationPowerW: Math.round(livePowerW),
      dcInputW: unifiedToday.dcInputW,
      efficiencyPct: liveEfficiencyPct,
      consumptionPowerW: liveConsumptionPowerW,
      exportPowerW: resolvedGridPowerW,
      importPowerW: resolvedImportPowerW,
      lastUpdated12h: liveTimestamp ? formatIstTime12h(liveTimestamp, plantTz) : "--:--",
    },
    environmental: {
      lifetimeTotalKwh: Number(lifetimeAnchorKwh.toFixed(1)),
      co2AvoidedKg,
      treesPlanted,
      coalSavedKg,
    },
    navigation: {
      selectedDate: requestedDate,
      todayDate: todayIst,
      isToday,
      selectedDateLabel,
      plantStartDate: config.plantStartDate,
      totalSyncedDays: totalSyncedDaysCount,
      timezone: plantTz,
      tzAbbr: getTimezoneShortLabel(plantTz, now),
      localTime: formatPlantIso(now, plantTz),
    },
    config: {
      plantName: config.plantName,
      capacityKw: config.capacityKw,
      deyeConnected: Boolean(config.deyeAccessToken && config.stationId),
      latitude: config.latitude,
      longitude: config.longitude,
      plantTimezone: plantTz,
      panelTilt: config.panelTilt,
      panelAzimuth: config.panelAzimuth,
      panelLayoutConfig: sanitizePanelLayoutPrefs(config.panelLayoutConfig),
      lastPanelCleanDate: config.lastPanelCleanDate ?? null,
      efficiencyCalFactor: weather.efficiencyCalFactor,
      voltageNominal: config.voltageNominal,
      voltageWarning: config.voltageWarning,
      voltageThreshold: config.voltageThreshold,
      externalCtInstalled: config.externalCtInstalled,
      invertCtDirection: config.invertCtDirection,
      billingResetDay: config.billingResetDay,
      importTariffInr: config.importTariffInr,
      exportTariffInr: config.exportTariffInr,
      fixedMonthlyChargeInr: config.fixedMonthlyChargeInr,
      carriedForwardUnits: config.carriedForwardUnits,
      installationCostInr: config.installationCostInr,
      stationId: config.stationId,
      inverterSn: config.inverterSn,
      loggerSn: config.loggerSn,
      plantStartDate: config.plantStartDate,
      lifetimeTotalKwh: lifetimeAnchorKwh,
      deyeLastError: config.deyeLastError,
      lastSyncedLabel: config.lastSyncedAt
        ? formatIstDateTime12h(config.lastSyncedAt, plantTz)
        : "Awaiting Sync",
    },
    unreadAlertCount,
    overview: {
      row1: {
        externalCtInstalled: config.externalCtInstalled,
        livePowerW,
        dcInputW: unifiedToday.dcInputW,
        efficiencyPct: liveEfficiencyPct,
        homeLoadW: liveConsumptionPowerW,
        liveStatus: unifiedStatus.status,
        hasLiveReading,
        isGenerating: unifiedStatus.isGenerating,
        dayEnergyKwh,
        todayPeakPowerW: selectedDayPeakPowerW,
        livePeakPowerW,
        todayPredictedKwh: selectedDayPredictedKwh,
        todayAvgCloudCoverPct: selectedDayAvgCloudPct,
        todayPeakWindow12h: selectedDayPeakWindow12h,
      },
      summary: {
        solarKw: unifiedStatus.solarKw,
        todayKwh: unifiedStatus.todayKwh,
        targetKwh: unifiedStatus.targetKwh,
        acVoltage: unifiedStatus.acVoltage,
        acCurrent: unifiedStatus.acCurrent,
        pvVoltage: unifiedStatus.pvVoltage,
        pvCurrent: unifiedStatus.pvCurrent,
        voltageLimit: unifiedStatus.voltageLimit,
        isVoltageAlert: unifiedStatus.isVoltageAlert,
        status: unifiedStatus.status,
        solarProgress: unifiedStatus.solarProgress,
        timezone: unifiedStatus.timezone,
        localDate: unifiedStatus.localDate,
        localTime: unifiedStatus.localTime,
      },
      row2: {
        gridVoltageV: liveGridVoltageV,
        gridCurrentA: liveGridCurrentA,
        voltageStatus,
        todayPeakVoltageV,
        dcVoltageV: liveDcVoltageV,
        dcCurrentA: liveDcCurrentA,
        todayPeakDcV,
        todayPeakDcA,
        acVoltageV: liveAcVoltageV,
        acCurrentA: liveAcCurrentA,
        todayPeakAcA,
      },
      row3: {
        thisMonthProductionKwh,
        thisMonthPredictedKwh,
        thisYearProductionKwh,
        selectedMonthLabel: selectedMonthPrefix,
        selectedYearLabel: selectedYearPrefix,
        elapsedMonthDays,
        daysInMonth,
      },
      chartSeries,
      row5: {
        todaySavedInr,
        dayEnergyKwh,
        thisMonthSavedInr,
        thisYearSavedInr,
        totalSavedInr,
        lifetimeAnchorKwh,
      },
      technicalDetails: {
        pv1VoltageV: latestReading?.pv1VoltageV ?? 0,
        pv1CurrentA: latestReading?.pv1CurrentA ?? 0,
        pv2VoltageV: latestReading?.pv2VoltageV ?? 0,
        pv2CurrentA: latestReading?.pv2CurrentA ?? 0,
        efficiencyPct: liveEfficiencyPct,
        inverterTempC: latestReading?.inverterTempC ?? 28,
        gridFrequencyHz: latestReading?.gridFrequencyHz ?? 50.0,
        loggerSignalPct: latestReading?.loggerSignalPct ?? 94,
        lastReadingTime12h: latestReading
          ? formatIstTime12h(latestReading.timestamp, plantTz)
          : "--:--",
        rawJson: sanitizeRawJson(latestReading?.rawJson),
      },
    },
    weather,
    panelCleaning,
    shadowProfile,
    applianceAdvice,
    hourlyAiStatus: {
      currentHourSlot: ist.hour,
      startHour: weather.todaySunWindow.startHour,
      endHour: weather.todaySunWindow.endHour,
      hasCurrentHourReport: Boolean(currentHourAiReport),
    },
    advisorCards,
    overVoltage: {
      liveGridVoltageV,
      voltageStatus,
      selectedDate: requestedDate,
      selectedPeakVoltageV,
      selectedSpikeCount: selectedDaySpikes.length,
      selectedDaytimeTripsCount,
      selectedDayLostKwh,
      todayPeakVoltageV: Number(todayPeakVoltageV.toFixed(1)),
      todaySpikeCount: todaySpikes.length,
      spikeCount7d: spikes7d.length,
      daytimeTripsTotal,
      totalLostKwh,
      monthlyGridLoss,
      voltageHeatmap24h,
      selectedDayEvents: selectedDayVoltageEvents.map((e) => ({
        id: e.id,
        timestampIso: e.timestamp.toISOString(),
        dateStr: getIstParts(e.timestamp, plantTz).dateStr,
        timeLabel12h: formatIstDateTime12h(e.timestamp, plantTz),
        peakVoltageV: e.peakVoltageV,
        durationSec: e.durationSec,
        durationLabel:
          e.durationSec >= 60
            ? `${Math.round(e.durationSec / 60)} min`
            : `${e.durationSec} sec`,
        eventType: e.eventType,
        isDaytimeTrip: e.isDaytimeTrip,
        estimatedLostKwh: e.estimatedLostKwh,
        title: e.title,
        explanation: e.explanation,
        tip: e.tip,
        rawCode: e.rawCode,
        rawDetails: e.rawDetails,
      })),
      events: allRecentVoltageEvents.map((e) => ({
        id: e.id,
        timestampIso: e.timestamp.toISOString(),
        dateStr: getIstParts(e.timestamp, plantTz).dateStr,
        timeLabel12h: formatIstDateTime12h(e.timestamp, plantTz),
        peakVoltageV: e.peakVoltageV,
        durationSec: e.durationSec,
        durationLabel:
          e.durationSec >= 60
            ? `${Math.round(e.durationSec / 60)} min`
            : `${e.durationSec} sec`,
        eventType: e.eventType,
        isDaytimeTrip: e.isDaytimeTrip,
        estimatedLostKwh: e.estimatedLostKwh,
        title: e.title,
        explanation: e.explanation,
        tip: e.tip,
        rawCode: e.rawCode,
        rawDetails: e.rawDetails,
      })),
    },
    billing,
  };
}
