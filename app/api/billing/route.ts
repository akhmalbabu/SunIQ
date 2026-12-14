import { NextRequest, NextResponse, connection } from "next/server";
import { requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getCompleteDashboardSnapshot } from "@/lib/dashboard-service";
import { calculateKsebBillingAndRoi } from "@/lib/billing-service";
import {
  formatIstDateTime12h,
  getBillingCycleWindowByOffset,
  shiftIstDate,
} from "@/lib/time";

export async function GET(request: NextRequest) {
  await connection();
  const auth = await requireAuth(request);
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

    const snapshot = await getCompleteDashboardSnapshot({ userId: auth.user.id });
    const cycleWindow = getBillingCycleWindowByOffset(
      snapshot.config.billingResetDay,
      cycleOffset
    );

    const [calibration, cycleDays] = await Promise.all([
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
    ]);

    let billing = snapshot.billing;
    if (!cycleWindow.isCurrentCycle || calibration) {
      const rawCycleGen = cycleDays.reduce((s, d) => s + d.generationKwh, 0);
      const rawCycleExport = cycleDays.reduce((s, d) => s + d.exportKwh, 0);
      const rawCycleImport = cycleDays.reduce((s, d) => s + d.importKwh, 0);
      const avgDailyConsumption =
        cycleDays.length > 0
          ? cycleDays.reduce((s, d) => s + d.consumptionKwh, 0) / cycleDays.length
          : 14.5;

      let forecastRemainingGen = 0;
      if (cycleWindow.isCurrentCycle) {
        const forecastMap = new Map(
          snapshot.weather.forecast7Days.map((f) => [f.date, f.predictedKwh])
        );
        const avgForecastDaily =
          snapshot.weather.forecast7Days.length > 0
            ? snapshot.weather.forecast7Days.reduce(
                (s, f) => s + f.predictedKwh,
                0
              ) / snapshot.weather.forecast7Days.length
            : snapshot.config.capacityKw * 4.5;
        for (let offset = 1; offset <= cycleWindow.daysRemaining; offset++) {
          const dStr = shiftIstDate(cycleWindow.todayIst, offset);
          forecastRemainingGen += forecastMap.get(dStr) ?? avgForecastDaily;
        }
      }

      billing = calculateKsebBillingAndRoi({
        cycleGenerationKwh: rawCycleGen,
        cycleExportKwh: calibration ? calibration.ksebExportKwh : rawCycleExport,
        cycleImportKwh: calibration ? calibration.ksebImportKwh : rawCycleImport,
        carriedForwardKwh: calibration
          ? calibration.carriedForwardKwh
          : cycleWindow.isCurrentCycle
          ? snapshot.config.carriedForwardUnits
          : 0,
        importTariffInr: snapshot.config.importTariffInr,
        exportTariffInr: snapshot.config.exportTariffInr,
        fixedMonthlyChargeInr: snapshot.config.fixedMonthlyChargeInr,
        installationCostInr: snapshot.config.installationCostInr,
        lifetimeGenerationKwh: snapshot.overview.row5.lifetimeAnchorKwh,
        lifetimeSavingsInr: snapshot.overview.row5.totalSavedInr,
        forecastRemainingGenerationKwh: forecastRemainingGen,
        avgDailyConsumptionKwh: avgDailyConsumption,
        billingResetDay: snapshot.config.billingResetDay,
        cycleWindow,
        calibrationNote: calibration?.note ?? null,
        calibratedAt: calibration?.calibratedAt ?? null,
      });
    }

    return NextResponse.json(
      {
        billing,
        tariffs: {
          importTariffInr: snapshot.config.importTariffInr,
          exportTariffInr: snapshot.config.exportTariffInr,
          fixedMonthlyChargeInr: snapshot.config.fixedMonthlyChargeInr,
          carriedForwardUnits: snapshot.config.carriedForwardUnits,
          billingResetDay: snapshot.config.billingResetDay,
        },
        calibration: calibration
          ? {
              ksebImportKwh: calibration.ksebImportKwh,
              ksebExportKwh: calibration.ksebExportKwh,
              carriedForwardKwh: calibration.carriedForwardKwh,
              note: calibration.note ?? "",
              calibratedAtLabel: formatIstDateTime12h(calibration.calibratedAt),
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
  const auth = await requireAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const body = (await request.json()) as {
      cycleOffset?: number;
      ksebImportKwh?: number;
      ksebExportKwh?: number;
      carriedForwardKwh?: number;
      note?: string;
    };

    const config = await prisma.plantConfig.upsert({
      where: { userId: auth.user.id },
      update: {},
      create: { userId: auth.user.id },
    });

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

    await prisma.billingCalibration.upsert({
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
    });

    if (window.isCurrentCycle) {
      await prisma.plantConfig.update({
        where: { userId: auth.user.id },
        data: { carriedForwardUnits: carriedForwardKwh },
      });
    }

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
