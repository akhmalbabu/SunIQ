import { NextRequest, NextResponse, after, connection } from "next/server";
import { isPlantConfigured, requireAuthWithConfig } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { clearLiveDeyeCache, syncDeyeData } from "@/lib/deye-service";
import {
  sanitizePanelLayoutPrefs,
  serializePanelLayoutPrefs,
} from "@/lib/solar-3d-config";
import { getWeatherAndSolarForecast } from "@/lib/weather-service";
import { formatIstDateTime12h, getBillingCycleWindow } from "@/lib/time";
import {
  formatPlantIso,
  getTimezoneShortLabel,
  isValidTimeZone,
  resolvePlantTimezone,
  resolveTimezoneFromCoordinates,
} from "@/lib/timezone";

function maskGeminiKey(key?: string | null): string {
  const trimmed = key?.trim() ?? "";
  if (!trimmed) return "";
  if (trimmed.length <= 10) return `${trimmed.slice(0, 3)}...`;
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

export async function GET(request: NextRequest) {
  await connection();
  const auth = await requireAuthWithConfig(request);
  if (!auth.ok) return auth.response;

  try {
    const config = auth.config;
    const syncedDaysCount = await prisma.dailySummary.count({
      where: { userId: auth.user.id },
    });

    const effectiveKey = config.geminiApiKey?.trim() || "";
    const effectiveBaseUrl =
      config.deyeBaseUrl?.trim() ||
      "https://india-developer.deyecloud.com/v1.0";
    const effectiveAppId = config.deyeAppId?.trim() || "";
    const effectiveAppSecret = config.deyeAppSecret?.trim() || "";
    const plantTimezone = resolvePlantTimezone(config.plantTimezone);

    return NextResponse.json(
      {
        user: auth.user,
        isConfigured: isPlantConfigured(config),
        deyeBaseUrl: effectiveBaseUrl,
        deyeAppId: effectiveAppId,
        hasDeyeAppSecret: Boolean(effectiveAppSecret),
        maskedDeyeAppSecret: maskGeminiKey(effectiveAppSecret),
        deyeAccount: config.deyeAccount ?? "",
        deyeConnected: Boolean(config.deyeAccessToken && config.stationId),
        deyeLastError: config.deyeLastError ?? null,
        stationId: config.stationId ?? "",
        inverterSn: config.inverterSn ?? "",
        loggerSn: config.loggerSn ?? "",
        plantStartDate: config.plantStartDate ?? null,
        lifetimeTotalKwh: config.lifetimeTotalKwh,
        syncedDaysCount,
        plantName: config.plantName,
        capacityKw: config.capacityKw,
        latitude: config.latitude,
        longitude: config.longitude,
        plantTimezone,
        tzAbbr: getTimezoneShortLabel(plantTimezone),
        localTime: formatPlantIso(new Date(), plantTimezone),
        panelTilt: config.panelTilt,
        panelAzimuth: config.panelAzimuth,
        panelLayoutConfig: sanitizePanelLayoutPrefs(config.panelLayoutConfig),
        lastPanelCleanDate: config.lastPanelCleanDate ?? null,
        efficiencyCalFactor: config.efficiencyCalFactor,
        hasGeminiKey: Boolean(effectiveKey),
        maskedGeminiKey: maskGeminiKey(effectiveKey),
        voltageNominal: config.voltageNominal,
        voltageWarning: config.voltageWarning,
        voltageThreshold: config.voltageThreshold,
        externalCtInstalled: Boolean(config.externalCtInstalled),
        invertCtDirection: Boolean(config.invertCtDirection),
        billingResetDay: config.billingResetDay,
        importTariffInr: config.importTariffInr,
        exportTariffInr: config.exportTariffInr,
        fixedMonthlyChargeInr: config.fixedMonthlyChargeInr,
        carriedForwardUnits: config.carriedForwardUnits,
        installationCostInr: config.installationCostInr,
        lastSyncedLabel: config.lastSyncedAt
          ? formatIstDateTime12h(config.lastSyncedAt, plantTimezone)
          : "Never",
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Settings GET error:", error);
    return NextResponse.json({ error: "Failed to load settings." }, { status: 500 });
  }
}

async function handleSaveSettings(request: NextRequest) {
  const auth = await requireAuthWithConfig(request);
  if (!auth.ok) return auth.response;

  try {
    const body = (await request.json()) as Record<string, unknown>;

    const data: Record<string, unknown> = {};
    if (typeof body.plantName === "string" && body.plantName.trim()) {
      data.plantName = body.plantName.trim();
    }
    const num = (v: unknown) => {
      if (v === undefined || v === null || v === "") return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };

    const capacityKw = num(body.capacityKw);
    if (capacityKw !== null) data.capacityKw = Math.max(0.5, Math.min(100, capacityKw));

    const latitude = num(body.latitude);
    if (latitude !== null) data.latitude = latitude;

    const longitude = num(body.longitude);
    if (longitude !== null) data.longitude = longitude;

    const coordsChanged =
      (latitude !== null && Math.abs(latitude - auth.config.latitude) > 0.0001) ||
      (longitude !== null && Math.abs(longitude - auth.config.longitude) > 0.0001);

    const requestedTz =
      typeof body.plantTimezone === "string" && isValidTimeZone(body.plantTimezone)
        ? body.plantTimezone.trim()
        : null;

    if (coordsChanged) {
      const nextLat = latitude !== null ? latitude : auth.config.latitude;
      const nextLon = longitude !== null ? longitude : auth.config.longitude;
      const resolvedFromApi = await resolveTimezoneFromCoordinates(nextLat, nextLon);
      if (resolvedFromApi) {
        data.plantTimezone = resolvedFromApi;
      } else if (requestedTz) {
        data.plantTimezone = requestedTz;
      }
    } else if (requestedTz) {
      data.plantTimezone = requestedTz;
    } else if (!auth.config.plantTimezone) {
      const resolvedFromApi = await resolveTimezoneFromCoordinates(
        auth.config.latitude,
        auth.config.longitude
      );
      if (resolvedFromApi) {
        data.plantTimezone = resolvedFromApi;
      }
    }

    const panelTilt = num(body.panelTilt);
    if (panelTilt !== null) data.panelTilt = Math.max(0, Math.min(60, panelTilt));

    const panelAzimuth = num(body.panelAzimuth);
    if (panelAzimuth !== null) {
      data.panelAzimuth = Math.max(-180, Math.min(180, panelAzimuth));
    }

    const voltageNominal = num(body.voltageNominal);
    if (voltageNominal !== null) {
      data.voltageNominal = Math.max(100, Math.min(280, voltageNominal));
    }

    const voltageWarning = num(body.voltageWarning);
    if (voltageWarning !== null) {
      data.voltageWarning = Math.max(100, Math.min(280, voltageWarning));
    }

    const voltageThreshold = num(body.voltageThreshold);
    if (voltageThreshold !== null) {
      data.voltageThreshold = Math.max(110, Math.min(300, voltageThreshold));
    }

    const billingResetDay = num(body.billingResetDay);
    if (billingResetDay !== null) {
      data.billingResetDay = Math.max(1, Math.min(28, Math.round(billingResetDay)));
    }

    const importTariffInr = num(body.importTariffInr);
    if (importTariffInr !== null) data.importTariffInr = Math.max(0, importTariffInr);

    const exportTariffInr = num(body.exportTariffInr);
    if (exportTariffInr !== null) data.exportTariffInr = Math.max(0, exportTariffInr);

    const fixedMonthlyChargeInr = num(body.fixedMonthlyChargeInr);
    if (fixedMonthlyChargeInr !== null) {
      data.fixedMonthlyChargeInr = Math.max(0, fixedMonthlyChargeInr);
    }

    const carriedForwardUnits = num(body.carriedForwardUnits);
    if (carriedForwardUnits !== null) {
      data.carriedForwardUnits = Math.max(0, carriedForwardUnits);
    }

    const installationCostInr = num(body.installationCostInr);
    if (installationCostInr !== null) {
      data.installationCostInr = Math.max(0, installationCostInr);
    }

    // Explicitly extract & trim geminiApiKey; only overwrite if non-empty string is submitted
    if (body.clearGeminiApiKey === true) {
      data.geminiApiKey = null;
    } else if (typeof body.geminiApiKey === "string") {
      const trimmedKey = body.geminiApiKey.trim();
      if (trimmedKey.length > 0 && !trimmedKey.includes("••••")) {
        data.geminiApiKey = trimmedKey;
      }
    }

    if (typeof body.deyeBaseUrl === "string" && body.deyeBaseUrl.trim()) {
      data.deyeBaseUrl = body.deyeBaseUrl.trim();
    }
    if (typeof body.deyeAppId === "string" && body.deyeAppId.trim()) {
      data.deyeAppId = body.deyeAppId.trim();
    }
    if (typeof body.deyeAppSecret === "string") {
      const trimmedSecret = body.deyeAppSecret.trim();
      if (trimmedSecret.length > 0 && !trimmedSecret.includes("...")) {
        data.deyeAppSecret = trimmedSecret;
      }
    }
    if (typeof body.externalCtInstalled === "boolean") {
      data.externalCtInstalled = body.externalCtInstalled;
    }
    if (typeof body.invertCtDirection === "boolean") {
      data.invertCtDirection = body.invertCtDirection;
    }
    if (body.panelLayoutConfig !== undefined && body.panelLayoutConfig !== null) {
      data.panelLayoutConfig = serializePanelLayoutPrefs(body.panelLayoutConfig);
    }
    if (body.lastPanelCleanDate === null) {
      data.lastPanelCleanDate = null;
    } else if (
      typeof body.lastPanelCleanDate === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(body.lastPanelCleanDate.trim())
    ) {
      data.lastPanelCleanDate = body.lastPanelCleanDate.trim();
    }

    const ctChanged =
      (data.externalCtInstalled !== undefined &&
        data.externalCtInstalled !== auth.config.externalCtInstalled) ||
      (data.invertCtDirection !== undefined &&
        data.invertCtDirection !== auth.config.invertCtDirection);

    const tzChanged =
      data.plantTimezone !== undefined &&
      data.plantTimezone !== auth.config.plantTimezone;

    const updated = await prisma.plantConfig.update({
      where: { userId: auth.user.id },
      data,
    });

    const updatedTz = resolvePlantTimezone(updated.plantTimezone);

    const voltageChanged =
      (data.voltageNominal !== undefined &&
        data.voltageNominal !== auth.config.voltageNominal) ||
      (data.voltageWarning !== undefined &&
        data.voltageWarning !== auth.config.voltageWarning) ||
      (data.voltageThreshold !== undefined &&
        data.voltageThreshold !== auth.config.voltageThreshold);

    if (ctChanged || tzChanged || coordsChanged || voltageChanged) {
      clearLiveDeyeCache(auth.user.id);
    }

    if (ctChanged && updated.deyeAccessToken && updated.stationId) {
      const uid = auth.user.id;
      after(() => syncDeyeData(uid, { backfill: false }).catch(() => undefined));
    }

    const weatherChanged =
      data.latitude !== undefined ||
      data.longitude !== undefined ||
      tzChanged ||
      data.panelTilt !== undefined ||
      data.panelAzimuth !== undefined ||
      data.capacityKw !== undefined;

    await Promise.all([
      carriedForwardUnits !== null
        ? prisma.billingCalibration.updateMany({
            where: {
              userId: auth.user.id,
              cycleStart: getBillingCycleWindow(
                updated.billingResetDay,
                new Date(),
                updatedTz
              ).cycleStart,
            },
            data: { carriedForwardKwh: updated.carriedForwardUnits },
          })
        : Promise.resolve(),
      weatherChanged
        ? getWeatherAndSolarForecast({
            userId: auth.user.id,
            forceRefresh: true,
            configOverride: updated,
          })
        : Promise.resolve(),
    ]);

    const effectiveKey = updated.geminiApiKey?.trim() || "";

    return NextResponse.json(
      {
        success: true,
        plantTimezone: updatedTz,
        tzAbbr: getTimezoneShortLabel(updatedTz),
        localTime: formatPlantIso(new Date(), updatedTz),
        hasGeminiKey: Boolean(effectiveKey),
        maskedGeminiKey: maskGeminiKey(effectiveKey),
        voltageNominal: updated.voltageNominal,
        voltageWarning: updated.voltageWarning,
        voltageThreshold: updated.voltageThreshold,
        panelLayoutConfig: sanitizePanelLayoutPrefs(updated.panelLayoutConfig),
        lastPanelCleanDate: updated.lastPanelCleanDate ?? null,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Settings save error:", error);
    return NextResponse.json(
      { error: "Failed to save settings." },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  return handleSaveSettings(request);
}

export async function POST(request: NextRequest) {
  return handleSaveSettings(request);
}

export async function PUT(request: NextRequest) {
  return handleSaveSettings(request);
}
