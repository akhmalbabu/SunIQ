import { NextRequest, NextResponse, connection } from "next/server";
import type { PlantConfig } from "@prisma/client";
import { getAuthenticatedUserWithConfig } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { fetchLiveDeyeTelemetry } from "@/lib/deye-service";
import { getWeatherAndSolarForecast } from "@/lib/weather-service";
import {
  DEFAULT_SUNRISE_MINUTE,
  DEFAULT_SUNSET_MINUTE,
  DEFAULT_VOLTAGE_LIMIT_V,
  computeSolarDayProgress,
  computeUnifiedSolarMetrics,
  formatWidgetPlantName,
  roundTo,
} from "@/lib/solarCalculations";
import {
  evaluateMidnightStandbyReset,
  formatPlantIso,
  getPlantDateString,
  resolvePlantTimezone,
} from "@/lib/timezone";

export interface WidgetSummaryResponse {
  solarKw: number;
  todayKwh: number;
  targetKwh: number;
  acVoltage: number;
  acCurrent: number;
  pvVoltage: number;
  pvCurrent: number;
  voltageLimit: number;
  isVoltageAlert: boolean;
  status: string;
  plantName: string;
  timezone: string;
  localDate: string;
  localTime: string;
  solarProgress: number;
  isStale: boolean;
  updatedAt: string;
}

interface CachedWidgetEntry {
  summary: WidgetSummaryResponse;
  sunriseMinute: number;
  sunsetMinute: number;
  lastReadingAtMs: number;
  cachedAtMs: number;
}

const globalForWidgetCache = globalThis as unknown as {
  __sunIqWidgetSummaryCache?: Map<string, CachedWidgetEntry>;
};

function getWidgetCache(): Map<string, CachedWidgetEntry> {
  if (!globalForWidgetCache.__sunIqWidgetSummaryCache) {
    globalForWidgetCache.__sunIqWidgetSummaryCache = new Map();
  }
  return globalForWidgetCache.__sunIqWidgetSummaryCache;
}

const WIDGET_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Cache-Control": "no-store, no-cache, max-age=0, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

/**
 * Guarantees every numeric field in the JSON response is a finite rounded number
 * (never NaN, Infinity, null, undefined, or strings with units).
 */
function sanitizeWidgetSummary(raw: WidgetSummaryResponse): WidgetSummaryResponse {
  const acVoltage = roundTo(Math.max(0, raw.acVoltage), 1);
  const rawLimit = roundTo(raw.voltageLimit, 1, DEFAULT_VOLTAGE_LIMIT_V);
  const voltageLimit = rawLimit > 0 ? rawLimit : DEFAULT_VOLTAGE_LIMIT_V;
  const solarProgress = roundTo(Math.min(1, Math.max(0, raw.solarProgress)), 2);

  return {
    solarKw: roundTo(Math.max(0, raw.solarKw), 2),
    todayKwh: roundTo(Math.max(0, raw.todayKwh), 2),
    targetKwh: roundTo(Math.max(0, raw.targetKwh), 2),
    acVoltage,
    acCurrent: roundTo(Math.max(0, raw.acCurrent), 2),
    pvVoltage: roundTo(Math.max(0, raw.pvVoltage), 1),
    pvCurrent: roundTo(Math.max(0, raw.pvCurrent), 2),
    voltageLimit,
    isVoltageAlert: Boolean(acVoltage > 0 && acVoltage >= voltageLimit),
    status:
      typeof raw.status === "string" && raw.status.trim()
        ? raw.status.trim()
        : "Offline",
    plantName:
      typeof raw.plantName === "string" && raw.plantName.trim()
        ? raw.plantName.trim()
        : formatWidgetPlantName(null, null),
    timezone: resolvePlantTimezone(raw.timezone),
    localDate:
      typeof raw.localDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.localDate)
        ? raw.localDate
        : getPlantDateString(new Date(), raw.timezone),
    localTime:
      typeof raw.localTime === "string" && raw.localTime.trim()
        ? raw.localTime
        : formatPlantIso(new Date(), raw.timezone),
    solarProgress,
    isStale: Boolean(raw.isStale),
    updatedAt:
      typeof raw.updatedAt === "string" && raw.updatedAt.trim()
        ? raw.updatedAt
        : formatPlantIso(new Date(), raw.timezone),
  };
}

function reprojectStaleSnapshot(
  entry: CachedWidgetEntry,
  plantTimezoneOverride?: string | null,
  now: Date = new Date()
): WidgetSummaryResponse {
  const tz = resolvePlantTimezone(plantTimezoneOverride ?? entry.summary.timezone);
  const lastReadingDate = new Date(entry.lastReadingAtMs);
  const standby = evaluateMidnightStandbyReset({
    lastReadingTimestamp: Number.isNaN(lastReadingDate.getTime())
      ? null
      : lastReadingDate,
    plantTimezone: tz,
    now,
    powerW: entry.summary.solarKw * 1000,
    dcInputW: entry.summary.pvVoltage * entry.summary.pvCurrent,
    todayKwh: entry.summary.todayKwh,
    hasActiveTodayGeneration:
      !Number.isNaN(lastReadingDate.getTime()) &&
      getPlantDateString(lastReadingDate, tz) === getPlantDateString(now, tz) &&
      entry.summary.solarKw > 0.025,
  });

  return sanitizeWidgetSummary({
    ...entry.summary,
    solarKw: standby.isNightStandbyNewDay ? 0 : entry.summary.solarKw,
    todayKwh: standby.isNightStandbyNewDay ? 0 : entry.summary.todayKwh,
    timezone: tz,
    localDate: getPlantDateString(now, tz),
    localTime: formatPlantIso(now, tz),
    solarProgress: computeSolarDayProgress({
      plantTimezone: tz,
      sunriseMinute: entry.sunriseMinute,
      sunsetMinute: entry.sunsetMinute,
      now,
    }),
    isStale: true,
    updatedAt: entry.summary.updatedAt, // preserve original valid timestamp
  });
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

function buildSafeDefaultSummary(plantTimezone?: string | null): WidgetSummaryResponse {
  const tz = resolvePlantTimezone(plantTimezone);
  const now = new Date();
  const localTime = formatPlantIso(now, tz);
  return sanitizeWidgetSummary({
    solarKw: 0,
    todayKwh: 0,
    targetKwh: 0,
    acVoltage: 0,
    acCurrent: 0,
    pvVoltage: 0,
    pvCurrent: 0,
    voltageLimit: DEFAULT_VOLTAGE_LIMIT_V,
    isVoltageAlert: false,
    status: "Offline",
    plantName: formatWidgetPlantName(null, null),
    timezone: tz,
    localDate: getPlantDateString(now, tz),
    localTime,
    solarProgress: computeSolarDayProgress({
      plantTimezone: tz,
      sunriseMinute: DEFAULT_SUNRISE_MINUTE,
      sunsetMinute: DEFAULT_SUNSET_MINUTE,
      now,
    }),
    isStale: true,
    updatedAt: localTime,
  });
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: WIDGET_HEADERS,
  });
}

export async function GET(request: NextRequest) {
  // Next.js 16 with cacheComponents: true uses connection() for per-request uncached execution.
  await connection();

  const cache = getWidgetCache();
  let cacheKey = "default";
  let resolvedConfigTz: string | null = null;

  try {
    const config = await resolveWidgetPlantConfig(request);
    if (!config) {
      const cachedDefault = cache.get("default");
      const body = cachedDefault
        ? reprojectStaleSnapshot(cachedDefault)
        : buildSafeDefaultSummary();
      return NextResponse.json(body, {
        status: 200,
        headers: WIDGET_HEADERS,
      });
    }

    cacheKey = config.userId;
    resolvedConfigTz = config.plantTimezone ?? null;

    const now = new Date();
    const initialTz = resolvePlantTimezone(config.plantTimezone);

    // Fetch live telemetry and weather in parallel so both plantTimezone and targets stay synced
    const [live, weather] = await Promise.all([
      fetchLiveDeyeTelemetry(config.userId, { configOverride: config }),
      getWeatherAndSolarForecast({
        userId: config.userId,
        configOverride: config,
        allowStaleCache: true,
      }).catch(() => null),
    ]);

    const plantTimezone = resolvePlantTimezone(
      weather?.timezone || config.plantTimezone,
      initialTz
    );
    const localDate = getPlantDateString(now, plantTimezone);
    const sunriseMinute =
      weather?.todaySunWindow?.sunriseMinute ?? DEFAULT_SUNRISE_MINUTE;
    const sunsetMinute =
      weather?.todaySunWindow?.sunsetMinute ?? DEFAULT_SUNSET_MINUTE;

    const todaySummary = await prisma.dailySummary
      .findUnique({
        where: { userId_date: { userId: config.userId, date: localDate } },
        select: { generationKwh: true, peakPowerW: true },
      })
      .catch(() => null);

    // IMPORTANT: use the actual inverter reading timestamp (not server `now` / fetchedAtIso)
    // so midnight rollover accurately detects stale yesterday registers in night standby.
    const readingTsIso = live.lastReadingAtIso || live.fetchedAtIso;
    const readingTs = readingTsIso ? new Date(readingTsIso) : now;
    const safeReadingTs = Number.isNaN(readingTs.getTime()) ? now : readingTs;

    const isFreshLive = Boolean(live.ok && !live.stale && live.deyeConnected);
    const hasActiveTodayGeneration = Boolean(
      (todaySummary && todaySummary.peakPowerW > 25) ||
        (live.metrics.generationPowerW || 0) > 25 ||
        (live.metrics.dcInputW || 0) > 25
    );

    const unified = computeUnifiedSolarMetrics({
      plantTimezone,
      now,
      lastReadingTimestamp: safeReadingTs,
      powerW: live.metrics.generationPowerW,
      dcInputW: live.metrics.dcInputW,
      todayKwh: Math.max(
        live.metrics.todayKwh || 0,
        todaySummary?.generationKwh || 0
      ),
      targetKwh: weather?.todayPredictedKwh ?? 0,
      gridVoltageV: live.metrics.gridVoltageV,
      acVoltageV: live.metrics.acVoltageV,
      acCurrentA: live.metrics.acCurrentA,
      gridCurrentA: live.metrics.gridCurrentA,
      pvVoltageV: live.metrics.dcVoltageV,
      pvCurrentA: live.metrics.dcCurrentA,
      exportPowerW: live.powerFlow.exportPowerW,
      importPowerW: live.powerFlow.importPowerW,
      externalCtInstalled: config.externalCtInstalled,
      voltageThreshold: config.voltageThreshold,
      sunriseMinute,
      sunsetMinute,
      hasActiveTodayGeneration,
      deyeConnected: live.deyeConnected,
      isOk: live.ok,
      isStale: !isFreshLive,
      hasData: true,
    });

    const freshSummary = sanitizeWidgetSummary({
      solarKw: unified.solarKw,
      todayKwh: unified.todayKwh,
      targetKwh: unified.targetKwh,
      acVoltage: unified.acVoltage,
      acCurrent: unified.acCurrent,
      pvVoltage: unified.pvVoltage,
      pvCurrent: unified.pvCurrent,
      voltageLimit: unified.voltageLimit,
      isVoltageAlert: unified.isVoltageAlert,
      status: unified.status,
      plantName: formatWidgetPlantName(config.plantName, config.capacityKw),
      timezone: unified.timezone,
      localDate: unified.localDate,
      localTime: unified.localTime,
      solarProgress: unified.solarProgress,
      isStale: !isFreshLive,
      updatedAt: formatPlantIso(safeReadingTs, unified.timezone),
    });

    // Glitch-free caching:
    // - On fresh live reading, persist as the last valid snapshot.
    // - On temporary Deye hiccup/timeout, preserve the last valid snapshot with isStale: true
    //   and its original updatedAt timestamp instead of flashing 0 values.
    if (isFreshLive) {
      const entry: CachedWidgetEntry = {
        summary: freshSummary,
        sunriseMinute,
        sunsetMinute,
        lastReadingAtMs: safeReadingTs.getTime(),
        cachedAtMs: now.getTime(),
      };
      cache.set(cacheKey, entry);
      cache.set("default", entry);
      return NextResponse.json(freshSummary, {
        status: 200,
        headers: WIDGET_HEADERS,
      });
    }

    const lastValid = cache.get(cacheKey);
    const hasMeaningfulFreshFallback =
      freshSummary.acVoltage > 0 ||
      freshSummary.solarKw > 0 ||
      freshSummary.todayKwh > 0;

    if (lastValid && !hasMeaningfulFreshFallback) {
      return NextResponse.json(
        reprojectStaleSnapshot(lastValid, plantTimezone, now),
        {
          status: 200,
          headers: WIDGET_HEADERS,
        }
      );
    }

    // If DB fallback has real data and no cache existed yet (cold boot), seed cache cleanly as stale
    if (!lastValid && hasMeaningfulFreshFallback) {
      cache.set(cacheKey, {
        summary: freshSummary,
        sunriseMinute,
        sunsetMinute,
        lastReadingAtMs: safeReadingTs.getTime(),
        cachedAtMs: now.getTime(),
      });
    }

    return NextResponse.json(freshSummary, {
      status: 200,
      headers: WIDGET_HEADERS,
    });
  } catch (error) {
    console.error("Widget summary API fallback error:", error);
    const cached = cache.get(cacheKey) ?? cache.get("default");
    const fallbackBody = cached
      ? reprojectStaleSnapshot(cached, resolvedConfigTz)
      : buildSafeDefaultSummary(resolvedConfigTz);
    return NextResponse.json(fallbackBody, {
      status: 200,
      headers: WIDGET_HEADERS,
    });
  }
}
