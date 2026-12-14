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
          ? formatIstDateTime12h(config.lastSyncedAt)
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

    const panelTilt = num(body.panelTilt);
    if (panelTilt !== null) data.panelTilt = Math.max(0, Math.min(60, panelTilt));

    const panelAzimuth = num(body.panelAzimuth);
    if (panelAzimuth !== null) {
      data.panelAzimuth = Math.max(-180, Math.min(180, panelAzimuth));
    }

    const voltageWarning = num(body.voltageWarning);
    if (voltageWarning !== null) {
      data.voltageWarning = Math.max(230, Math.min(270, voltageWarning));
    }

    const voltageThreshold = num(body.voltageThreshold);
    if (voltageThreshold !== null) {
      data.voltageThreshold = Math.max(240, Math.min(280, voltageThreshold));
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

    const updated = await prisma.plantConfig.update({
      where: { userId: auth.user.id },
      data,
    });

    if (ctChanged) {
      clearLiveDeyeCache(auth.user.id);
      if (updated.deyeAccessToken && updated.stationId) {
        const uid = auth.user.id;
        after(() => syncDeyeData(uid, { backfill: false }).catch(() => undefined));
      }
    }

    const weatherChanged =
      data.latitude !== undefined ||
      data.longitude !== undefined ||
      data.panelTilt !== undefined ||
      data.panelAzimuth !== undefined ||
      data.capacityKw !== undefined;

    await Promise.all([
      carriedForwardUnits !== null
        ? prisma.billingCalibration.updateMany({
            where: {
              userId: auth.user.id,
              cycleStart: getBillingCycleWindow(updated.billingResetDay).cycleStart,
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
        hasGeminiKey: Boolean(effectiveKey),
        maskedGeminiKey: maskGeminiKey(effectiveKey),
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
