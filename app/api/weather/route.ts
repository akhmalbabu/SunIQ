import { NextRequest, NextResponse, connection } from "next/server";
import { requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getCompleteDashboardSnapshot } from "@/lib/dashboard-service";
import { getHourlyWeatherForDate } from "@/lib/weather-service";
import { fetchDeyeIntradayForDate } from "@/lib/deye-service";
import { buildWeatherMergedCurve } from "@/lib/telemetry-merge";
import { getIstDayBounds, getIstParts } from "@/lib/time";

async function buildWeatherDateResponse(
  userId: string,
  dateParam: string | null,
  forceRefresh: boolean
) {
  const [view, snapshot] = await Promise.all([
    getHourlyWeatherForDate(userId, dateParam, { forceRefresh }),
    getCompleteDashboardSnapshot({ userId, forceWeatherRefresh: forceRefresh }),
  ]);

  let readings: Array<{
    timestamp: Date;
    powerW: number;
    gridVoltageV: number;
    exportPowerW: number;
    importPowerW: number;
  }> = [];
  let logs: Array<{
    minuteKey: string;
    generationPowerW: number;
    gridVoltageV: number;
    gridPowerW: number;
    purchasePowerW: number;
  }> = [];

  if (!view.isFuture) {
    const { startUtc, endUtc } = getIstDayBounds(view.selectedDate);
    [readings, logs] = await Promise.all([
      prisma.telemetryReading.findMany({
        where: { userId, timestamp: { gte: startUtc, lte: endUtc } },
        orderBy: { timestamp: "asc" },
      }),
      prisma.telemetryLog.findMany({
        where: { userId, dateStr: view.selectedDate },
        orderBy: { minuteKey: "asc" },
      }),
    ]);

    if (!view.isToday && readings.length < 4 && snapshot.config.deyeConnected) {
      await fetchDeyeIntradayForDate(userId, view.selectedDate);
      readings = await prisma.telemetryReading.findMany({
        where: { userId, timestamp: { gte: startUtc, lte: endUtc } },
        orderBy: { timestamp: "asc" },
      });
    }
  }

  const mergedCurve = buildWeatherMergedCurve({
    readings,
    logs,
    selectedHourly: view.selectedHourly,
    isFuture: view.isFuture,
  });

  const chartSeries = mergedCurve
    .filter((pt) => pt.actualPowerW !== null)
    .map((pt) => ({
      timeKey: pt.timeKey,
      actualPowerW: pt.actualPowerW,
    }));

  // Also include raw minute keys if readings existed without mergedCurve filter
  if (chartSeries.length === 0 && readings.length > 0 && !view.isFuture) {
    for (const r of readings) {
      const p = getIstParts(r.timestamp);
      chartSeries.push({
        timeKey: `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`,
        actualPowerW: Math.round(r.powerW),
      });
    }
  }

  return {
    weather: view.weather,
    advisorCards: snapshot.advisorCards,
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
  };
}

export async function GET(request: NextRequest) {
  await connection();
  const auth = await requireAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const dateParam = request.nextUrl.searchParams.get("date");
    const payload = await buildWeatherDateResponse(auth.user.id, dateParam, false);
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
  const auth = await requireAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const dateParam = request.nextUrl.searchParams.get("date");
    const payload = await buildWeatherDateResponse(auth.user.id, dateParam, true);
    return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Weather refresh error:", error);
    return NextResponse.json(
      { error: "Unable to refresh weather forecast." },
      { status: 500 }
    );
  }
}
