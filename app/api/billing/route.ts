import { NextRequest, NextResponse, after, connection } from "next/server";
import { requireAuthWithConfig } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { calculateKsebBillingAndRoi } from "@/lib/billing-service";
import { syncDeyeDataInBackground } from "@/lib/deye-service";
import {
  getWeatherAndSolarForecast,
  isWeatherCacheStale,
  refreshWeatherCacheInBackground,
} from "@/lib/weather-service";
import {
  formatIstDateTime12h,
  getBillingCycleWindowByOffset,
  getIstParts,
  shiftIstDate,
} from "@/lib/time";
import { resolvePlantTimezone } from "@/lib/timezone";

const BG_STALE_MS = 3 * 60 * 1000;

export async function GET(request: NextRequest) {
  await connection();
  const auth = await requireAuthWithConfig(request);
  if (!auth.ok) return auth.response;

  try {
    const rawOffset = Number(
      request.nextUrl.searchParams.get("offset") ??
        request.nextUrl.searchParams.get("cycleOffset") ??
        0
    );
    const cycleOffset = Number.isFinite(rawOffset)
      ? Math.min(0, Math.max(-36, Math.round(rawOffset)))
      : 0;

    const config = auth.config;
    const plantTz = resolvePlantTimezone(config.plantTimezone);
    const todayIst = getIstParts(new Date(), plantTz).dateStr;
    const cycleWindow = getBillingCycleWindowByOffset(
      config.billingResetDay,
      cycleOffset,
      new Date(),
      plantTz
    );

    const [
      calibration,
      cycleDays,
      allLifetimeDailyAgg,
      allLifetimeYearlyAgg,
      latestReading,
      weatherCacheRow,
      pastCompletedRows,
    ] = await Promise.all([
      prisma.billingCalibration.findUnique({
        where: {
          userId_cycleStart: {
            userId: auth.user.id,
            cycleStart: cycleWindow.cycleStart,
          },
        },
      }),
      prisma.dailySummary.findMany({
        where: {
          userId: auth.user.id,
          date: {
            gte: cycleWindow.cycleStart,
            lte: cycleWindow.effectiveEndDate,
          },
        },
        orderBy: { date: "desc" },
      }),
      prisma.dailySummary.aggregate({
        where: { userId: auth.user.id },
        _sum: { generationKwh: true, savingsInr: true },
      }),
      prisma.yearlySummary.aggregate({
        where: { userId: auth.user.id },
        _sum: { generationKwh: true, savingsInr: true },
      }),
      prisma.telemetryReading.findFirst({
        where: { userId: auth.user.id },
        select: { totalEnergyKwh: true },
        orderBy: { timestamp: "desc" },
      }),
      cycleWindow.isCurrentCycle
        ? prisma.weatherCache.findUnique({ where: { userId: auth.user.id } })
        : Promise.resolve(null),
      cycleWindow.isCurrentCycle
        ? prisma.dailySummary.findMany({
            where: {
              userId: auth.user.id,
              isCompleted: true,
              date: { lt: todayIst },
              generationKwh: { gt: 3.0 },
            },
            select: { date: true, generationKwh: true },
            orderBy: { date: "desc" },
            take: 7,
          })
        : Promise.resolve([]),
    ]);

    const weather = cycleWindow.isCurrentCycle
      ? await getWeatherAndSolarForecast({
          userId: auth.user.id,
          configOverride: config,
          weatherCacheOverride: weatherCacheRow,
          pastCompletedOverride: pastCompletedRows,
          allowStaleCache: true,
        })
      : null;

    const weatherStale =
      cycleWindow.isCurrentCycle && isWeatherCacheStale(weatherCacheRow, config);
    const hasDeyeCreds = Boolean(config.deyeAccessToken || config.deyeAccount);
    const deyeStale =
      hasDeyeCreds &&
      (!config.lastSyncedAt ||
        Date.now() - config.lastSyncedAt.getTime() >= BG_STALE_MS);

    if (weatherStale || deyeStale) {
      const userId = auth.user.id;
      after(async () => {
        await Promise.all([
          weatherStale
            ? refreshWeatherCacheInBackground(config)
            : Promise.resolve(),
          deyeStale ? syncDeyeDataInBackground(userId) : Promise.resolve(),
        ]);
      });
    }

    const rawCycleGen = cycleDays.reduce((s, d) => s + d.generationKwh, 0);
    const rawCycleExport = config.externalCtInstalled
      ? cycleDays.reduce((s, d) => s + d.exportKwh, 0)
      : 0;
    const rawCycleImport = config.externalCtInstalled
      ? cycleDays.reduce((s, d) => s + d.importKwh, 0)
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
      : config.externalCtInstalled && cycleDays.some((d) => d.consumptionKwh > 0)
      ? Number(
          (
            cycleDays.reduce((s, d) => s + d.consumptionKwh, 0) /
            Math.max(1, cycleDays.length)
          ).toFixed(2)
        )
      : null;

    let forecastRemainingGen = 0;
    if (cycleWindow.isCurrentCycle && weather) {
      const forecastMap = new Map(
        weather.forecast7Days.map((f) => [f.date, f.predictedKwh])
      );
      const avgForecastDaily =
        weather.forecast7Days.length > 0
          ? weather.forecast7Days.reduce((s, f) => s + f.predictedKwh, 0) /
            weather.forecast7Days.length
          : config.capacityKw * 4.5;
      for (let offset = 1; offset <= cycleWindow.daysRemaining; offset++) {
        const dStr = shiftIstDate(cycleWindow.todayIst, offset);
        forecastRemainingGen += forecastMap.get(dStr) ?? avgForecastDaily;
      }
    }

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
      Math.max(loggedSavingsInr, lifetimeAnchorKwh * measuredUnitValue)
    );

    const billing = calculateKsebBillingAndRoi({
      cycleGenerationKwh: rawCycleGen,
      cycleExportKwh: calibration ? calibration.ksebExportKwh : rawCycleExport,
      cycleImportKwh: calibration ? calibration.ksebImportKwh : rawCycleImport,
      carriedForwardKwh: calibration
        ? calibration.carriedForwardKwh
        : cycleWindow.isCurrentCycle
        ? config.carriedForwardUnits
        : 0,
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
      cycleWindow,
      calibrationNote: calibration?.note ?? null,
      calibratedAt: calibration?.calibratedAt ?? null,
    });

    return NextResponse.json(
      {
        billing,
        tariffs: {
          importTariffInr: config.importTariffInr,
          exportTariffInr: config.exportTariffInr,
          fixedMonthlyChargeInr: config.fixedMonthlyChargeInr,
          carriedForwardUnits: config.carriedForwardUnits,
          billingResetDay: config.billingResetDay,
        },
        calibration: calibration
          ? {
              ksebImportKwh: calibration.ksebImportKwh,
              ksebExportKwh: calibration.ksebExportKwh,
              carriedForwardKwh: calibration.carriedForwardKwh,
              note: calibration.note ?? "",
              calibratedAtLabel: formatIstDateTime12h(calibration.calibratedAt, plantTz),
            }
          : null,
        cycleDays: cycleDays.map((d) => ({
          date: d.date,
          generationKwh: d.generationKwh,
          exportKwh: d.exportKwh,
          importKwh: d.importKwh,
          savingsInr: d.savingsInr,
        })),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Billing GET error:", error);
    return NextResponse.json(
      { error: "Failed to load billing summary." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuthWithConfig(request);
  if (!auth.ok) return auth.response;

  try {
    const body = (await request.json()) as {
      cycleOffset?: number;
      ksebImportKwh?: number;
      ksebExportKwh?: number;
      carriedForwardKwh?: number;
      note?: string;
    };

    const config = auth.config;
    const rawOffset = Number(body.cycleOffset ?? 0);
    const cycleOffset = Number.isFinite(rawOffset)
      ? Math.min(0, Math.max(-36, Math.round(rawOffset)))
      : 0;
    const window = getBillingCycleWindowByOffset(
      config.billingResetDay,
      cycleOffset
    );

    const ksebImportKwh = Math.max(0, Number(body.ksebImportKwh ?? 0));
    const ksebExportKwh = Math.max(0, Number(body.ksebExportKwh ?? 0));
    const carriedForwardKwh = Math.max(0, Number(body.carriedForwardKwh ?? 0));

    await Promise.all([
      prisma.billingCalibration.upsert({
        where: {
          userId_cycleStart: {
            userId: auth.user.id,
            cycleStart: window.cycleStart,
          },
        },
        update: {
          cycleEnd: window.cycleEnd,
          ksebImportKwh,
          ksebExportKwh,
          carriedForwardKwh,
          note: body.note?.trim() || "Manual KSEB meter calibration",
          calibratedAt: new Date(),
        },
        create: {
          userId: auth.user.id,
          cycleStart: window.cycleStart,
          cycleEnd: window.cycleEnd,
          ksebImportKwh,
          ksebExportKwh,
          carriedForwardKwh,
          note: body.note?.trim() || "Manual KSEB meter calibration",
        },
      }),
      window.isCurrentCycle
        ? prisma.plantConfig.update({
            where: { userId: auth.user.id },
            data: { carriedForwardUnits: carriedForwardKwh },
          })
        : Promise.resolve(),
    ]);

    return NextResponse.json(
      { success: true, cycleStart: window.cycleStart, cycleEnd: window.cycleEnd },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Billing calibration POST error:", error);
    return NextResponse.json(
      { error: "Failed to save calibration." },
      { status: 500 }
    );
  }
}
