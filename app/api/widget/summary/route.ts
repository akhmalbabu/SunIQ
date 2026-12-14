import { NextRequest, NextResponse, connection } from "next/server";
import type { PlantConfig } from "@prisma/client";
import { getAuthenticatedUserWithConfig } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { fetchLiveDeyeTelemetry } from "@/lib/deye-service";
import { getWeatherAndSolarForecast } from "@/lib/weather-service";
import { getIstParts } from "@/lib/time";

export interface WidgetSummaryResponse {
  plantName: string;
  solarKw: number;
  todayKwh: number;
  targetKwh: number;
  acVoltage: number;
  acCurrent: number;
  dcVoltage: number;
  dcCurrent: number;
  voltageLimit: number;
  gridStatus: string;
  solarCurveProgress: number;
  isLive: boolean;
  updatedAt: string;
}

const WIDGET_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Cache-Control": "no-store, max-age=0",
};

function formatIstIso(date: Date = new Date()): string {
  const safe = Number.isNaN(date.getTime()) ? new Date() : date;
  const p = getIstParts(safe);
  return `${p.dateStr}T${String(p.hour).padStart(2, "0")}:${String(
    p.minute
  ).padStart(2, "0")}:${String(p.second).padStart(2, "0")}+05:30`;
}

function computeSolarCurveProgress(
  sunriseMinute = 360, // 06:00 IST fallback
  sunsetMinute = 1110 // 18:30 IST fallback
): number {
  const nowIst = getIstParts();
  const nowMinute = nowIst.hour * 60 + nowIst.minute;
  if (sunsetMinute <= sunriseMinute) return 0;
  const raw = (nowMinute - sunriseMinute) / (sunsetMinute - sunriseMinute);
  return Number(Math.min(1, Math.max(0, raw)).toFixed(2));
}

function formatWidgetPlantName(config?: PlantConfig | null): string {
  if (!config) return "5.0 kWp Deye Inverter";
  const cap = Number.isFinite(config.capacityKw) && config.capacityKw > 0
    ? config.capacityKw
    : 5.0;
  const rawName = config.plantName?.trim();
  if (!rawName || rawName === "My Solar Plant") {
    return `${cap.toFixed(1)} kWp Deye Inverter`;
  }
  if (/kw/i.test(rawName)) return rawName;
  return `${cap.toFixed(1)} kWp ${rawName}`;
}

async function resolveWidgetPlantConfig(
  request: NextRequest
): Promise<PlantConfig | null> {
  // 1. If session cookie is present (e.g. browser testing), use that exact user's plant
  const auth = await getAuthenticatedUserWithConfig(request);
  if (auth?.config) {
    return auth.config;
  }

  // 2. Allow optional stationId or plant selector for multi-plant setups
  const stationParam = request.nextUrl.searchParams.get("stationId")?.trim();
  if (stationParam) {
    const byStation = await prisma.plantConfig.findFirst({
      where: { stationId: stationParam },
      orderBy: { updatedAt: "desc" },
    });
    if (byStation) return byStation;
  }

  const plantParam = request.nextUrl.searchParams.get("plant")?.trim();
  if (plantParam) {
    const byName = await prisma.plantConfig.findFirst({
      where: {
        plantName: { equals: plantParam, mode: "insensitive" },
      },
      orderBy: { updatedAt: "desc" },
    });
    if (byName) return byName;
  }

  // 3. Default to the most recently synced configured Deye plant
  const activePlant = await prisma.plantConfig.findFirst({
    where: {
      OR: [
        { stationId: { not: null } },
        { deyeAccessToken: { not: null } },
        { deyeAccount: { not: null } },
      ],
    },
    orderBy: [{ lastSyncedAt: "desc" }, { updatedAt: "desc" }],
  });
  if (activePlant) return activePlant;

  return prisma.plantConfig.findFirst({
    orderBy: { updatedAt: "desc" },
  });
}

function buildSafeDefaultSummary(): WidgetSummaryResponse {
  return {
    plantName: "5.0 kWp Deye Inverter",
    solarKw: 0,
    todayKwh: 0,
    targetKwh: 0,
    acVoltage: 0,
    acCurrent: 0,
    dcVoltage: 0,
    dcCurrent: 0,
    voltageLimit: 253.0,
    gridStatus: "Offline",
    solarCurveProgress: computeSolarCurveProgress(360, 1110),
    isLive: false,
    updatedAt: formatIstIso(new Date()),
  };
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: WIDGET_HEADERS,
  });
}

export async function GET(request: NextRequest) {
  await connection();

  try {
    const config = await resolveWidgetPlantConfig(request);
    if (!config) {
      return NextResponse.json(buildSafeDefaultSummary(), {
        status: 200,
        headers: WIDGET_HEADERS,
      });
    }

    const todayIst = getIstParts().dateStr;
    const [live, weather, todaySummary] = await Promise.all([
      fetchLiveDeyeTelemetry(config.userId, { configOverride: config }),
      getWeatherAndSolarForecast({
        userId: config.userId,
        configOverride: config,
        allowStaleCache: true,
      }).catch(() => null),
      prisma.dailySummary
        .findUnique({
          where: { userId_date: { userId: config.userId, date: todayIst } },
          select: { generationKwh: true },
        })
        .catch(() => null),
    ]);

    const solarKw = Number(((live.metrics.generationPowerW || 0) / 1000).toFixed(2));
    const todayKwh = Number(
      Math.max(
        live.metrics.todayKwh || 0,
        todaySummary?.generationKwh || 0
      ).toFixed(2)
    );
    const targetKwh = Number((weather?.todayPredictedKwh || 0).toFixed(2));

    const acVoltage = Number(
      (
        (live.metrics.gridVoltageV > 0
          ? live.metrics.gridVoltageV
          : live.metrics.acVoltageV) || 0
      ).toFixed(1)
    );
    const acCurrent = Number(
      (
        (live.metrics.acCurrentA > 0
          ? live.metrics.acCurrentA
          : live.metrics.gridCurrentA) || 0
      ).toFixed(2)
    );
    const dcVoltage = Number((live.metrics.dcVoltageV || 0).toFixed(1));
    const dcCurrent = Number((live.metrics.dcCurrentA || 0).toFixed(2));
    const voltageLimit = Number(
      (
        (Number.isFinite(config.voltageThreshold) && config.voltageThreshold > 0
          ? config.voltageThreshold
          : 253.0)
      ).toFixed(1)
    );

    const isLive = Boolean(live.ok && !live.stale && live.deyeConnected);

    let gridStatus = "Grid Standby";
    if (!live.deyeConnected && !live.ok) {
      gridStatus = "Offline";
    } else if (acVoltage >= voltageLimit && acVoltage > 0) {
      gridStatus = "Over-Voltage Alert";
    } else if (
      live.powerFlow.exportPowerW > 15 ||
      (!config.externalCtInstalled && live.metrics.generationPowerW > 15)
    ) {
      gridStatus = "Exporting to KSEB";
    } else if (config.externalCtInstalled && live.powerFlow.importPowerW > 15) {
      gridStatus = "Importing from KSEB";
    } else if (live.metrics.isGenerating) {
      gridStatus = "Generating";
    } else if (live.stale && !live.metrics.isGenerating && acVoltage <= 0) {
      gridStatus = "Offline";
    }

    const sunriseMin = weather?.todaySunWindow?.sunriseMinute ?? 360;
    const sunsetMin = weather?.todaySunWindow?.sunsetMinute ?? 1110;
    const solarCurveProgress = computeSolarCurveProgress(sunriseMin, sunsetMin);

    const parsedTs = live.fetchedAtIso ? new Date(live.fetchedAtIso) : new Date();
    const updatedAt = formatIstIso(parsedTs);

    const responseBody: WidgetSummaryResponse = {
      plantName: formatWidgetPlantName(config),
      solarKw,
      todayKwh,
      targetKwh,
      acVoltage,
      acCurrent,
      dcVoltage,
      dcCurrent,
      voltageLimit,
      gridStatus,
      solarCurveProgress,
      isLive,
      updatedAt,
    };

    return NextResponse.json(responseBody, {
      status: 200,
      headers: WIDGET_HEADERS,
    });
  } catch (error) {
    console.error("Widget summary API fallback error:", error);
    return NextResponse.json(buildSafeDefaultSummary(), {
      status: 200,
      headers: WIDGET_HEADERS,
    });
  }
}
