import { NextRequest, NextResponse, after, connection } from "next/server";
import type { PlantConfig } from "@prisma/client";
import { requireAuthWithConfig } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { buildSmartAdvisorCards } from "@/lib/ai-advisor";
import {
  computePanelCleaningStatus,
  computeSmartApplianceAdvice,
} from "@/lib/smart-features";
import { analyzeShadowProfileAndHealth } from "@/lib/shadow-profiler";
import { resolvePlantCoordinates } from "@/lib/sun-astronomy";
import { sanitizePanelLayoutPrefs } from "@/lib/solar-3d-config";
import {
  getHourlyWeatherForDate,
  getWeatherAndSolarForecast,
  isWeatherCacheStale,
  refreshWeatherCacheInBackground,
} from "@/lib/weather-service";
import { fetchDeyeIntradayForDate } from "@/lib/deye-service";
import { buildWeatherMergedCurve } from "@/lib/telemetry-merge";
import { getIstDayBounds, getIstParts, shiftIstDate } from "@/lib/time";
import { resolvePlantTimezone } from "@/lib/timezone";

const WEATHER_READING_SELECT = {
  timestamp: true,
  powerW: true,
  dayEnergyKwh: true,
  gridVoltageV: true,
  exportPowerW: true,
  importPowerW: true,
} as const;

async function buildWeatherDateResponse(
  config: PlantConfig,
  dateParam: string | null,
  forceRefresh: boolean
) {
  const userId = config.userId;
  const plantTz = resolvePlantTimezone(config.plantTimezone);
  const todayIst = getIstParts(new Date(), plantTz).dateStr;
  const maxForecastDate = shiftIstDate(todayIst, 6);
  const selectedDate =
    dateParam &&
    /^\d{4}-\d{2}-\d{2}$/.test(dateParam) &&
    dateParam <= maxForecastDate &&
    dateParam >= "2020-01-01"
      ? dateParam
      : todayIst;

  const isToday = selectedDate === todayIst;
  const isFuture = selectedDate > todayIst;
  const { startUtc, endUtc } = getIstDayBounds(selectedDate, plantTz);
  const { startUtc: todayStartUtc, endUtc: todayEndUtc } = getIstDayBounds(
    todayIst,
    plantTz
  );
  const sevenDaysAgo = new Date(Date.now() - 7 * 86_400_000);
  const fourteenDaysAgoDate = shiftIstDate(todayIst, -14);
  const { startUtc: fourteenDaysStartUtc } = getIstDayBounds(
    fourteenDaysAgoDate,
    plantTz
  );

  const [
    weatherCacheRow,
    pastCompletedRows,
    initialReadings,
    logs,
    latestReading,
    latestTodayLog,
    todayVoltageReadings,
    todayVoltageLogs,
    spikes7d,
    selectedDaySummary,
    recentShadowReadings,
    recentShadowLogs,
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
    isFuture
      ? Promise.resolve([])
      : prisma.telemetryReading.findMany({
          where: { userId, timestamp: { gte: startUtc, lte: endUtc } },
          select: WEATHER_READING_SELECT,
          orderBy: { timestamp: "asc" },
        }),
    isFuture
      ? Promise.resolve([])
      : prisma.telemetryLog.findMany({
          where: { userId, dateStr: selectedDate },
          select: {
            minuteKey: true,
            generationPowerW: true,
            gridVoltageV: true,
            gridPowerW: true,
            purchasePowerW: true,
          },
          orderBy: { minuteKey: "asc" },
        }),
    prisma.telemetryReading.findFirst({
      where: { userId },
      select: { timestamp: true, powerW: true, gridVoltageV: true },
      orderBy: { timestamp: "desc" },
    }),
    prisma.telemetryLog.findFirst({
      where: { userId },
      select: {
        timestamp: true,
        generationPowerW: true,
        gridVoltageV: true,
        todayKwh: true,
      },
      orderBy: [{ dateStr: "desc" }, { minuteKey: "desc" }],
    }),
    isToday || isFuture
      ? Promise.resolve([])
      : prisma.telemetryReading.findMany({
          where: {
            userId,
            timestamp: { gte: todayStartUtc, lte: todayEndUtc },
          },
          select: { gridVoltageV: true },
        }),
    isToday || isFuture
      ? Promise.resolve([])
      : prisma.telemetryLog.findMany({
          where: { userId, dateStr: todayIst },
          select: { gridVoltageV: true },
        }),
    prisma.voltageEvent.count({
      where: {
        userId,
        timestamp: { gte: sevenDaysAgo },
        peakVoltageV: { gte: config.voltageThreshold },
      },
    }),
    isFuture
      ? Promise.resolve(null)
      : prisma.dailySummary.findUnique({
          where: { userId_date: { userId, date: selectedDate } },
          select: { generationKwh: true },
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

  const weatherStale = !forceRefresh && isWeatherCacheStale(weatherCacheRow, config);

  const weather = await getWeatherAndSolarForecast({
    userId,
    forceRefresh,
    configOverride: config,
    weatherCacheOverride: weatherCacheRow,
    pastCompletedOverride: pastCompletedRows,
    allowStaleCache: !forceRefresh,
  });

  const view = await getHourlyWeatherForDate(userId, selectedDate, {
    forceRefresh,
    configOverride: config,
    weatherOverride: weather,
  });

  let readings = initialReadings;
  const deyeConnected = Boolean(config.deyeAccessToken && config.stationId);

  if (!view.isToday && !view.isFuture && readings.length < 4 && deyeConnected) {
    await fetchDeyeIntradayForDate(userId, view.selectedDate);
    readings = await prisma.telemetryReading.findMany({
      where: { userId, timestamp: { gte: startUtc, lte: endUtc } },
      select: WEATHER_READING_SELECT,
      orderBy: { timestamp: "asc" },
    });
  }

  const useFreshLog =
    Boolean(latestTodayLog) &&
    (!latestReading ||
      latestTodayLog!.timestamp.getTime() >= latestReading.timestamp.getTime());
  const livePowerW = useFreshLog
    ? latestTodayLog!.generationPowerW
    : latestReading?.powerW ?? 0;
  const liveGridVoltageV =
    latestReading || latestTodayLog
      ? Number(
          (useFreshLog
            ? latestTodayLog!.gridVoltageV
            : latestReading!.gridVoltageV
          ).toFixed(1)
        )
      : 0;

  const todayPeakVoltageV = isToday
    ? Math.max(
        ...readings.map((r) => r.gridVoltageV),
        ...logs.map((l) => l.gridVoltageV),
        liveGridVoltageV
      )
    : Math.max(
        ...todayVoltageReadings.map((r) => r.gridVoltageV),
        ...todayVoltageLogs.map((l) => l.gridVoltageV),
        liveGridVoltageV
      );

  const todayForecastSummary =
    weather.forecast7Days.find((d) => d.date === todayIst) ?? null;
  const panelCleaning = computePanelCleaningStatus({
    todayIst,
    lastPanelCleanDate: config.lastPanelCleanDate,
    lastSignificantRainDate: weather.lastSignificantRainDate,
    pastDaysSummary: weather.pastDaysSummary,
    todaySummary: todayForecastSummary,
    dailySummaries: pastCompletedRows.map((d) => ({ ...d, isCompleted: true })),
    efficiencyCalFactor: weather.efficiencyCalFactor,
  });

  const coords = resolvePlantCoordinates(config.latitude, config.longitude);
  const shadowProfile = analyzeShadowProfileAndHealth({
    latitude: coords.latitude,
    longitude: coords.longitude,
    capacityKw: config.capacityKw,
    voltageThresholdV: config.voltageThreshold,
    readings: recentShadowReadings,
    logs: recentShadowLogs,
    hourlyByDateMap: weather.hourlyByDateMap,
    plantTimezone: weather.timezone,
  });

  const istNow = getIstParts(new Date(), weather.timezone);
  const applianceAdvice = computeSmartApplianceAdvice({
    todayHourly: weather.todayHourly,
    sunWindow: weather.todaySunWindow,
    livePowerW,
    isGeneratingDaylight:
      livePowerW >= 25 &&
      istNow.hour >= weather.todaySunWindow.startHour &&
      istNow.hour <= weather.todaySunWindow.endHour,
  });

  const advisorCards = buildSmartAdvisorCards({
    livePowerW,
    liveGridVoltageV,
    voltageWarningV: config.voltageWarning,
    voltageThresholdV: config.voltageThreshold,
    weather,
    recentPeakVoltageV: todayPeakVoltageV,
    recentTripCount7d: spikes7d,
    daysSinceLastRainOrClean: panelCleaning.dryDays,
    efficiencyCalFactor: weather.efficiencyCalFactor,
  });

  const maxReadingDayKwh =
    readings.length > 0 ? Math.max(...readings.map((r) => r.dayEnergyKwh)) : 0;
  const officialDayKwh = Math.max(
    selectedDaySummary?.generationKwh ?? 0,
    maxReadingDayKwh,
    isToday ? latestTodayLog?.todayKwh ?? 0 : 0
  );

  const mergedCurve = buildWeatherMergedCurve({
    readings,
    logs,
    selectedHourly: view.selectedHourly,
    isFuture: view.isFuture,
    officialDayKwh: officialDayKwh > 0 ? officialDayKwh : undefined,
    capacityKw: config.capacityKw,
    startHour: view.selectedSummary.startHour,
    endHour: view.selectedSummary.endHour,
    plantTimezone: weather.timezone,
  });

  const chartSeries = mergedCurve
    .filter((pt) => pt.actualPowerW !== null)
    .map((pt) => ({
      timeKey: pt.timeKey,
      actualPowerW: pt.actualPowerW,
    }));

  if (chartSeries.length === 0 && readings.length > 0 && !view.isFuture) {
    for (const r of readings) {
      const p = getIstParts(r.timestamp, weather.timezone);
      chartSeries.push({
        timeKey: `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`,
        actualPowerW: Math.round(r.powerW),
      });
    }
  }

  return {
    weatherStale,
    payload: {
      weather: view.weather,
      configSummary: {
        plantName: config.plantName,
        capacityKw: config.capacityKw,
        panelTilt: config.panelTilt,
        panelAzimuth: config.panelAzimuth,
        panelLayoutConfig: sanitizePanelLayoutPrefs(config.panelLayoutConfig),
        lastPanelCleanDate: config.lastPanelCleanDate ?? null,
      },
      panelCleaning,
      shadowProfile,
      applianceAdvice,
      advisorCards,
      chartSeries,
      mergedCurve,
      navigation: {
        selectedDate: view.selectedDate,
        todayDate: view.todayDate,
        maxForecastDate: view.maxForecastDate,
        isToday: view.isToday,
        isFuture: view.isFuture,
        selectedDateLabel: view.selectedDateLabel,
      },
      selectedHourly: view.selectedHourly,
      selectedSummary: view.selectedSummary,
    },
  };
}

export async function GET(request: NextRequest) {
  await connection();
  const auth = await requireAuthWithConfig(request);
  if (!auth.ok) return auth.response;

  try {
    const dateParam = request.nextUrl.searchParams.get("date");
    const { payload, weatherStale } = await buildWeatherDateResponse(
      auth.config,
      dateParam,
      false
    );

    if (weatherStale) {
      after(() => refreshWeatherCacheInBackground(auth.config));
    }

    return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Weather GET error:", error);
    return NextResponse.json(
      { error: "Unable to load weather forecast." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuthWithConfig(request);
  if (!auth.ok) return auth.response;

  try {
    const dateParam = request.nextUrl.searchParams.get("date");
    const { payload } = await buildWeatherDateResponse(auth.config, dateParam, true);
    return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Weather refresh error:", error);
    return NextResponse.json(
      { error: "Unable to refresh weather forecast." },
      { status: 500 }
    );
  }
}
