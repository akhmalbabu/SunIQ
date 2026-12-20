import crypto from "crypto";
import type { PlantConfig } from "@prisma/client";
import { prisma } from "./prisma";
import {
  computeDcToAcEfficiencyPct,
  resolveGridAndLoadBalance,
  resolveHistoryEnergySummary,
  resolveStoredHomeLoadW,
} from "./power-balance";
import {
  classifyVoltage,
  translateDeyeError,
  translateVoltageSpike,
  VoltageClassification,
} from "./error-translator";
import {
  formatHourMinute12h,
  formatIstDateTime12h,
  formatIstTime12h,
  getIstParts,
  isDaytimeWindowIst,
  makeIstDate,
  shiftIstDate,
} from "./time";
import {
  evaluateMidnightStandbyReset,
  formatPlantIso,
  isValidTimeZone,
  resolvePlantTimezone,
  resolveTimezoneFromCoordinates,
} from "./timezone";
import {
  ACTIVE_GENERATION_THRESHOLD_W,
  computeUnifiedSolarMetrics,
  normalizeCurrentToAmps,
  normalizeEnergyToKwh,
  normalizeFrequencyToHz,
  normalizePowerToWatts,
  normalizeVoltageToVolts,
  roundTo,
} from "./solarCalculations";
import { computeSunriseSunsetForDate, resolvePlantCoordinates } from "./sun-astronomy";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runInBatches<T>(
  items: T[],
  batchSize: number,
  worker: (item: T) => Promise<unknown>
): Promise<void> {
  for (let i = 0; i < items.length; i += batchSize) {
    await Promise.all(items.slice(i, i + batchSize).map((item) => worker(item)));
  }
}

const bgSyncCooldownMap = new Map<string, number>();
const bgSyncInFlightMap = new Map<string, Promise<void>>();
const BG_SYNC_COOLDOWN_MS = 3 * 60 * 1000;

export function syncDeyeDataInBackground(userId: string): Promise<void> {
  const existing = bgSyncInFlightMap.get(userId);
  if (existing) return existing;

  const now = Date.now();
  const lastAttempt = bgSyncCooldownMap.get(userId) ?? 0;
  if (now - lastAttempt < BG_SYNC_COOLDOWN_MS) {
    return Promise.resolve();
  }
  bgSyncCooldownMap.set(userId, now);

  const job = syncDeyeData(userId, { backfill: false })
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => {
      bgSyncInFlightMap.delete(userId);
    });
  bgSyncInFlightMap.set(userId, job);
  return job;
}

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return (
      process.env.DEYE_BASE_URL?.trim().replace(/\/+$/, "") ||
      "https://india-developer.deyecloud.com/v1.0"
    );
  }
  if (trimmed.endsWith("/v1.0")) return trimmed;
  return `${trimmed}/v1.0`;
}

function resolveDeyeCredentials(config: {
  deyeBaseUrl?: string | null;
  deyeAppId?: string | null;
  deyeAppSecret?: string | null;
}) {
  return {
    baseUrl: normalizeBaseUrl(
      config.deyeBaseUrl?.trim() || "https://india-developer.deyecloud.com/v1.0"
    ),
    appId: (config.deyeAppId?.trim() || "").trim(),
    appSecret: (config.deyeAppSecret?.trim() || "").trim(),
  };
}

export function cleanAccessToken(rawToken?: string | null): string {
  if (!rawToken) return "";
  return rawToken.replace(/^(Bearer\s+)+/i, "").trim();
}

export function sha256LowerHex(input: string): string {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex").toLowerCase();
}

function parseAccountIdentifier(account: string):
  | { kind: "email"; email: string }
  | { kind: "mobile"; mobile: string; countryCode: "91" } {
  const trimmed = account.trim();
  if (trimmed.includes("@")) {
    return { kind: "email", email: trimmed };
  }
  let digits = trimmed.replace(/[^\d]/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  return { kind: "mobile", mobile: digits, countryCode: "91" };
}

function isDeyeSuccess(json: Record<string, unknown>): boolean {
  if (json.success === true) return true;
  if (json.code === 0 || json.code === "0" || json.code === 200 || json.code === "200") {
    return true;
  }
  return false;
}

async function postDeyeJson(
  url: string,
  body: Record<string, unknown>,
  accessToken?: string
): Promise<{ ok: boolean; status: number; json: Record<string, unknown>; rawText: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const cleaned = cleanAccessToken(accessToken);
    if (cleaned) {
      headers.Authorization = `Bearer ${cleaned}`;
    }

    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store",
    });

    const rawText = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      json = { msg: rawText };
    }

    return { ok: res.ok, status: res.status, json, rawText };
  } finally {
    clearTimeout(timer);
  }
}

export interface DeyeLoginParams {
  baseUrl?: string;
  appId?: string;
  appSecret?: string;
  account: string;
  password: string; // raw plaintext password from user input
}

export interface DeyeSyncResult {
  success: boolean;
  message: string;
  translatedError?: ReturnType<typeof translateDeyeError>;
  stationId?: string | null;
  inverterSn?: string | null;
  plantStartDate?: string | null;
  lifetimeTotalKwh?: number;
  syncedPoints?: number;
  syncedDays?: number;
  syncedMonths?: number;
  syncedYears?: number;
  syncedAlerts?: number;
}

async function authenticateWithDeye(params: {
  baseUrl: string;
  appId: string;
  appSecret: string;
  account: string;
  passwordHash: string;
}): Promise<{
  ok: boolean;
  token?: string;
  expiresAt?: Date;
  errorCode?: string;
  errorMsg?: string;
}> {
  const base = normalizeBaseUrl(params.baseUrl);
  const url = `${base}/account/token?appId=${encodeURIComponent(params.appId.trim())}`;
  const ident = parseAccountIdentifier(params.account);

  // Swagger 2.0 body: omit companyId, include countryCode: "91" for Indian mobile
  const body: Record<string, unknown> =
    ident.kind === "email"
      ? {
          appSecret: params.appSecret.trim(),
          email: ident.email,
          password: params.passwordHash,
        }
      : {
          appSecret: params.appSecret.trim(),
          mobile: ident.mobile,
          countryCode: ident.countryCode,
          password: params.passwordHash,
        };

  try {
    const resp = await postDeyeJson(url, body);
    const dataObj =
      (resp.json.data as Record<string, unknown> | undefined) ?? resp.json;

    const rawToken =
      (resp.json.accessToken as string | undefined) ??
      (dataObj?.accessToken as string | undefined) ??
      (resp.json.token as string | undefined) ??
      (dataObj?.token as string | undefined);

    if (resp.ok && isDeyeSuccess(resp.json) && rawToken) {
      const cleaned = cleanAccessToken(rawToken);
      const expiresInSec = Number(
        resp.json.expiresIn ?? dataObj?.expiresIn ?? 60 * 60 * 24 * 7
      );
      const expiresAt = new Date(
        Date.now() + Math.max(300, expiresInSec - 120) * 1000
      );
      return { ok: true, token: cleaned, expiresAt };
    }

    return {
      ok: false,
      errorCode: String(resp.json.code ?? resp.status),
      errorMsg: String(resp.json.msg ?? resp.json.message ?? resp.rawText ?? "Auth failed"),
    };
  } catch (err) {
    return {
      ok: false,
      errorCode: "NETWORK_ERROR",
      errorMsg: err instanceof Error ? err.message : "Network error connecting to Deye Cloud",
    };
  }
}

async function ensureValidDeyeToken(
  userId: string,
  configOverride?: PlantConfig
) {
  const config =
    configOverride ??
    (await prisma.plantConfig.findUnique({ where: { userId } })) ??
    (await prisma.plantConfig.create({ data: { userId } }));

  if (
    config.deyeAccessToken &&
    config.deyeTokenExpiresAt &&
    config.deyeTokenExpiresAt.getTime() > Date.now() + 5 * 60 * 1000
  ) {
    return {
      ok: true as const,
      token: cleanAccessToken(config.deyeAccessToken),
      config,
    };
  }

  if (!config.deyeAccount || !config.deyePasswordHash) {
    return {
      ok: false as const,
      config,
      error: translateDeyeError("401", "No saved Deye Cloud credentials", "sync"),
    };
  }

  const resolved = resolveDeyeCredentials(config);
  if (!resolved.appId || !resolved.appSecret) {
    return {
      ok: false as const,
      config,
      error: translateDeyeError("401", "Deye App ID / Secret missing", "sync"),
    };
  }

  const auth = await authenticateWithDeye({
    baseUrl: resolved.baseUrl,
    appId: resolved.appId,
    appSecret: resolved.appSecret,
    account: config.deyeAccount,
    passwordHash: config.deyePasswordHash,
  });

  if (!auth.ok || !auth.token) {
    const translated = translateDeyeError(auth.errorCode, auth.errorMsg, "sync");
    await prisma.plantConfig.update({
      where: { userId },
      data: { deyeLastError: `${translated.title} (${auth.errorCode ?? "ERR"})` },
    });
    return { ok: false as const, config, error: translated };
  }

  const updated = await prisma.plantConfig.update({
    where: { userId },
    data: {
      deyeAccessToken: auth.token,
      deyeTokenExpiresAt: auth.expiresAt,
      deyeLastError: null,
    },
  });

  return { ok: true as const, token: auth.token, config: updated };
}

function parseUnixEpochToIstDate(
  rawEpoch: unknown,
  plantTimezone?: string | null
): string | null {
  const num = Number(rawEpoch);
  if (!num || Number.isNaN(num) || num < 1_262_304_000) return null; // before 2010
  const ms = num > 10_000_000_000 ? num : num * 1000;
  return getIstParts(new Date(ms), plantTimezone).dateStr;
}

function extractStationAndDevices(json: Record<string, unknown>) {
  const stationList =
    (json.stationList as Array<Record<string, unknown>> | undefined) ??
    ((json.data as Record<string, unknown> | undefined)?.stationList as
      | Array<Record<string, unknown>>
      | undefined) ??
    (json.list as Array<Record<string, unknown>> | undefined) ??
    [];

  if (!Array.isArray(stationList) || stationList.length === 0) {
    return null;
  }

  const station = stationList[0];
  const stationId = String(station.id ?? station.stationId ?? "");
  const devices =
    (station.deviceListItems as Array<Record<string, unknown>> | undefined) ??
    (station.deviceList as Array<Record<string, unknown>> | undefined) ??
    [];

  let inverterSn: string | null = null;
  let loggerSn: string | null = null;

  for (const dev of devices) {
    const dtype = String(dev.deviceType ?? "").toUpperCase();
    const sn = String(dev.deviceSn ?? dev.sn ?? "");
    if (!sn) continue;
    if (dtype === "INVERTER" && !inverterSn) {
      inverterSn = sn;
    } else if ((dtype === "COLLECTOR" || dtype === "LOGGER" || dtype === "GATEWAY") && !loggerSn) {
      loggerSn = sn;
    }
    if (!loggerSn && dev.collectorSn) {
      loggerSn = String(dev.collectorSn);
    }
  }

  const rawTzCandidate =
    station.timeZone ?? station.timezone ?? station.timeZoneId ?? station.tz;
  const stationTimezone =
    typeof rawTzCandidate === "string" && isValidTimeZone(rawTzCandidate)
      ? rawTzCandidate.trim()
      : null;

  const startDate = parseUnixEpochToIstDate(
    station.startOperatingTime ?? station.operatingTime ?? station.createTime,
    stationTimezone
  );

  const rawLat = optNum(station.locationLat ?? station.latitude ?? station.lat);
  const rawLng = optNum(station.locationLng ?? station.longitude ?? station.lng);
  const locationLat =
    rawLat !== null && Math.abs(rawLat) > 0.01 && Math.abs(rawLat) <= 90
      ? rawLat
      : null;
  const locationLng =
    rawLng !== null && Math.abs(rawLng) > 0.01 && Math.abs(rawLng) <= 180
      ? rawLng
      : null;

  return {
    stationId: stationId || null,
    inverterSn,
    loggerSn,
    startDate,
    locationLat,
    locationLng,
    stationTimezone,
    stationName: station.name ? String(station.name) : null,
    installedCapacityKw:
      station.installedCapacity !== undefined ? Number(station.installedCapacity) : null,
  };
}

function buildKeyLookup(dataList: Array<Record<string, unknown>>) {
  const map = new Map<string, { val: number; unit: string; raw: unknown }>();
  for (const item of dataList) {
    const key = String(item.key ?? item.name ?? "").trim();
    if (!key) continue;
    const rawVal = item.value ?? item.val;
    const numVal = Number(rawVal);
    const unit = String(item.unit ?? "").trim();
    if (!Number.isNaN(numVal)) {
      map.set(key.toLowerCase(), { val: numVal, unit, raw: rawVal });
    }
  }
  return map;
}

type MetricKind = "raw" | "powerW" | "energyKwh" | "voltageV" | "currentA" | "freqHz";

function pickMetric(
  map: Map<string, { val: number; unit: string; raw: unknown }>,
  candidates: string[],
  kindOrConvertKwToW: boolean | MetricKind = false
): number | null {
  const kind: MetricKind =
    typeof kindOrConvertKwToW === "string"
      ? kindOrConvertKwToW
      : kindOrConvertKwToW
      ? "powerW"
      : "raw";

  for (const cand of candidates) {
    const found = map.get(cand.toLowerCase());
    if (found !== undefined) {
      switch (kind) {
        case "powerW":
          return normalizePowerToWatts(found.val, found.unit);
        case "energyKwh":
          return normalizeEnergyToKwh(found.val, found.unit);
        case "voltageV":
          return normalizeVoltageToVolts(found.val, found.unit);
        case "currentA":
          return normalizeCurrentToAmps(found.val, found.unit);
        case "freqHz":
          return normalizeFrequencyToHz(found.val, found.unit);
        default:
          return found.val;
      }
    }
  }
  return null;
}

function optNum(val: unknown): number | null {
  if (val === undefined || val === null || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function extractDailyEnergyCounters(params: {
  devDataArr: Array<Record<string, unknown>>;
  stData: Record<string, unknown>;
  dayEnergyKwh: number;
  liveExportPowerW: number;
  liveImportPowerW: number;
  externalCtInstalled: boolean;
  invertCtDirection: boolean;
  existingDay?: {
    exportKwh: number;
    importKwh: number;
    consumptionKwh: number;
  } | null;
}): {
  exportKwh: number;
  importKwh: number;
  consumptionKwh: number;
  hasRealCounters: boolean;
} {
  if (!params.externalCtInstalled) {
    // Pure real-data mode without an external CT clamp:
    // Export / Import / Consumption kWh come exclusively from KSEB meter calibration.
    return {
      exportKwh: 0,
      importKwh: 0,
      consumptionKwh: 0,
      hasRealCounters: false,
    };
  }

  const devMap = buildKeyLookup(params.devDataArr);
  const rawGridFeedIn =
    pickMetric(
      devMap,
      [
        "DailyGridFeedIn",
        "DailyGridExport",
        "DayGridFeedIn",
        "DailyEnergySold",
        "DailyFeedInEnergy",
        "DayExportEnergy",
        "DailySellEnergy",
        "GridFeedIn",
      ],
      "energyKwh"
    ) ??
    optNum(
      params.stData.dayGridEnergy ??
        params.stData.dailyGridEnergy ??
        params.stData.exportEnergy
    );

  const rawPurchased =
    pickMetric(
      devMap,
      [
        "DailyEnergyPurchased",
        "DailyEnergyBought",
        "DayEnergyPurchased",
        "DailyGridImport",
        "DailyBuyEnergy",
        "DailyImportEnergy",
      ],
      "energyKwh"
    ) ??
    optNum(
      params.stData.dayPurchaseEnergy ??
        params.stData.dailyPurchaseEnergy ??
        params.stData.buyEnergy
    );

  const rawDailyCons =
    pickMetric(
      devMap,
      [
        "DailyConsumption",
        "DayConsumption",
        "DailyUseEnergy",
        "DailyLoadEnergy",
      ],
      "energyKwh"
    ) ??
    optNum(
      params.stData.dayConsumption ??
        params.stData.dailyConsumption ??
        params.stData.useEnergy
    );

  const validExp =
    rawGridFeedIn !== null &&
    rawGridFeedIn >= 0 &&
    rawGridFeedIn <= Math.max(params.dayEnergyKwh * 1.25, 1.0)
      ? rawGridFeedIn
      : null;
  const validImp =
    rawPurchased !== null && rawPurchased >= 0 && rawPurchased <= 250
      ? rawPurchased
      : null;

  if (validExp !== null || validImp !== null) {
    let exp = validExp ?? 0;
    let imp = validImp ?? 0;
    if (params.invertCtDirection) {
      const tmp = exp;
      exp = imp;
      imp = tmp;
    }
    const validCons =
      rawDailyCons !== null && rawDailyCons >= 0 && rawDailyCons <= 300
        ? rawDailyCons
        : null;
    const isBogusCons =
      validCons !== null &&
      exp > 0.1 &&
      imp === 0 &&
      Math.abs(validCons - (params.dayEnergyKwh + exp)) <= 0.25;
    const cons =
      !params.invertCtDirection && validCons !== null && !isBogusCons
        ? validCons
        : Math.max(0, params.dayEnergyKwh - exp + imp);
    return {
      exportKwh: Number(exp.toFixed(2)),
      importKwh: Number(imp.toFixed(2)),
      consumptionKwh: Number(cons.toFixed(2)),
      hasRealCounters: true,
    };
  }

  // Zero-guess fallback when hardware CT registers are temporarily absent
  const prevWasReversed =
    Boolean(params.existingDay) &&
    params.existingDay!.exportKwh === 0 &&
    params.existingDay!.importKwh > 0 &&
    params.liveExportPowerW > 0 &&
    params.liveImportPowerW === 0;

  const fallbackExp =
    params.existingDay && !prevWasReversed && params.existingDay.exportKwh > 0
      ? Math.min(params.dayEnergyKwh, params.existingDay.exportKwh)
      : 0;
  const fallbackImp =
    params.existingDay && !prevWasReversed ? params.existingDay.importKwh : 0;
  const fallbackCons =
    fallbackExp > 0 || fallbackImp > 0
      ? Math.max(0, params.dayEnergyKwh - fallbackExp + fallbackImp)
      : 0;

  return {
    exportKwh: Number(fallbackExp.toFixed(2)),
    importKwh: Number(fallbackImp.toFixed(2)),
    consumptionKwh: Number(fallbackCons.toFixed(2)),
    hasRealCounters: false,
  };
}

function parseDeyeDeviceTelemetry(
  deviceJson: Record<string, unknown>,
  stationJson: Record<string, unknown>,
  options?: { invertCtDirection?: boolean; externalCtInstalled?: boolean }
) {
  const deviceDataList =
    (deviceJson.deviceDataList as Array<Record<string, unknown>> | undefined) ??
    ((deviceJson.data as Record<string, unknown> | undefined)?.deviceDataList as
      | Array<Record<string, unknown>>
      | undefined) ??
    [];

  const rawDataList =
    (deviceDataList[0]?.dataList as Array<Record<string, unknown>> | undefined) ??
    (deviceJson.dataList as Array<Record<string, unknown>> | undefined) ??
    [];

  const map = buildKeyLookup(rawDataList);
  const stData =
    (stationJson.data as Record<string, unknown> | undefined) ?? stationJson;

  // Strictly single-phase on-grid PV metrics (no battery fields)
  const powerFromDevice = pickMetric(
    map,
    [
      "TotalActiveACOutputPower",
      "TotalACOutputPower",
      "ActivePower",
      "ACOutputPower",
      "InverterOutputPowerL1",
      "GenerationPower",
      "OutputPower",
      "TotalPower",
      "inv_power",
      "Pac",
    ],
    true
  );
  const stationGenPower = Number(stData.generationPower ?? stData.power ?? NaN);
  const powerW = Math.max(
    0,
    Math.round(
      powerFromDevice ?? (Number.isNaN(stationGenPower) ? 0 : stationGenPower)
    )
  );

  const dayEnergyFromDevice = pickMetric(
    map,
    [
      "DailyActiveProduction",
      "DailyProduction",
      "DayEnergy",
      "DailyEnergy",
      "GenerationValue",
      "E_day",
    ],
    "energyKwh"
  );
  const dayEnergyKwh = roundTo(
    Math.max(
      0,
      dayEnergyFromDevice ??
        optNum(stData.dayEnergy ?? stData.generationValue) ??
        0
    ),
    2
  );

  const totalEnergyFromDevice = pickMetric(
    map,
    [
      "TotalActiveProduction",
      "TotalProduction",
      "Total Generation",
      "TotalGeneration",
      "TotalEnergy",
      "E_total",
    ],
    "energyKwh"
  );
  const totalEnergyKwh = roundTo(
    Math.max(
      0,
      totalEnergyFromDevice ??
        optNum(stData.generationTotal ?? stData.totalEnergy) ??
        0
    ),
    2
  );

  const gridVoltageV = roundTo(
    Math.max(
      0,
      pickMetric(
        map,
        [
          "ACVoltageRUA",
          "ABLineVoltage",
          "ACVoltageR",
          "GridVoltageR",
          "GridVoltageL1",
          "GridVoltage",
          "PhaseAVoltage",
          "Ua",
          "VacR",
          "ACVoltage",
        ],
        "voltageV"
      ) ?? (rawDataList.length > 0 ? 0 : 0)
    ),
    1
  );

  const gridCurrentA = roundTo(
    Math.max(
      0,
      pickMetric(
        map,
        [
          "ACCurrentRUA",
          "ACCurrentR",
          "GridCurrentR",
          "GridCurrentL1",
          "GridCurrent",
          "PhaseACurrent",
          "Ia",
          "IacR",
          "ACCurrent",
        ],
        "currentA"
      ) ?? (gridVoltageV > 100 ? powerW / gridVoltageV : 0)
    ),
    2
  );

  const acVoltageV = roundTo(
    Math.max(
      0,
      pickMetric(
        map,
        [
          "ACOutputVoltageR",
          "ACVoltageRUA",
          "ABLineVoltage",
          "InverterVoltage",
          "ACVoltageR",
          "ACVoltage",
        ],
        "voltageV"
      ) ?? gridVoltageV
    ),
    1
  );

  const acCurrentA = roundTo(
    Math.max(
      0,
      pickMetric(
        map,
        [
          "ACOutputCurrentR",
          "ACCurrentRUA",
          "InverterCurrent",
          "ACCurrentR",
          "ACCurrent",
        ],
        "currentA"
      ) ?? (acVoltageV > 100 ? powerW / acVoltageV : 0)
    ),
    2
  );

  const pv1VoltageV = roundTo(
    Math.max(
      0,
      pickMetric(
        map,
        ["DCVoltagePV1", "DCVoltage1", "PV1Voltage", "Vpv1", "PVVoltage1"],
        "voltageV"
      ) ?? 0
    ),
    1
  );
  const pv1CurrentA = roundTo(
    Math.max(
      0,
      pickMetric(
        map,
        ["DCCurrentPV1", "DCCurrent1", "PV1Current", "Ipv1", "PVCurrent1"],
        "currentA"
      ) ?? 0
    ),
    2
  );
  const pv2VoltageV = roundTo(
    Math.max(
      0,
      pickMetric(
        map,
        ["DCVoltagePV2", "DCVoltage2", "PV2Voltage", "Vpv2", "PVVoltage2"],
        "voltageV"
      ) ?? 0
    ),
    1
  );
  const pv2CurrentA = roundTo(
    Math.max(
      0,
      pickMetric(
        map,
        ["DCCurrentPV2", "DCCurrent2", "PV2Current", "Ipv2", "PVCurrent2"],
        "currentA"
      ) ?? 0
    ),
    2
  );

  const dcCurrentA = roundTo(pv1CurrentA + pv2CurrentA, 2);
  const activeVoltages = [pv1VoltageV, pv2VoltageV].filter((v) => v > 10);
  const dcVoltageV = roundTo(
    Math.max(
      0,
      activeVoltages.length > 0
        ? activeVoltages.reduce((s, v) => s + v, 0) / activeVoltages.length
        : pickMetric(map, ["DCVoltage", "PVVoltage"], "voltageV") ?? 0
    ),
    1
  );

  const dcPowerFromStrings = pv1VoltageV * pv1CurrentA + pv2VoltageV * pv2CurrentA;
  const directDcPowerW = pickMetric(
    map,
    [
      "TotalDCInputPower",
      "TotalDCPower",
      "DCInputPower",
      "TotalPVPower",
      "PVInputPower",
      "PVPower",
      "Ppv",
    ],
    true
  );
  const dcInputW = Math.max(
    0,
    Math.round(
      dcPowerFromStrings > 5
        ? dcPowerFromStrings
        : directDcPowerW !== null
        ? directDcPowerW
        : 0
    )
  );
  const efficiencyPct = computeDcToAcEfficiencyPct(powerW, dcInputW);

  const rawFreq = pickMetric(
    map,
    [
      "ACOutputFrequencyR",
      "GridFrequency",
      "ACFrequency",
      "Frequency",
      "Fac",
    ],
    "freqHz"
  );
  const gridFrequencyHz = roundTo(
    rawFreq !== null && rawFreq >= 30 && rawFreq <= 70 ? rawFreq : 50.0,
    2
  );
  const rawTemp = pickMetric(map, [
    "DCACTemperature",
    "RadiatorTemp",
    "InverterTemp",
    "Temperature",
    "InnerTemp",
    "InductorTemperature1",
  ]);
  const inverterTempC = Number(
    (rawTemp !== null && rawTemp > -40 && rawTemp < 130 ? rawTemp : 34.0).toFixed(1)
  );

  const rawSignal = pickMetric(map, ["SignalStrength", "RSSI", "WifiSignal"]);
  const loggerSignalPct =
    rawSignal === null
      ? 90
      : rawSignal < 0
      ? Math.min(100, Math.max(10, Math.round((rawSignal + 100) * 1.6)))
      : Math.min(100, Math.max(0, Math.round(rawSignal)));

  const gridLoad = resolveGridAndLoadBalance({
    generationPowerW: powerW,
    rawGridPower: optNum(stData.gridPower ?? stData.exportPower),
    rawPurchasePower: optNum(
      stData.purchasePower ?? stData.buyPower ?? stData.importPower
    ),
    rawWirePower: optNum(stData.wirePower),
    rawConsumptionPower: optNum(stData.consumptionPower ?? stData.usePower),
    externalCtInstalled: options?.externalCtInstalled,
    invertCtDirection: options?.invertCtDirection,
  });
  const exportPowerW = gridLoad.exportPowerW;
  const importPowerW = gridLoad.importPowerW;
  const consumptionPowerW = gridLoad.consumptionPowerW;

  const collectionTime = Number(deviceDataList[0]?.collectionTime ?? stData.lastUpdateTime ?? 0);
  const timestamp =
    collectionTime > 1_000_000_000
      ? new Date(collectionTime > 10_000_000_000 ? collectionTime : collectionTime * 1000)
      : new Date();

  const sanitizedStation = Object.fromEntries(
    Object.entries(stData).filter(
      ([k]) => !/battery|soc|chargePower|dischargePower/i.test(k)
    )
  );
  const sanitizedDeviceList = rawDataList
    .filter((item) => {
      const k = String(item.key ?? item.name ?? "");
      return !/battery|soc|bms|charge|discharge/i.test(k);
    })
    .slice(0, 60);

  return {
    timestamp,
    powerW,
    dayEnergyKwh,
    totalEnergyKwh,
    gridVoltageV,
    gridCurrentA,
    gridFrequencyHz,
    dcVoltageV,
    dcCurrentA,
    pv1VoltageV,
    pv1CurrentA,
    pv2VoltageV,
    pv2CurrentA,
    acVoltageV,
    acCurrentA,
    inverterTempC,
    efficiencyPct,
    dcInputW,
    loggerSignalPct,
    exportPowerW,
    importPowerW,
    consumptionPowerW,
    rawJson: JSON.stringify({
      stationLatest: sanitizedStation,
      deviceDataList: sanitizedDeviceList,
    }),
  };
}

function buildDateChunks(startStr: string, endStr: string, maxDays = 30) {
  const chunks: Array<{ startAt: string; endAt: string }> = [];
  let cursor = startStr;
  while (cursor <= endStr) {
    let chunkEnd = shiftIstDate(cursor, maxDays - 1);
    if (chunkEnd > endStr) chunkEnd = endStr;
    chunks.push({ startAt: cursor, endAt: chunkEnd });
    cursor = shiftIstDate(chunkEnd, 1);
  }
  return chunks;
}

async function detectAndStoreVoltageEvent(params: {
  userId: string;
  timestamp: Date;
  gridVoltageV: number;
  powerW: number;
  warningV: number;
  thresholdV: number;
  latitude?: number | null;
  longitude?: number | null;
  plantTimezone?: string | null;
  source: string;
}) {
  const ist = getIstParts(params.timestamp, params.plantTimezone);
  const coords = resolvePlantCoordinates(params.latitude, params.longitude);
  const sunWin = computeSunriseSunsetForDate({
    latitude: coords.latitude,
    longitude: coords.longitude,
    dateStr: ist.dateStr,
    plantTimezone: params.plantTimezone,
  });
  const minOfDay = ist.hour * 60 + ist.minute;
  const inSunlitHours =
    minOfDay >= sunWin.sunriseMinute + 20 && minOfDay <= sunWin.sunsetMinute - 20;

  const isPowerCut = inSunlitHours && params.gridVoltageV <= 15 && params.powerW <= 30;
  const isOver253Trip = inSunlitHours && params.gridVoltageV > 253 && params.powerW <= 100;

  if (!isPowerCut && !isOver253Trip && params.gridVoltageV < params.warningV) {
    return;
  }

  const roundedTs = new Date(
    Math.floor(params.timestamp.getTime() / (5 * 60_000)) * 5 * 60_000
  );

  if (isPowerCut) {
    await prisma.voltageEvent.upsert({
      where: {
        userId_timestamp_peakVoltageV: {
          userId: params.userId,
          timestamp: roundedTs,
          peakVoltageV: 0,
        },
      },
      update: {
        eventType: "power_cut",
        isDaytimeTrip: true,
      },
      create: {
        userId: params.userId,
        timestamp: roundedTs,
        peakVoltageV: 0,
        durationSec: 300,
        eventType: "power_cut",
        isDaytimeTrip: true,
        estimatedLostKwh: 0.25,
        title: "KSEB Power Line Outage Detected",
        explanation:
          "Your grid-tied solar inverter paused export during sunlit hours because incoming KSEB L1 voltage dropped offline (0V).",
        tip: "Solar export will automatically reconnect within 3–5 minutes after KSEB street supply returns.",
        rawCode: "GRID_0V_CUT",
        rawDetails: `Grid L1 voltage measured ${params.gridVoltageV.toFixed(1)}V with 0W export during daylight.`,
        source: params.source,
      },
    });
    return;
  }

  const isOver = params.gridVoltageV >= params.thresholdV;
  const isTrip = isOver253Trip || (isOver && inSunlitHours && params.powerW < 80);
  const eventType = isTrip ? "daytime_trip" : isOver ? "overvoltage" : "warning";
  const translated = translateVoltageSpike(
    params.gridVoltageV,
    params.thresholdV,
    params.warningV,
    isTrip
  );

  await prisma.voltageEvent.upsert({
    where: {
      userId_timestamp_peakVoltageV: {
        userId: params.userId,
        timestamp: roundedTs,
        peakVoltageV: Number(params.gridVoltageV.toFixed(1)),
      },
    },
    update: {},
    create: {
      userId: params.userId,
      timestamp: roundedTs,
      peakVoltageV: Number(params.gridVoltageV.toFixed(1)),
      durationSec: isTrip ? 300 : 120,
      eventType,
      isDaytimeTrip: isTrip,
      estimatedLostKwh: isTrip ? 0.28 : isOver ? 0.08 : 0,
      title: translated.title,
      explanation: translated.explanation,
      tip: translated.tip,
      rawCode: translated.rawCode,
      rawDetails: translated.rawDetails,
      source: params.source,
    },
  });

  if (isOver) {
    const externalId = `volt-${roundedTs.toISOString()}`;
    await prisma.inverterAlert.upsert({
      where: {
        userId_externalId: {
          userId: params.userId,
          externalId,
        },
      },
      update: {},
      create: {
        userId: params.userId,
        externalId,
        timestamp: roundedTs,
        severity: "critical",
        category: "grid",
        title: translated.title,
        explanation: translated.explanation,
        tip: translated.tip,
        rawCode: translated.rawCode,
        rawDetails: translated.rawDetails,
        source: params.source,
      },
    });
  }
}

export async function loginAndSyncDeye(
  userId: string,
  params: DeyeLoginParams
): Promise<DeyeSyncResult> {
  const existing = await prisma.plantConfig.upsert({
    where: { userId },
    update: {},
    create: { userId },
  });

  const resolved = resolveDeyeCredentials(existing);
  const baseUrl = normalizeBaseUrl(params.baseUrl?.trim() || resolved.baseUrl);
  const appId = (params.appId?.trim() || resolved.appId).trim();
  const appSecret = (params.appSecret?.trim() || resolved.appSecret).trim();
  const account = params.account.trim();
  const passwordHash = sha256LowerHex(params.password);

  const auth = await authenticateWithDeye({
    baseUrl,
    appId,
    appSecret,
    account,
    passwordHash,
  });

  if (!auth.ok || !auth.token) {
    const translated = translateDeyeError(auth.errorCode, auth.errorMsg, "sync");
    await prisma.plantConfig.update({
      where: { userId },
      data: {
        deyeBaseUrl: baseUrl,
        deyeAppId: appId,
        deyeAppSecret: appSecret,
        deyeLastError: `${translated.title} (${auth.errorCode ?? "ERR"})`,
      },
    });
    return {
      success: false,
      message: translated.title,
      translatedError: translated,
    };
  }

  // Discover station & inverter
  const stationResp = await postDeyeJson(
    `${baseUrl}/station/listWithDevice`,
    { page: 1, size: 20 },
    auth.token
  );
  const discovered = extractStationAndDevices(stationResp.json);

  // Clean ONLY this user's records if their linked Deye account changed
  if (existing.deyeAccount && existing.deyeAccount !== account) {
    await Promise.all([
      prisma.telemetryReading.deleteMany({ where: { userId } }),
      prisma.telemetryLog.deleteMany({ where: { userId } }),
      prisma.dailySummary.deleteMany({ where: { userId } }),
      prisma.monthlySummary.deleteMany({ where: { userId } }),
      prisma.yearlySummary.deleteMany({ where: { userId } }),
      prisma.voltageEvent.deleteMany({ where: { userId } }),
      prisma.inverterAlert.deleteMany({ where: { userId } }),
    ]);
  } else {
    await Promise.all([
      prisma.telemetryReading.deleteMany({ where: { userId, source: "mock" } }),
      prisma.dailySummary.deleteMany({ where: { userId, source: "mock" } }),
      prisma.monthlySummary.deleteMany({ where: { userId, source: "mock" } }),
      prisma.yearlySummary.deleteMany({ where: { userId, source: "mock" } }),
      prisma.voltageEvent.deleteMany({ where: { userId, source: "mock" } }),
      prisma.inverterAlert.deleteMany({ where: { userId, source: "mock" } }),
    ]);
  }

  const resolvedLat =
    discovered?.locationLat !== null && discovered?.locationLat !== undefined
      ? discovered.locationLat
      : existing.latitude;
  const resolvedLng =
    discovered?.locationLng !== null && discovered?.locationLng !== undefined
      ? discovered.locationLng
      : existing.longitude;
  let resolvedPlantTz = discovered?.stationTimezone ?? existing.plantTimezone ?? null;
  if (
    !resolvedPlantTz ||
    (discovered?.locationLat !== null &&
      discovered?.locationLat !== undefined &&
      discovered?.locationLng !== null &&
      discovered?.locationLng !== undefined)
  ) {
    const lookedUpTz = await resolveTimezoneFromCoordinates(resolvedLat, resolvedLng);
    if (lookedUpTz) {
      resolvedPlantTz = lookedUpTz;
    }
  }

  await prisma.plantConfig.update({
    where: { userId },
    data: {
      useMockData: false,
      deyeBaseUrl: baseUrl,
      deyeAppId: appId,
      deyeAppSecret: appSecret,
      deyeAccount: account,
      deyePasswordHash: passwordHash,
      deyeAccessToken: auth.token,
      deyeTokenExpiresAt: auth.expiresAt,
      deyeLastError: null,
      stationId: discovered?.stationId ?? existing.stationId,
      inverterSn: discovered?.inverterSn ?? existing.inverterSn,
      loggerSn: discovered?.loggerSn ?? existing.loggerSn,
      plantStartDate: discovered?.startDate ?? existing.plantStartDate,
      ...(discovered?.locationLat !== null && discovered?.locationLat !== undefined
        ? { latitude: discovered.locationLat }
        : {}),
      ...(discovered?.locationLng !== null && discovered?.locationLng !== undefined
        ? { longitude: discovered.locationLng }
        : {}),
      ...(resolvedPlantTz ? { plantTimezone: resolvedPlantTz } : {}),
      capacityKw:
        discovered?.installedCapacityKw && discovered.installedCapacityKw > 0.5
          ? discovered.installedCapacityKw
          : existing.capacityKw,
    },
  });

  // Reset cached live state for this user and immediately sync all history
  const liveCache = getLiveCacheState(userId);
  liveCache.fetchedAtMs = 0;
  liveCache.payload = undefined;
  liveCache.lastReadingWriteKey = undefined;

  const syncRes = await syncDeyeData(userId, { backfill: true });
  return {
    ...syncRes,
    message: syncRes.success
      ? `Connected to Deye Cloud India and synced ${syncRes.syncedDays ?? 0} days since ${syncRes.plantStartDate ?? "plant start"}.`
      : syncRes.message,
  };
}

function extractHistoryItems(json: Record<string, unknown>): Array<Record<string, unknown>> {
  const raw =
    (json.stationDataItems as Array<Record<string, unknown>> | undefined) ??
    (json.dataList as Array<Record<string, unknown>> | undefined) ??
    ((json.data as Record<string, unknown> | undefined)?.stationDataItems as
      | Array<Record<string, unknown>>
      | undefined) ??
    [];
  return Array.isArray(raw) ? raw : [];
}

function buildMonthChunks(startYm: string, endYm: string, maxMonths = 12) {
  const [sy, sm] = startYm.split("-").map(Number);
  const [ey, em] = endYm.split("-").map(Number);
  const startIdx = sy * 12 + (sm - 1);
  const endIdx = ey * 12 + (em - 1);
  const chunks: Array<{ startAt: string; endAt: string }> = [];

  for (let idx = startIdx; idx <= endIdx; idx += maxMonths) {
    const chunkEndIdx = Math.min(endIdx, idx + maxMonths - 1);
    const cy1 = Math.floor(idx / 12);
    const cm1 = (idx % 12) + 1;
    const cy2 = Math.floor(chunkEndIdx / 12);
    const cm2 = (chunkEndIdx % 12) + 1;
    chunks.push({
      startAt: `${cy1}-${String(cm1).padStart(2, "0")}`,
      endAt: `${cy2}-${String(cm2).padStart(2, "0")}`,
    });
  }
  return chunks;
}

function computeEnergySavingsInr(
  gen: number,
  exp: number,
  imp: number,
  importTariff: number,
  exportTariff: number
): number {
  const selfUse = Math.max(0, gen - exp);
  const savings =
    selfUse * importTariff +
    Math.min(exp, imp) * importTariff +
    Math.max(0, exp - imp) * exportTariff;
  return Number(savings.toFixed(0));
}

async function detectPlantStartDate(params: {
  baseUrl: string;
  stationIdPayload: string | number;
  token: string;
  existingStartDate: string | null;
  todayIst: string;
  plantTimezone?: string | null;
}): Promise<string> {
  // 1. Check station/listWithDevice and station/detail for startOperatingTime
  try {
    const listResp = await postDeyeJson(
      `${params.baseUrl}/station/listWithDevice`,
      { page: 1, size: 20 },
      params.token
    );
    const discovered = extractStationAndDevices(listResp.json);
    if (discovered?.startDate && discovered.startDate <= params.todayIst) {
      return discovered.startDate;
    }

    const detailResp = await postDeyeJson(
      `${params.baseUrl}/station/detail`,
      { stationId: params.stationIdPayload },
      params.token
    );
    const detailData =
      (detailResp.json.data as Record<string, unknown> | undefined) ?? detailResp.json;
    const detailDate = parseUnixEpochToIstDate(
      detailData.startOperatingTime ?? detailData.operatingTime ?? detailData.createTime,
      params.plantTimezone
    );
    if (detailDate && detailDate <= params.todayIst) {
      return detailDate;
    }
  } catch {
    // Fall through to yearly history detection
  }

  // 2. Fallback: query yearly history (granularity: 4) from 2018 to current year
  const currentYear = Number(params.todayIst.slice(0, 4));
  try {
    const yrResp = await postDeyeJson(
      `${params.baseUrl}/station/history`,
      {
        stationId: params.stationIdPayload,
        granularity: 4,
        startAt: "2018",
        endAt: String(currentYear),
      },
      params.token
    );
    const items = extractHistoryItems(yrResp.json);
    const activeYears: number[] = [];
    for (const item of items) {
      const y =
        Number(item.year ?? 0) ||
        (item.dateTime
          ? getIstParts(new Date(Number(item.dateTime) * 1000), params.plantTimezone).year
          : 0);
      const gen = Number(item.generationValue ?? item.generation ?? 0);
      if (y >= 2010 && y <= currentYear && gen > 0) {
        activeYears.push(y);
      }
    }
    if (activeYears.length > 0) {
      const earliestYear = Math.min(...activeYears);
      return `${earliestYear}-01-01`;
    }
  } catch {
    // ignore
  }

  if (params.existingStartDate && params.existingStartDate <= params.todayIst) {
    return params.existingStartDate;
  }
  return `${currentYear}-01-01`;
}

interface IntradayBucket {
  ts: Date;
  powerW: number;
  exportPowerW: number;
  importPowerW: number;
  consumptionPowerW: number;
  gridVoltageV: number;
  gridCurrentA: number;
  acVoltageV: number;
  acCurrentA: number;
  dcVoltageV: number;
  dcCurrentA: number;
  pv1VoltageV: number;
  pv1CurrentA: number;
  pv2VoltageV: number;
  pv2CurrentA: number;
  gridFrequencyHz: number;
  hasDeviceTelemetry: boolean;
}

async function scanAndPersistVoltageAndTripEpisodes(params: {
  userId: string;
  samples: Array<{
    ts: Date;
    gridVoltageV: number;
    powerW: number;
    pv1VoltageV: number;
  }>;
  warningV: number;
  thresholdV: number;
  plantTimezone?: string | null;
}) {
  if (params.samples.length === 0) return;

  // 1. Scan for L1 Grid Voltage >= warningV / thresholdV (264V+) episodes
  interface VoltageEpisode {
    startTs: Date;
    lastTs: Date;
    peakVoltageV: number;
    minPowerW: number;
    isDaytimeTrip: boolean;
  }
  let activeEp: VoltageEpisode | null = null;
  const voltageEpisodes: VoltageEpisode[] = [];
  for (const s of params.samples) {
    if (s.gridVoltageV >= params.thresholdV) {
      const isTrip = isDaytimeWindowIst(s.ts, params.plantTimezone) && s.powerW < 80;
      if (
        activeEp &&
        s.ts.getTime() - activeEp.lastTs.getTime() <= 10 * 60_000
      ) {
        activeEp.lastTs = s.ts;
        activeEp.peakVoltageV = Math.max(activeEp.peakVoltageV, s.gridVoltageV);
        activeEp.minPowerW = Math.min(activeEp.minPowerW, s.powerW);
        activeEp.isDaytimeTrip = activeEp.isDaytimeTrip || isTrip;
      } else {
        if (activeEp) voltageEpisodes.push(activeEp);
        activeEp = {
          startTs: s.ts,
          lastTs: s.ts,
          peakVoltageV: s.gridVoltageV,
          minPowerW: s.powerW,
          isDaytimeTrip: isTrip,
        };
      }
    } else if (
      activeEp &&
      s.ts.getTime() - activeEp.lastTs.getTime() > 10 * 60_000
    ) {
      voltageEpisodes.push(activeEp);
      activeEp = null;
    }
  }
  if (activeEp) voltageEpisodes.push(activeEp);

  for (const ep of voltageEpisodes) {
    const durationSec = Math.max(
      60,
      Math.round((ep.lastTs.getTime() - ep.startTs.getTime()) / 1000) + 60
    );
    const lostKwh = ep.isDaytimeTrip
      ? Number(Math.max(0.08, (durationSec / 3600) * 2.4).toFixed(2))
      : Number(Math.max(0.05, (durationSec / 3600) * 0.4).toFixed(2));
    const roundedTs = new Date(
      Math.floor(ep.startTs.getTime() / (5 * 60_000)) * 5 * 60_000
    );
    const translated = translateVoltageSpike(
      ep.peakVoltageV,
      params.thresholdV,
      params.warningV,
      ep.isDaytimeTrip
    );
    await prisma.voltageEvent.upsert({
      where: {
        userId_timestamp_peakVoltageV: {
          userId: params.userId,
          timestamp: roundedTs,
          peakVoltageV: Number(ep.peakVoltageV.toFixed(1)),
        },
      },
      update: {
        durationSec,
        isDaytimeTrip: ep.isDaytimeTrip,
        estimatedLostKwh: lostKwh,
      },
      create: {
        userId: params.userId,
        timestamp: roundedTs,
        peakVoltageV: Number(ep.peakVoltageV.toFixed(1)),
        durationSec,
        eventType: ep.isDaytimeTrip ? "daytime_trip" : "overvoltage",
        isDaytimeTrip: ep.isDaytimeTrip,
        estimatedLostKwh: lostKwh,
        title: translated.title,
        explanation: translated.explanation,
        tip: translated.tip,
        rawCode: translated.rawCode,
        rawDetails: translated.rawDetails,
        source: "deye",
      },
    });
  }

  // 2. Scan for sudden daytime output drops (09:00 AM - 04:00 PM plant local time) while sun is on panels
  let dropEp: {
    startTs: Date;
    lastTs: Date;
    priorPowerW: number;
    peakVoltageV: number;
  } | null = null;
  let lastStrongPowerW = 0;
  let lastStrongTs = 0;

  for (const s of params.samples) {
    const inDayWindow = isDaytimeWindowIst(s.ts, params.plantTimezone);
    if (inDayWindow && s.powerW >= 800) {
      lastStrongPowerW = s.powerW;
      lastStrongTs = s.ts.getTime();
      if (dropEp) {
        // Closed drop episode once generation recovered
        const durSec = Math.max(
          120,
          Math.round((dropEp.lastTs.getTime() - dropEp.startTs.getTime()) / 1000) + 60
        );
        const lostKwh = Number(
          Math.max(0.1, ((dropEp.priorPowerW / 1000) * durSec) / 3600).toFixed(2)
        );
        const peakV = Number(
          Math.max(dropEp.peakVoltageV, params.thresholdV).toFixed(1)
        );
        const roundedTs = new Date(
          Math.floor(dropEp.startTs.getTime() / (5 * 60_000)) * 5 * 60_000
        );
        const translated = translateVoltageSpike(
          dropEp.peakVoltageV >= params.warningV ? dropEp.peakVoltageV : params.thresholdV,
          params.thresholdV,
          params.warningV,
          true,
          "DAYTIME_TRIP",
          `Sudden daytime output drop from ${Math.round(dropEp.priorPowerW)}W while panels had DC input (L1 ${dropEp.peakVoltageV.toFixed(1)}V).`
        );
        await prisma.voltageEvent.upsert({
          where: {
            userId_timestamp_peakVoltageV: {
              userId: params.userId,
              timestamp: roundedTs,
              peakVoltageV: peakV,
            },
          },
          update: {
            isDaytimeTrip: true,
            durationSec: durSec,
            estimatedLostKwh: lostKwh,
          },
          create: {
            userId: params.userId,
            timestamp: roundedTs,
            peakVoltageV: peakV,
            durationSec: durSec,
            eventType: "daytime_trip",
            isDaytimeTrip: true,
            estimatedLostKwh: lostKwh,
            title: translated.title,
            explanation: translated.explanation,
            tip: translated.tip,
            rawCode: translated.rawCode,
            rawDetails: translated.rawDetails,
            source: "deye",
          },
        });
        dropEp = null;
      }
    } else if (
      inDayWindow &&
      s.powerW <= 80 &&
      lastStrongPowerW >= 800 &&
      s.ts.getTime() - lastStrongTs <= 20 * 60_000 &&
      (s.pv1VoltageV >= 150 || s.gridVoltageV >= params.warningV)
    ) {
      if (!dropEp) {
        dropEp = {
          startTs: s.ts,
          lastTs: s.ts,
          priorPowerW: lastStrongPowerW,
          peakVoltageV: s.gridVoltageV,
        };
      } else {
        dropEp.lastTs = s.ts;
        dropEp.peakVoltageV = Math.max(dropEp.peakVoltageV, s.gridVoltageV);
      }
    }
  }
}

async function syncDeyeAlertsWindow(params: {
  userId: string;
  baseUrl: string;
  deviceSn: string;
  token: string;
  warningV: number;
  thresholdV: number;
  startSec: number;
  endSec: number;
  plantTimezone?: string | null;
}): Promise<number> {
  let syncedAlerts = 0;
  for (let page = 1; page <= 4; page++) {
    const alertResp = await postDeyeJson(
      `${params.baseUrl}/device/alertList`,
      {
        deviceSn: params.deviceSn,
        startTimestamp: params.startSec,
        endTimestamp: params.endSec,
        page,
        size: 50,
      },
      params.token
    );

    const alertList =
      (alertResp.json.alertList as Array<Record<string, unknown>> | undefined) ??
      (alertResp.json.dataList as Array<Record<string, unknown>> | undefined) ??
      ((alertResp.json.data as Record<string, unknown> | undefined)?.alertList as
        | Array<Record<string, unknown>>
        | undefined) ??
      [];

    for (const al of alertList) {
      const code = String(al.alertCode ?? al.code ?? al.faultCode ?? "");
      const msg = String(
        al.alertName ?? al.name ?? al.message ?? al.description ?? ""
      );
      const startEpoch = Number(
        al.alertStartTime ?? al.beginTime ?? al.alertTime ?? al.createTime ?? params.endSec
      );
      const endEpoch = Number(al.alertEndTime ?? startEpoch + 120);
      const ts = new Date(
        startEpoch > 10_000_000_000 ? startEpoch : startEpoch * 1000
      );
      const durationSec = Math.max(
        60,
        endEpoch > startEpoch
          ? endEpoch > 10_000_000_000
            ? Math.round((endEpoch - startEpoch) / 1000)
            : endEpoch - startEpoch
          : 180
      );

      const externalId = `deye-alert-${al.alertId ?? al.id ?? `${code}-${startEpoch}`}`;
      const translated = translateDeyeError(code, msg, "inverter");

      await prisma.inverterAlert.upsert({
        where: {
          userId_externalId: {
            userId: params.userId,
            externalId,
          },
        },
        update: {
          title: translated.title,
          explanation: translated.explanation,
          tip: translated.tip,
          severity: translated.severity,
          category: translated.category,
        },
        create: {
          userId: params.userId,
          externalId,
          timestamp: ts,
          severity: translated.severity,
          category: translated.category,
          title: translated.title,
          explanation: translated.explanation,
          tip: translated.tip,
          rawCode: translated.rawCode,
          rawDetails: `${msg} (Code: ${code || "N/A"})`,
          source: "deye",
        },
      });
      syncedAlerts++;

      if (/F35|No\s*AC\s*Grid|Grid\s*Loss|Utility\s*Loss|AC_UV|Grid\s*Disconnect/i.test(`${code} ${msg}`)) {
        const roundedTs = new Date(
          Math.floor(ts.getTime() / (5 * 60_000)) * 5 * 60_000
        );
        const isDayTrip = isDaytimeWindowIst(roundedTs, params.plantTimezone);
        await prisma.voltageEvent.upsert({
          where: {
            userId_timestamp_peakVoltageV: {
              userId: params.userId,
              timestamp: roundedTs,
              peakVoltageV: 0,
            },
          },
          update: {
            durationSec,
            isDaytimeTrip: isDayTrip,
          },
          create: {
            userId: params.userId,
            timestamp: roundedTs,
            peakVoltageV: 0,
            durationSec,
            eventType: "power_cut",
            isDaytimeTrip: isDayTrip,
            estimatedLostKwh: isDayTrip
              ? Number(Math.max(0.12, (durationSec / 3600) * 2.0).toFixed(2))
              : 0.05,
            title: translated.title,
            explanation: translated.explanation,
            tip: translated.tip,
            rawCode: msg.match(/F\d+/i)?.[0] || code || "F35",
            rawDetails: msg || undefined,
            source: "deye",
          },
        });
      } else if (/F33|F34|F41|F29|F56|G01|O\s*verVolt|Over\s*Volt/i.test(`${code} ${msg}`)) {
        const roundedTs = new Date(
          Math.floor(ts.getTime() / (5 * 60_000)) * 5 * 60_000
        );
        const isDayTrip = isDaytimeWindowIst(roundedTs, params.plantTimezone);
        await prisma.voltageEvent.upsert({
          where: {
            userId_timestamp_peakVoltageV: {
              userId: params.userId,
              timestamp: roundedTs,
              peakVoltageV: params.thresholdV,
            },
          },
          update: {
            durationSec,
            isDaytimeTrip: isDayTrip,
            title: translated.title,
            explanation: translated.explanation,
            tip: translated.tip,
          },
          create: {
            userId: params.userId,
            timestamp: roundedTs,
            peakVoltageV: params.thresholdV,
            durationSec,
            eventType: isDayTrip ? "daytime_trip" : "overvoltage",
            isDaytimeTrip: isDayTrip,
            estimatedLostKwh: isDayTrip
              ? Number(Math.max(0.15, (durationSec / 3600) * 2.2).toFixed(2))
              : 0.1,
            title: translated.title,
            explanation: translated.explanation,
            tip: translated.tip,
            rawCode: msg.match(/F\d+/i)?.[0] || code || "F41",
            rawDetails: msg || undefined,
            source: "deye",
          },
        });
      }
    }

    const total = Number(alertResp.json.total ?? alertList.length);
    if (alertList.length < 50 || page * 50 >= total) break;
    await sleep(120);
  }
  return syncedAlerts;
}

async function ingestIntradayPointsForDate(params: {
  userId: string;
  baseUrl: string;
  stationIdPayload: string | number;
  deviceSn?: string | null;
  token: string;
  dateStr: string;
  fallbackGridVoltageV: number;
  fallbackAcVoltageV: number;
  warningV: number;
  thresholdV: number;
  externalCtInstalled?: boolean;
  invertCtDirection?: boolean;
}): Promise<{ count: number; peakPowerW: number; peakVoltageV: number }> {
  const [intradayResp, devHistResp] = await Promise.all([
    postDeyeJson(
      `${params.baseUrl}/station/history`,
      {
        stationId: params.stationIdPayload,
        granularity: 1,
        startAt: params.dateStr,
        endAt: params.dateStr,
      },
      params.token
    ),
    params.deviceSn
      ? postDeyeJson(
          `${params.baseUrl}/device/history`,
          {
            deviceSn: params.deviceSn,
            granularity: 1,
            startAt: params.dateStr,
            endAt: params.dateStr,
            measurePoints: [
              "ACVoltageRUA",
              "ACCurrentRUA",
              "TotalActiveACOutputPower",
              "DCVoltagePV1",
              "DCCurrentPV1",
            ],
          },
          params.token
        )
      : Promise.resolve({ ok: true, status: 200, json: {} as Record<string, unknown>, rawText: "" }),
  ]);

  const bucketMap = new Map<number, IntradayBucket>();
  const rawVoltageSamples: Array<{
    ts: Date;
    gridVoltageV: number;
    powerW: number;
    pv1VoltageV: number;
  }> = [];

  // 1. Parse per-point device telemetry (captures real ACVoltageRUA spikes + DC strings)
  const devItems =
    (devHistResp.json.dataList as Array<Record<string, unknown>> | undefined) ??
    [];
  for (const item of devItems) {
    const epoch = Number(item.time ?? item.dateTime ?? item.collectTime ?? 0);
    if (!epoch) continue;
    const ts = new Date(epoch > 10_000_000_000 ? epoch : epoch * 1000);
    const bucketMs = Math.floor(ts.getTime() / (5 * 60_000)) * 5 * 60_000;

    const metricMap = buildKeyLookup(
      (item.itemList as Array<Record<string, unknown>> | undefined) ?? []
    );
    const gridV =
      pickMetric(metricMap, ["ACVoltageRUA", "ACVoltage", "GridVoltage"]) ??
      params.fallbackGridVoltageV;
    const gridA = pickMetric(metricMap, ["ACCurrentRUA", "ACCurrent"]) ?? 0;
    const devPW = pickMetric(metricMap, ["TotalActiveACOutputPower"], true);
    const pv1V = pickMetric(metricMap, ["DCVoltagePV1"]) ?? 0;
    const pv1A = pickMetric(metricMap, ["DCCurrentPV1"]) ?? 0;
    const pv2V = pickMetric(metricMap, ["DCVoltagePV2"]) ?? 0;
    const pv2A = pickMetric(metricMap, ["DCCurrentPV2"]) ?? 0;
    const freqHz = pickMetric(metricMap, ["ACOutputFrequencyR"]) ?? 50.0;

    const activeDc = [pv1V, pv2V].filter((v) => v > 10);
    const dcV =
      activeDc.length > 0
        ? activeDc.reduce((s, v) => s + v, 0) / activeDc.length
        : 0;
    const dcA = pv1A + pv2A;
    const powerW = devPW !== null ? Math.max(0, Math.round(devPW)) : 0;

    rawVoltageSamples.push({
      ts,
      gridVoltageV: Number(gridV.toFixed(1)),
      powerW,
      pv1VoltageV: Number(pv1V.toFixed(1)),
    });

    const existing = bucketMap.get(bucketMs);
    if (!existing) {
      bucketMap.set(bucketMs, {
        ts: new Date(bucketMs),
        powerW,
        exportPowerW: 0,
        importPowerW: 0,
        consumptionPowerW: 0,
        gridVoltageV: Number(gridV.toFixed(1)),
        gridCurrentA: Number(gridA.toFixed(2)),
        acVoltageV: Number(gridV.toFixed(1)),
        acCurrentA: Number(gridA.toFixed(2)),
        dcVoltageV: Number(dcV.toFixed(1)),
        dcCurrentA: Number(dcA.toFixed(2)),
        pv1VoltageV: Number(pv1V.toFixed(1)),
        pv1CurrentA: Number(pv1A.toFixed(2)),
        pv2VoltageV: Number(pv2V.toFixed(1)),
        pv2CurrentA: Number(pv2A.toFixed(2)),
        gridFrequencyHz: Number(freqHz.toFixed(2)),
        hasDeviceTelemetry: true,
      });
    } else {
      // Preserve peak grid voltage inside this 5-min bucket
      existing.gridVoltageV = Math.max(
        existing.gridVoltageV,
        Number(gridV.toFixed(1))
      );
      existing.acVoltageV = existing.gridVoltageV;
      if (powerW > existing.powerW) existing.powerW = powerW;
      if (gridA > existing.gridCurrentA) {
        existing.gridCurrentA = Number(gridA.toFixed(2));
        existing.acCurrentA = existing.gridCurrentA;
      }
      if (pv1V > existing.pv1VoltageV) existing.pv1VoltageV = Number(pv1V.toFixed(1));
      if (pv1A > existing.pv1CurrentA) existing.pv1CurrentA = Number(pv1A.toFixed(2));
      if (dcV > existing.dcVoltageV) existing.dcVoltageV = Number(dcV.toFixed(1));
      if (dcA > existing.dcCurrentA) existing.dcCurrentA = Number(dcA.toFixed(2));
    }
  }

  // 2. Merge station/history power/export/import/consumption curve
  const intradayList = extractHistoryItems(intradayResp.json);
  for (const pt of intradayList) {
    const epoch = Number(pt.dateTime ?? pt.timeStamp ?? pt.collectTime ?? 0);
    if (!epoch) continue;
    const ptTs = new Date(epoch > 10_000_000_000 ? epoch : epoch * 1000);
    const bucketMs = Math.floor(ptTs.getTime() / (5 * 60_000)) * 5 * 60_000;
    const pW = Math.max(0, Math.round(Number(pt.generationPower ?? pt.power ?? 0)));
    const resolved = resolveGridAndLoadBalance({
      generationPowerW: pW,
      rawGridPower: optNum(pt.gridPower ?? pt.exportPower),
      rawPurchasePower: optNum(
        pt.buyPower ?? pt.purchasePower ?? pt.importPower
      ),
      rawWirePower: optNum(pt.wirePower),
      rawConsumptionPower: optNum(pt.usePower ?? pt.consumptionPower),
      externalCtInstalled: params.externalCtInstalled,
      invertCtDirection: params.invertCtDirection,
    });
    const expW = resolved.exportPowerW;
    const impW = resolved.importPowerW;
    const useW = resolved.consumptionPowerW;

    const existing = bucketMap.get(bucketMs);
    if (!existing) {
      bucketMap.set(bucketMs, {
        ts: new Date(bucketMs),
        powerW: pW,
        exportPowerW: expW,
        importPowerW: impW,
        consumptionPowerW: useW,
        gridVoltageV: params.fallbackGridVoltageV,
        gridCurrentA: 0,
        acVoltageV: params.fallbackAcVoltageV,
        acCurrentA: 0,
        dcVoltageV: 0,
        dcCurrentA: 0,
        pv1VoltageV: 0,
        pv1CurrentA: 0,
        pv2VoltageV: 0,
        pv2CurrentA: 0,
        gridFrequencyHz: 50.0,
        hasDeviceTelemetry: false,
      });
    } else {
      existing.powerW = Math.max(existing.powerW, pW);
      existing.exportPowerW = expW;
      existing.importPowerW = impW;
      existing.consumptionPowerW = useW;
    }
  }

  let count = 0;
  let peakPowerW = 0;
  let peakVoltageV = params.fallbackGridVoltageV;

  const sortedBuckets = Array.from(bucketMap.values()).sort(
    (a, b) => a.ts.getTime() - b.ts.getTime()
  );

  for (const b of sortedBuckets) {
    if (b.powerW > peakPowerW) peakPowerW = b.powerW;
    if (b.gridVoltageV > peakVoltageV) peakVoltageV = b.gridVoltageV;
  }

  await runInBatches(sortedBuckets, 12, (b) =>
    prisma.telemetryReading.upsert({
      where: {
        userId_timestamp: {
          userId: params.userId,
          timestamp: b.ts,
        },
      },
      update: {
        powerW: b.powerW,
        exportPowerW: b.exportPowerW,
        importPowerW: b.importPowerW,
        consumptionPowerW: b.consumptionPowerW,
        ...(b.hasDeviceTelemetry
          ? {
              gridVoltageV: b.gridVoltageV,
              gridCurrentA: b.gridCurrentA,
              acVoltageV: b.acVoltageV,
              acCurrentA: b.acCurrentA,
              dcVoltageV: b.dcVoltageV,
              dcCurrentA: b.dcCurrentA,
              pv1VoltageV: b.pv1VoltageV,
              pv1CurrentA: b.pv1CurrentA,
              pv2VoltageV: b.pv2VoltageV,
              pv2CurrentA: b.pv2CurrentA,
              gridFrequencyHz: b.gridFrequencyHz,
            }
          : {}),
        source: "deye",
      },
      create: {
        userId: params.userId,
        timestamp: b.ts,
        powerW: b.powerW,
        gridVoltageV: b.gridVoltageV,
        gridCurrentA: b.gridCurrentA,
        acVoltageV: b.acVoltageV,
        acCurrentA: b.acCurrentA,
        dcVoltageV: b.dcVoltageV,
        dcCurrentA: b.dcCurrentA,
        pv1VoltageV: b.pv1VoltageV,
        pv1CurrentA: b.pv1CurrentA,
        pv2VoltageV: b.pv2VoltageV,
        pv2CurrentA: b.pv2CurrentA,
        gridFrequencyHz: b.gridFrequencyHz,
        exportPowerW: b.exportPowerW,
        importPowerW: b.importPowerW,
        consumptionPowerW: b.consumptionPowerW,
        source: "deye",
      },
    })
  );
  count = sortedBuckets.length;

  rawVoltageSamples.sort((a, b) => a.ts.getTime() - b.ts.getTime());
  await scanAndPersistVoltageAndTripEpisodes({
    userId: params.userId,
    samples: rawVoltageSamples,
    warningV: params.warningV,
    thresholdV: params.thresholdV,
  });

  return { count, peakPowerW, peakVoltageV };
}

export async function fetchDeyeIntradayForDate(
  userId: string,
  dateStr: string
): Promise<{
  success: boolean;
  count: number;
  peakVoltageV: number;
}> {
  const tokenCheck = await ensureValidDeyeToken(userId);
  if (!tokenCheck.ok || !tokenCheck.config.stationId) {
    return { success: false, count: 0, peakVoltageV: 230 };
  }
  const { config, token } = tokenCheck;
  const { baseUrl } = resolveDeyeCredentials(config);
  const stationIdNum = Number(config.stationId);
  const stationIdPayload = Number.isNaN(stationIdNum) ? config.stationId! : stationIdNum;

  const dayRow = await prisma.dailySummary.findUnique({
    where: { userId_date: { userId, date: dateStr } },
  });
  const res = await ingestIntradayPointsForDate({
    userId,
    baseUrl,
    stationIdPayload,
    deviceSn: config.inverterSn,
    token,
    dateStr,
    fallbackGridVoltageV: dayRow?.peakVoltageV ?? config.voltageNominal,
    fallbackAcVoltageV: dayRow?.peakVoltageV ?? config.voltageNominal,
    warningV: config.voltageWarning,
    thresholdV: config.voltageThreshold,
    externalCtInstalled: config.externalCtInstalled,
    invertCtDirection: config.invertCtDirection,
  });

  if (dayRow) {
    await prisma.dailySummary.update({
      where: { userId_date: { userId, date: dateStr } },
      data: {
        peakPowerW: Math.max(dayRow.peakPowerW, res.peakPowerW),
        peakVoltageV: Math.max(dayRow.peakVoltageV, res.peakVoltageV),
      },
    });
  }

  return { success: true, count: res.count, peakVoltageV: res.peakVoltageV };
}

export async function recoverPastDateTelemetryAndAlerts(
  userId: string,
  dateStr: string
): Promise<{ success: boolean; count: number; peakVoltageV: number; syncedAlerts: number }> {
  const tokenCheck = await ensureValidDeyeToken(userId);
  if (!tokenCheck.ok || !tokenCheck.config.stationId) {
    return { success: false, count: 0, peakVoltageV: 230, syncedAlerts: 0 };
  }
  const { config, token } = tokenCheck;
  const { baseUrl } = resolveDeyeCredentials(config);
  const stationIdNum = Number(config.stationId);
  const stationIdPayload = Number.isNaN(stationIdNum) ? config.stationId! : stationIdNum;

  const [res, existingDay, syncedAlerts] = await Promise.all([
    fetchDeyeIntradayForDate(userId, dateStr),
    prisma.dailySummary.findUnique({
      where: { userId_date: { userId, date: dateStr } },
    }),
    (async () => {
      const plantTz = resolvePlantTimezone(config.plantTimezone);
      if (!config.inverterSn) return 0;
      const startSec = Math.floor(makeIstDate(dateStr, 0, 0, 0, plantTz).getTime() / 1000) - 3600;
      const endSec = Math.min(Math.floor(Date.now() / 1000), startSec + 48 * 3600);
      if (endSec <= startSec) return 0;
      return syncDeyeAlertsWindow({
        userId,
        baseUrl,
        deviceSn: config.inverterSn,
        token,
        warningV: config.voltageWarning,
        thresholdV: config.voltageThreshold,
        startSec,
        endSec,
      });
    })(),
  ]);

  // Also recover DailySummary if missing for that date
  if (!existingDay) {
    const plantTz = resolvePlantTimezone(config.plantTimezone);
    const todayLocal = getIstParts(new Date(), plantTz).dateStr;
    const dailyResp = await postDeyeJson(
      `${baseUrl}/station/history`,
      {
        stationId: stationIdPayload,
        granularity: 2,
        startAt: dateStr,
        endAt: shiftIstDate(dateStr, 1),
      },
      token
    );
    const items = extractHistoryItems(dailyResp.json);
    const matched = items.find((item) => {
      const y = Number(item.year ?? 0);
      const m = Number(item.month ?? 0);
      const d = Number(item.day ?? 0);
      const ds =
        y && m && d
          ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
          : item.dateTime
          ? getIstParts(new Date(Number(item.dateTime) * 1000), plantTz).dateStr
          : "";
      return ds === dateStr;
    });
    if (matched) {
      const normalized = resolveHistoryEnergySummary({
        generationKwh: Number(matched.generationValue ?? matched.generation ?? 0),
        rawGridKwh: optNum(
          matched.gridValue ?? matched.exportValue ?? matched.sellValue
        ),
        rawPurchaseKwh: optNum(
          matched.purchaseValue ?? matched.buyValue ?? matched.importValue
        ),
        rawConsumptionKwh: optNum(matched.consumptionValue ?? matched.useValue),
        externalCtInstalled: config.externalCtInstalled,
        invertCtDirection: config.invertCtDirection,
      });
      const savings = computeEnergySavingsInr(
        normalized.generationKwh,
        normalized.exportKwh,
        normalized.importKwh,
        config.importTariffInr,
        config.exportTariffInr
      );
      await prisma.dailySummary.upsert({
        where: { userId_date: { userId, date: dateStr } },
        update: {
          generationKwh: normalized.generationKwh,
          exportKwh: normalized.exportKwh,
          importKwh: normalized.importKwh,
          consumptionKwh: normalized.consumptionKwh,
          peakVoltageV: res.peakVoltageV,
          savingsInr: savings,
          isCompleted: dateStr < todayLocal,
          source: "deye",
        },
        create: {
          userId,
          date: dateStr,
          generationKwh: normalized.generationKwh,
          exportKwh: normalized.exportKwh,
          importKwh: normalized.importKwh,
          consumptionKwh: normalized.consumptionKwh,
          peakVoltageV: res.peakVoltageV,
          savingsInr: savings,
          isCompleted: dateStr < todayLocal,
          source: "deye",
        },
      });
    }
  }

  return {
    success: res.success,
    count: res.count,
    peakVoltageV: res.peakVoltageV,
    syncedAlerts,
  };
}

export async function syncDeyeData(
  userId: string,
  options?: { backfill?: boolean }
): Promise<DeyeSyncResult> {
  const tokenCheck = await ensureValidDeyeToken(userId);
  if (!tokenCheck.ok) {
    return {
      success: false,
      message: tokenCheck.error.title,
      translatedError: tokenCheck.error,
    };
  }

  let { config } = tokenCheck;
  const { token } = tokenCheck;
  const { baseUrl } = resolveDeyeCredentials(config);

  try {
    // Ensure stationId, inverterSn, and Deye station GPS are discovered
    if (!config.stationId || !config.inverterSn || options?.backfill) {
      const stationResp = await postDeyeJson(
        `${baseUrl}/station/listWithDevice`,
        { page: 1, size: 20 },
        token
      );
      const discovered = extractStationAndDevices(stationResp.json);
      if (discovered) {
        let nextTz = discovered.stationTimezone ?? config.plantTimezone ?? null;
        if (!nextTz || (discovered.locationLat !== null && discovered.locationLng !== null)) {
          const lookedUp = await resolveTimezoneFromCoordinates(
            discovered.locationLat ?? config.latitude,
            discovered.locationLng ?? config.longitude
          );
          if (lookedUp) nextTz = lookedUp;
        }
        config = await prisma.plantConfig.update({
          where: { userId },
          data: {
            stationId: discovered.stationId ?? config.stationId,
            inverterSn: discovered.inverterSn ?? config.inverterSn,
            loggerSn: discovered.loggerSn ?? config.loggerSn,
            plantStartDate: discovered.startDate ?? config.plantStartDate,
            ...(discovered.locationLat !== null ? { latitude: discovered.locationLat } : {}),
            ...(discovered.locationLng !== null ? { longitude: discovered.locationLng } : {}),
            ...(nextTz ? { plantTimezone: nextTz } : {}),
          },
        });
      }
    }

    if (!config.stationId) {
      const err = translateDeyeError("NO_STATION", "No solar plant found on this Deye account", "sync");
      return { success: false, message: err.title, translatedError: err };
    }

    const stationIdNum = Number(config.stationId);
    const stationIdPayload = Number.isNaN(stationIdNum) ? config.stationId : stationIdNum;

    // 1. Live telemetry (/v1.0/station/latest + /v1.0/device/latest)
    const [stLatestResp, devLatestResp] = await Promise.all([
      postDeyeJson(`${baseUrl}/station/latest`, { stationId: stationIdPayload }, token),
      config.inverterSn
        ? postDeyeJson(
            `${baseUrl}/device/latest`,
            { deviceList: [config.inverterSn], deviceType: "INVERTER" },
            token
          )
        : Promise.resolve({ ok: true, status: 200, json: {} as Record<string, unknown>, rawText: "" }),
    ]);

    const { dcInputW: _syncDcInputW, ...live } = parseDeyeDeviceTelemetry(
      devLatestResp.json,
      stLatestResp.json,
      {
        invertCtDirection: config.invertCtDirection,
        externalCtInstalled: config.externalCtInstalled,
      }
    );
    void _syncDcInputW;
    const plantTz = resolvePlantTimezone(config.plantTimezone);
    const roundedLiveTs = new Date(Math.floor(live.timestamp.getTime() / 60_000) * 60_000);
    const now = new Date();
    const nowIst = getIstParts(now, plantTz);
    const todayIst = nowIst.dateStr;

    const existingTodaySummary = await prisma.dailySummary.findUnique({
      where: { userId_date: { userId, date: todayIst } },
    });
    const hasActiveTodayGen = Boolean(
      (existingTodaySummary && existingTodaySummary.peakPowerW > 25) ||
        live.powerW > 25 ||
        _syncDcInputW > 25
    );
    const standbyCheck = evaluateMidnightStandbyReset({
      lastReadingTimestamp: live.timestamp,
      plantTimezone: plantTz,
      now,
      powerW: live.powerW,
      dcInputW: _syncDcInputW,
      todayKwh: live.dayEnergyKwh,
      hasActiveTodayGeneration: hasActiveTodayGen,
    });
    const effectiveSyncPowerW = standbyCheck.powerW;
    const effectiveSyncDayKwh = standbyCheck.todayKwh;

    await Promise.all([
      prisma.telemetryReading.upsert({
        where: {
          userId_timestamp: {
            userId,
            timestamp: roundedLiveTs,
          },
        },
        update: {
          ...live,
          timestamp: roundedLiveTs,
          source: "deye",
        },
        create: {
          ...live,
          userId,
          timestamp: roundedLiveTs,
          source: "deye",
        },
      }),
      recordMinuteTelemetryLog(
        userId,
        { ...live, powerW: effectiveSyncPowerW, dayEnergyKwh: effectiveSyncDayKwh, dcInputW: _syncDcInputW },
        nowIst.dateStr,
        nowIst.hour,
        nowIst.minute,
        plantTz
      ),
      detectAndStoreVoltageEvent({
        userId,
        timestamp: roundedLiveTs,
        gridVoltageV: live.gridVoltageV,
        powerW: effectiveSyncPowerW,
        warningV: config.voltageWarning,
        thresholdV: config.voltageThreshold,
        latitude: config.latitude,
        longitude: config.longitude,
        plantTimezone: plantTz,
        source: "deye",
      }),
    ]);

    let syncedPoints = 1;
    let syncedDays = 0;
    let syncedMonths = 0;
    let syncedYears = 0;
    let syncedAlerts = 0;

    // 2. Intraday 5-min history for today (granularity: 1)
    const intradayToday = await ingestIntradayPointsForDate({
      userId,
      baseUrl,
      stationIdPayload,
      deviceSn: config.inverterSn,
      token,
      dateStr: todayIst,
      fallbackGridVoltageV: live.gridVoltageV,
      fallbackAcVoltageV: live.acVoltageV,
      warningV: config.voltageWarning,
      thresholdV: config.voltageThreshold,
      externalCtInstalled: config.externalCtInstalled,
      invertCtDirection: config.invertCtDirection,
    });
    syncedPoints += intradayToday.count;
    const todayPeakPower = Math.max(live.powerW, intradayToday.peakPowerW);
    const todayPeakVoltage = Math.max(
      live.gridVoltageV,
      intradayToday.peakVoltageV
    );

    // Derive today's Export / Import kWh accurately from daily counters & CT direction
    const devDataArr =
      ((devLatestResp.json.deviceDataList as Array<Record<string, unknown>> | undefined)?.[0]
        ?.dataList as Array<Record<string, unknown>> | undefined) ??
      (devLatestResp.json.dataList as Array<Record<string, unknown>> | undefined) ??
      [];
    const stDataObj =
      (stLatestResp.json.data as Record<string, unknown> | undefined) ??
      stLatestResp.json;
    const dailyCounters = extractDailyEnergyCounters({
      devDataArr,
      stData: stDataObj,
      dayEnergyKwh: live.dayEnergyKwh,
      liveExportPowerW: live.exportPowerW,
      liveImportPowerW: live.importPowerW,
      externalCtInstalled: config.externalCtInstalled,
      invertCtDirection: config.invertCtDirection,
    });
    const todayExportKwh = dailyCounters.exportKwh;
    const todayImportKwh = dailyCounters.importKwh;
    const todayConsumptionKwh = dailyCounters.consumptionKwh;
    const todaySavingsInr = computeEnergySavingsInr(
      live.dayEnergyKwh,
      todayExportKwh,
      todayImportKwh,
      config.importTariffInr,
      config.exportTariffInr
    );

    // Upsert today's DailySummary (skip overwriting with stale yesterday counter during night standby)
    const todaySummaryGenKwh = standbyCheck.isNightStandbyNewDay
      ? existingTodaySummary?.generationKwh ?? 0
      : effectiveSyncDayKwh;
    await prisma.dailySummary.upsert({
      where: { userId_date: { userId, date: todayIst } },
      update: {
        generationKwh: todaySummaryGenKwh,
        exportKwh: todayExportKwh,
        importKwh: todayImportKwh,
        consumptionKwh: todayConsumptionKwh,
        peakPowerW: todayPeakPower,
        peakVoltageV: todayPeakVoltage,
        savingsInr: todaySavingsInr,
        isCompleted: false,
        source: "deye",
      },
      create: {
        userId,
        date: todayIst,
        generationKwh: todaySummaryGenKwh,
        exportKwh: todayExportKwh,
        importKwh: todayImportKwh,
        consumptionKwh: todayConsumptionKwh,
        peakPowerW: todayPeakPower,
        peakVoltageV: todayPeakVoltage,
        savingsInr: todaySavingsInr,
        isCompleted: false,
        source: "deye",
      },
    });

    let detectedStartDate = config.plantStartDate;
    let yearlyTotalSum = 0;

    // 3. Complete All-Time Backfill from Commissioning Date -> Today (granularity: 4, 3, 2)
    if (options?.backfill) {
      detectedStartDate = await detectPlantStartDate({
        baseUrl,
        stationIdPayload,
        token,
        existingStartDate: config.plantStartDate,
        todayIst,
        plantTimezone: plantTz,
      });

      const startYear = Number(detectedStartDate.slice(0, 4));
      const currentYear = Number(todayIst.slice(0, 4));

      // 3a. Yearly history (granularity: 4)
      const yearlyResp = await postDeyeJson(
        `${baseUrl}/station/history`,
        {
          stationId: stationIdPayload,
          granularity: 4,
          startAt: String(startYear),
          endAt: String(currentYear),
        },
        token
      );
      const yearlyOps = extractHistoryItems(yearlyResp.json)
        .map((item) => {
          const y =
            Number(item.year ?? 0) ||
            (item.dateTime
              ? getIstParts(new Date(Number(item.dateTime) * 1000), plantTz).year
              : 0);
          if (!y) return null;
          const yearStr = String(y);
          const norm = resolveHistoryEnergySummary({
            generationKwh: Number(item.generationValue ?? item.generation ?? 0),
            rawGridKwh: optNum(item.gridValue ?? item.exportValue ?? item.sellValue),
            rawPurchaseKwh: optNum(
              item.purchaseValue ?? item.buyValue ?? item.importValue
            ),
            rawConsumptionKwh: optNum(item.consumptionValue ?? item.useValue),
            externalCtInstalled: config.externalCtInstalled,
            invertCtDirection: config.invertCtDirection,
          });
          const savings = computeEnergySavingsInr(
            norm.generationKwh,
            norm.exportKwh,
            norm.importKwh,
            config.importTariffInr,
            config.exportTariffInr
          );
          yearlyTotalSum += norm.generationKwh;
          return {
            yearStr,
            gen: norm.generationKwh,
            exp: norm.exportKwh,
            imp: norm.importKwh,
            use: norm.consumptionKwh,
            savings,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      await runInBatches(yearlyOps, 12, (row) =>
        prisma.yearlySummary.upsert({
          where: { userId_year: { userId, year: row.yearStr } },
          update: {
            generationKwh: Number(row.gen.toFixed(2)),
            exportKwh: Number(row.exp.toFixed(2)),
            importKwh: Number(row.imp.toFixed(2)),
            consumptionKwh: Number(row.use.toFixed(2)),
            savingsInr: row.savings,
            source: "deye",
          },
          create: {
            userId,
            year: row.yearStr,
            generationKwh: Number(row.gen.toFixed(2)),
            exportKwh: Number(row.exp.toFixed(2)),
            importKwh: Number(row.imp.toFixed(2)),
            consumptionKwh: Number(row.use.toFixed(2)),
            savingsInr: row.savings,
            source: "deye",
          },
        })
      );
      syncedYears += yearlyOps.length;

      // 3b. Monthly history (granularity: 3) in <= 12-month chunks
      const monthChunks = buildMonthChunks(
        detectedStartDate.slice(0, 7),
        todayIst.slice(0, 7),
        12
      );
      for (const mChunk of monthChunks) {
        await sleep(150);
        const mResp = await postDeyeJson(
          `${baseUrl}/station/history`,
          {
            stationId: stationIdPayload,
            granularity: 3,
            startAt: mChunk.startAt,
            endAt: mChunk.endAt,
          },
          token
        );
        const monthlyOps = extractHistoryItems(mResp.json)
          .map((item) => {
            const year = Number(item.year ?? 0);
            const month = Number(item.month ?? 0);
            let ym = "";
            if (year && month) {
              ym = `${year}-${String(month).padStart(2, "0")}`;
            } else if (item.dateTime) {
              ym = getIstParts(new Date(Number(item.dateTime) * 1000), plantTz).dateStr.slice(0, 7);
            }
            if (!ym) return null;

            const norm = resolveHistoryEnergySummary({
              generationKwh: Number(item.generationValue ?? item.generation ?? 0),
              rawGridKwh: optNum(item.gridValue ?? item.exportValue ?? item.sellValue),
              rawPurchaseKwh: optNum(
                item.purchaseValue ?? item.buyValue ?? item.importValue
              ),
              rawConsumptionKwh: optNum(item.consumptionValue ?? item.useValue),
              externalCtInstalled: config.externalCtInstalled,
              invertCtDirection: config.invertCtDirection,
            });
            const savings = computeEnergySavingsInr(
              norm.generationKwh,
              norm.exportKwh,
              norm.importKwh,
              config.importTariffInr,
              config.exportTariffInr
            );
            return {
              ym,
              gen: norm.generationKwh,
              exp: norm.exportKwh,
              imp: norm.importKwh,
              use: norm.consumptionKwh,
              savings,
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);

        await runInBatches(monthlyOps, 12, (row) =>
          prisma.monthlySummary.upsert({
            where: { userId_yearMonth: { userId, yearMonth: row.ym } },
            update: {
              generationKwh: Number(row.gen.toFixed(2)),
              exportKwh: Number(row.exp.toFixed(2)),
              importKwh: Number(row.imp.toFixed(2)),
              consumptionKwh: Number(row.use.toFixed(2)),
              savingsInr: row.savings,
              source: "deye",
            },
            create: {
              userId,
              yearMonth: row.ym,
              generationKwh: Number(row.gen.toFixed(2)),
              exportKwh: Number(row.exp.toFixed(2)),
              importKwh: Number(row.imp.toFixed(2)),
              consumptionKwh: Number(row.use.toFixed(2)),
              savingsInr: row.savings,
              source: "deye",
            },
          })
        );
        syncedMonths += monthlyOps.length;
      }

      // 3c. Daily history (granularity: 2) sequentially in <= 30-day chunks from startDate -> today
      const dayChunks = buildDateChunks(detectedStartDate, todayIst, 30);
      for (const chunk of dayChunks) {
        await sleep(150);
        const dailyResp = await postDeyeJson(
          `${baseUrl}/station/history`,
          {
            stationId: stationIdPayload,
            granularity: 2,
            startAt: chunk.startAt,
            endAt: chunk.endAt,
          },
          token
        );

        const dailyOps = extractHistoryItems(dailyResp.json)
          .map((item) => {
            const year = Number(item.year ?? 0);
            const month = Number(item.month ?? 0);
            const day = Number(item.day ?? 0);
            let dateStr = "";
            if (year && month && day) {
              dateStr = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
            } else if (item.dateTime) {
              dateStr = getIstParts(new Date(Number(item.dateTime) * 1000), plantTz).dateStr;
            }
            if (!dateStr) return null;

            const norm = resolveHistoryEnergySummary({
              generationKwh: Number(item.generationValue ?? item.generation ?? 0),
              rawGridKwh: optNum(item.gridValue ?? item.exportValue ?? item.sellValue),
              rawPurchaseKwh: optNum(
                item.purchaseValue ?? item.buyValue ?? item.importValue
              ),
              rawConsumptionKwh: optNum(item.consumptionValue ?? item.useValue),
              externalCtInstalled: config.externalCtInstalled,
              invertCtDirection: config.invertCtDirection,
            });
            const savings = computeEnergySavingsInr(
              norm.generationKwh,
              norm.exportKwh,
              norm.importKwh,
              config.importTariffInr,
              config.exportTariffInr
            );
            return {
              dateStr,
              gen: norm.generationKwh,
              exp: norm.exportKwh,
              imp: norm.importKwh,
              use: norm.consumptionKwh,
              savings,
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);

        await runInBatches(dailyOps, 12, (row) =>
          prisma.dailySummary.upsert({
            where: { userId_date: { userId, date: row.dateStr } },
            update: {
              generationKwh: Number(row.gen.toFixed(2)),
              exportKwh: Number(row.exp.toFixed(2)),
              importKwh: Number(row.imp.toFixed(2)),
              consumptionKwh: Number(row.use.toFixed(2)),
              savingsInr: row.savings,
              isCompleted: row.dateStr < todayIst,
              source: "deye",
            },
            create: {
              userId,
              date: row.dateStr,
              generationKwh: Number(row.gen.toFixed(2)),
              exportKwh: Number(row.exp.toFixed(2)),
              importKwh: Number(row.imp.toFixed(2)),
              consumptionKwh: Number(row.use.toFixed(2)),
              savingsInr: row.savings,
              isCompleted: row.dateStr < todayIst,
              source: "deye",
            },
          })
        );
        syncedDays += dailyOps.length;
      }
    }

    // 4. Fetch alarms via /v1.0/device/alertList (<= 30-day window)
    if (config.inverterSn) {
      const endSec = Math.floor(Date.now() / 1000);
      const startSec = endSec - 29 * 86400;
      syncedAlerts = await syncDeyeAlertsWindow({
        userId,
        baseUrl,
        deviceSn: config.inverterSn,
        token,
        warningV: config.voltageWarning,
        thresholdV: config.voltageThreshold,
        startSec,
        endSec,
      });
    }

    // 5. Anchor lifetime total kWh from inverter device/latest & yearly totals
    const lifetimeAnchor = Number(
      Math.max(config.lifetimeTotalKwh, live.totalEnergyKwh, yearlyTotalSum).toFixed(2)
    );

    await prisma.plantConfig.update({
      where: { userId },
      data: {
        lastSyncedAt: new Date(),
        deyeLastError: null,
        plantStartDate: detectedStartDate ?? config.plantStartDate,
        lifetimeTotalKwh: lifetimeAnchor,
      },
    });

    return {
      success: true,
      message: options?.backfill
        ? `Synced ${syncedDays} days since ${detectedStartDate ?? "plant start"}.`
        : "Deye Cloud data synced successfully.",
      stationId: config.stationId,
      inverterSn: config.inverterSn,
      plantStartDate: detectedStartDate ?? config.plantStartDate,
      lifetimeTotalKwh: lifetimeAnchor,
      syncedPoints,
      syncedDays,
      syncedMonths,
      syncedYears,
      syncedAlerts,
    };
  } catch (err) {
    const translated = translateDeyeError(
      "NETWORK_ERROR",
      err instanceof Error ? err.message : "Sync failed",
      "sync"
    );
    await prisma.plantConfig.update({
      where: { userId },
      data: { deyeLastError: translated.title },
    });
    return {
      success: false,
      message: translated.title,
      translatedError: translated,
    };
  }
}

export interface LiveTelemetryPayload {
  ok: boolean;
  deyeConnected: boolean;
  cached: boolean;
  stale: boolean;
  timezone: string;
  localTime: string;
  dateStr: string;
  minuteKey: string;
  timeLabel: string;
  fetchedAtIso: string;
  lastReadingAtIso: string;
  inverterTime12h: string;
  lastSyncedLabel: string;
  powerFlow: {
    externalCtInstalled: boolean;
    generationPowerW: number;
    dcInputW: number;
    efficiencyPct: number;
    consumptionPowerW: number | null;
    exportPowerW: number;
    importPowerW: number;
    lastUpdated12h: string;
  };
  metrics: {
    externalCtInstalled: boolean;
    generationPowerW: number;
    dcInputW: number;
    gridPowerW: number;
    purchasePowerW: number;
    consumptionPowerW: number | null;
    todayKwh: number;
    totalEnergyKwh: number;
    gridVoltageV: number;
    gridCurrentA: number;
    voltageStatus: VoltageClassification;
    dcVoltageV: number;
    dcCurrentA: number;
    acVoltageV: number;
    acCurrentA: number;
    pv1VoltageV: number;
    pv1CurrentA: number;
    pv2VoltageV: number;
    pv2CurrentA: number;
    efficiencyPct: number;
    inverterTempC: number;
    gridFrequencyHz: number;
    loggerSignalPct: number;
    isGenerating: boolean;
    liveStatus: string;
    voltageThresholdV: number;
  };
}

const LIVE_CACHE_TTL_MS = 10_000;

interface LiveCacheState {
  fetchedAtMs: number;
  payload?: LiveTelemetryPayload;
  inFlight?: Promise<LiveTelemetryPayload>;
  lastReadingWriteKey?: string;
}

const globalForLiveCache = globalThis as unknown as {
  __sunIqLiveCacheByUser?: Map<string, LiveCacheState>;
};

export function clearLiveDeyeCache(userId: string): void {
  globalForLiveCache.__sunIqLiveCacheByUser?.delete(userId);
}

function getLiveCacheState(userId: string): LiveCacheState {
  if (!globalForLiveCache.__sunIqLiveCacheByUser) {
    globalForLiveCache.__sunIqLiveCacheByUser = new Map();
  }
  let state = globalForLiveCache.__sunIqLiveCacheByUser.get(userId);
  if (!state) {
    state = { fetchedAtMs: 0 };
    globalForLiveCache.__sunIqLiveCacheByUser.set(userId, state);
  }
  return state;
}

async function recordMinuteTelemetryLog(
  userId: string,
  live: ReturnType<typeof parseDeyeDeviceTelemetry>,
  dateStr: string,
  hour24: number,
  minute: number,
  plantTimezone?: string | null
) {
  const minuteKey = `${String(hour24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  const bucketTs = makeIstDate(dateStr, hour24, minute, 0, plantTimezone);

  await prisma.telemetryLog.upsert({
    where: {
      userId_dateStr_minuteKey: {
        userId,
        dateStr,
        minuteKey,
      },
    },
    update: {
      timestamp: bucketTs,
      generationPowerW: live.powerW,
      gridPowerW: live.exportPowerW,
      purchasePowerW: live.importPowerW,
      consumptionPowerW: live.consumptionPowerW,
      todayKwh: live.dayEnergyKwh,
      gridVoltageV: live.gridVoltageV,
      gridCurrentA: live.gridCurrentA,
      dcVoltageV: live.dcVoltageV,
      dcCurrentA: live.dcCurrentA,
    },
    create: {
      userId,
      dateStr,
      minuteKey,
      timestamp: bucketTs,
      generationPowerW: live.powerW,
      gridPowerW: live.exportPowerW,
      purchasePowerW: live.importPowerW,
      consumptionPowerW: live.consumptionPowerW,
      todayKwh: live.dayEnergyKwh,
      gridVoltageV: live.gridVoltageV,
      gridCurrentA: live.gridCurrentA,
      dcVoltageV: live.dcVoltageV,
      dcCurrentA: live.dcCurrentA,
    },
  });

  return { minuteKey, bucketTs };
}

function buildLivePayloadFromMetrics(params: {
  ok: boolean;
  deyeConnected: boolean;
  cached: boolean;
  stale: boolean;
  now: Date;
  inverterTs: Date;
  externalCtInstalled: boolean;
  powerW: number;
  dcInputW?: number;
  gridPowerW: number;
  purchasePowerW: number;
  consumptionPowerW: number;
  todayKwh: number;
  totalEnergyKwh: number;
  gridVoltageV: number;
  gridCurrentA: number;
  dcVoltageV: number;
  dcCurrentA: number;
  acVoltageV: number;
  acCurrentA: number;
  pv1VoltageV: number;
  pv1CurrentA: number;
  pv2VoltageV: number;
  pv2CurrentA: number;
  efficiencyPct: number;
  inverterTempC: number;
  gridFrequencyHz: number;
  loggerSignalPct: number;
  warningV: number;
  thresholdV: number;
  hasData: boolean;
  plantTimezone?: string | null;
  hasActiveTodayGeneration?: boolean;
}): LiveTelemetryPayload {
  const tz = resolvePlantTimezone(params.plantTimezone);
  const ist = getIstParts(params.now, tz);
  const minuteKey = `${String(ist.hour).padStart(2, "0")}:${String(ist.minute).padStart(2, "0")}`;
  const timeLabel = formatHourMinute12h(ist.hour, ist.minute);

  const resolvedDcInputW =
    params.dcInputW !== undefined && params.dcInputW >= 0
      ? Math.round(params.dcInputW)
      : Math.max(
          0,
          Math.round(
            params.pv1VoltageV * params.pv1CurrentA +
              params.pv2VoltageV * params.pv2CurrentA
          )
        );

  // Midnight Rollover, Unit Conversion & Status strictly via single source of truth
  const unified = computeUnifiedSolarMetrics({
    plantTimezone: tz,
    now: params.now,
    lastReadingTimestamp: params.inverterTs,
    powerW: params.powerW,
    dcInputW: resolvedDcInputW,
    todayKwh: params.todayKwh,
    targetKwh: 0,
    gridVoltageV: params.gridVoltageV,
    acVoltageV: params.acVoltageV,
    acCurrentA: params.acCurrentA,
    gridCurrentA: params.gridCurrentA,
    pvVoltageV: params.dcVoltageV,
    pvCurrentA: params.dcCurrentA,
    exportPowerW: params.gridPowerW,
    importPowerW: params.purchasePowerW,
    externalCtInstalled: params.externalCtInstalled,
    voltageThreshold: params.thresholdV,
    hasActiveTodayGeneration: params.hasActiveTodayGeneration,
    deyeConnected: params.deyeConnected,
    isOk: params.ok,
    isStale: params.stale,
    hasData: params.hasData,
  });

  const effectivePowerW = unified.powerW;
  const effectiveTodayKwh = unified.todayKwh;
  const isGenerating = effectivePowerW >= ACTIVE_GENERATION_THRESHOLD_W;
  const liveStatus = unified.status;

  const realEfficiencyPct = computeDcToAcEfficiencyPct(
    effectivePowerW,
    unified.dcInputW
  );

  const resolvedHomeLoadW = resolveStoredHomeLoadW({
    generationPowerW: effectivePowerW,
    exportPowerW: params.gridPowerW,
    importPowerW: params.purchasePowerW,
    consumptionPowerW: params.consumptionPowerW,
    externalCtInstalled: params.externalCtInstalled,
  });

  const resolvedGridPowerW = params.externalCtInstalled
    ? Math.round(params.gridPowerW)
    : effectivePowerW > 0
    ? params.gridPowerW > 0
      ? Math.round(params.gridPowerW)
      : Math.round(effectivePowerW)
    : 0;
  const resolvedPurchasePowerW = params.externalCtInstalled
    ? Math.round(params.purchasePowerW)
    : 0;

  return {
    ok: params.ok,
    deyeConnected: params.deyeConnected,
    cached: params.cached,
    stale: params.stale,
    timezone: tz,
    localTime: formatPlantIso(params.now, tz),
    dateStr: ist.dateStr,
    minuteKey,
    timeLabel,
    fetchedAtIso: params.now.toISOString(),
    lastReadingAtIso: Number.isNaN(params.inverterTs.getTime())
      ? params.now.toISOString()
      : params.inverterTs.toISOString(),
    inverterTime12h: params.hasData ? formatIstTime12h(params.inverterTs, tz) : "--:--",
    lastSyncedLabel: params.hasData ? formatIstDateTime12h(params.now, tz) : "Awaiting Sync",
    powerFlow: {
      externalCtInstalled: params.externalCtInstalled,
      generationPowerW: Math.round(effectivePowerW),
      dcInputW: unified.dcInputW,
      efficiencyPct: realEfficiencyPct,
      consumptionPowerW: resolvedHomeLoadW,
      exportPowerW: resolvedGridPowerW,
      importPowerW: resolvedPurchasePowerW,
      lastUpdated12h: params.hasData ? formatIstTime12h(params.inverterTs, tz) : "--:--",
    },
    metrics: {
      externalCtInstalled: params.externalCtInstalled,
      generationPowerW: Math.round(effectivePowerW),
      dcInputW: unified.dcInputW,
      gridPowerW: resolvedGridPowerW,
      purchasePowerW: resolvedPurchasePowerW,
      consumptionPowerW: resolvedHomeLoadW,
      todayKwh: effectiveTodayKwh,
      totalEnergyKwh: Number(params.totalEnergyKwh.toFixed(2)),
      gridVoltageV: Number(params.gridVoltageV.toFixed(1)),
      gridCurrentA: Number(params.gridCurrentA.toFixed(2)),
      voltageStatus: classifyVoltage(params.gridVoltageV, params.warningV, params.thresholdV),
      dcVoltageV: Number(params.dcVoltageV.toFixed(1)),
      dcCurrentA: Number(params.dcCurrentA.toFixed(2)),
      acVoltageV: Number(params.acVoltageV.toFixed(1)),
      acCurrentA: Number(params.acCurrentA.toFixed(2)),
      pv1VoltageV: Number(params.pv1VoltageV.toFixed(1)),
      pv1CurrentA: Number(params.pv1CurrentA.toFixed(2)),
      pv2VoltageV: Number(params.pv2VoltageV.toFixed(1)),
      pv2CurrentA: Number(params.pv2CurrentA.toFixed(2)),
      efficiencyPct: realEfficiencyPct,
      inverterTempC: Number(params.inverterTempC.toFixed(1)),
      gridFrequencyHz: Number(params.gridFrequencyHz.toFixed(2)),
      loggerSignalPct: Math.round(params.loggerSignalPct),
      isGenerating,
      liveStatus,
      voltageThresholdV: params.thresholdV,
    },
  };
}

async function buildFallbackLivePayload(
  userId: string,
  stale: boolean,
  configOverride?: PlantConfig
): Promise<LiveTelemetryPayload> {
  const resolvedConfig: PlantConfig =
    configOverride ??
    (await prisma.plantConfig.findUnique({ where: { userId } })) ??
    (await prisma.plantConfig.create({ data: { userId } }));
  const config = resolvedConfig;
  const plantTz = resolvePlantTimezone(config.plantTimezone);
  const ist = getIstParts(new Date(), plantTz);
  const [latestLog, latestReading, todaySummary] = await Promise.all([
    prisma.telemetryLog.findFirst({
      where: { userId, dateStr: ist.dateStr },
      orderBy: { minuteKey: "desc" },
    }),
    prisma.telemetryReading.findFirst({
      where: { userId },
      select: {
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
      },
      orderBy: { timestamp: "desc" },
    }),
    prisma.dailySummary.findUnique({ where: { userId_date: { userId, date: ist.dateStr } } }),
  ]);

  const useLog =
    latestLog &&
    (!latestReading || latestLog.timestamp.getTime() >= latestReading.timestamp.getTime());
  const hasData = Boolean(latestLog || latestReading);

  const pv1V = latestReading?.pv1VoltageV ?? 0;
  const pv1A = latestReading?.pv1CurrentA ?? 0;
  const pv2V = latestReading?.pv2VoltageV ?? 0;
  const pv2A = latestReading?.pv2CurrentA ?? 0;
  const dcInputFromStringsW = Math.round(pv1V * pv1A + pv2V * pv2A);

  return buildLivePayloadFromMetrics({
    ok: true,
    deyeConnected: Boolean(config.deyeAccessToken && config.stationId),
    cached: false,
    stale,
    now: new Date(),
    inverterTs: (useLog ? latestLog?.timestamp : latestReading?.timestamp) ?? new Date(),
    externalCtInstalled: config.externalCtInstalled,
    powerW: useLog ? latestLog!.generationPowerW : latestReading?.powerW ?? 0,
    dcInputW: dcInputFromStringsW,
    gridPowerW: useLog ? latestLog!.gridPowerW : latestReading?.exportPowerW ?? 0,
    purchasePowerW: useLog ? latestLog!.purchasePowerW : latestReading?.importPowerW ?? 0,
    consumptionPowerW: useLog
      ? latestLog!.consumptionPowerW
      : latestReading?.consumptionPowerW ?? 0,
    todayKwh:
      latestLog?.todayKwh ??
      todaySummary?.generationKwh ??
      latestReading?.dayEnergyKwh ??
      0,
    totalEnergyKwh: Math.max(config.lifetimeTotalKwh, latestReading?.totalEnergyKwh ?? 0),
    gridVoltageV: useLog ? latestLog!.gridVoltageV : latestReading?.gridVoltageV ?? 0,
    gridCurrentA: useLog ? latestLog!.gridCurrentA : latestReading?.gridCurrentA ?? 0,
    dcVoltageV: useLog ? latestLog!.dcVoltageV : latestReading?.dcVoltageV ?? 0,
    dcCurrentA: useLog ? latestLog!.dcCurrentA : latestReading?.dcCurrentA ?? 0,
    acVoltageV: latestReading?.acVoltageV ?? (useLog ? latestLog!.gridVoltageV : 0),
    acCurrentA: latestReading?.acCurrentA ?? (useLog ? latestLog!.gridCurrentA : 0),
    pv1VoltageV: latestReading?.pv1VoltageV ?? 0,
    pv1CurrentA: latestReading?.pv1CurrentA ?? 0,
    pv2VoltageV: latestReading?.pv2VoltageV ?? 0,
    pv2CurrentA: latestReading?.pv2CurrentA ?? 0,
    efficiencyPct: latestReading?.efficiencyPct ?? 0,
    inverterTempC: latestReading?.inverterTempC ?? 28,
    gridFrequencyHz: latestReading?.gridFrequencyHz ?? 50.0,
    loggerSignalPct: latestReading?.loggerSignalPct ?? 90,
    warningV: config.voltageWarning,
    thresholdV: config.voltageThreshold,
    hasData,
    plantTimezone: plantTz,
    hasActiveTodayGeneration: Boolean(
      (todaySummary && todaySummary.peakPowerW > 25) ||
        (latestLog && latestLog.generationPowerW > 25)
    ),
  });
}

export async function fetchLiveDeyeTelemetry(
  userId: string,
  options?: { bypassCache?: boolean; configOverride?: PlantConfig }
): Promise<LiveTelemetryPayload> {
  const cache = getLiveCacheState(userId);
  const nowMs = Date.now();

  const requestedTz = options?.configOverride?.plantTimezone
    ? resolvePlantTimezone(options.configOverride.plantTimezone)
    : null;
  if (
    !options?.bypassCache &&
    cache.payload &&
    (!requestedTz || cache.payload.timezone === requestedTz) &&
    nowMs - cache.fetchedAtMs < LIVE_CACHE_TTL_MS
  ) {
    return { ...cache.payload, cached: true };
  }

  if (cache.inFlight) {
    return cache.inFlight;
  }

  const run = async (): Promise<LiveTelemetryPayload> => {
    try {
      let tokenCheck = await ensureValidDeyeToken(userId, options?.configOverride);
      if (!tokenCheck.ok) {
        const fb = await buildFallbackLivePayload(userId, true, tokenCheck.config);
        cache.fetchedAtMs = Date.now();
        cache.payload = fb;
        return fb;
      }

      let { config, token } = tokenCheck;
      const { baseUrl } = resolveDeyeCredentials(config);

      if (!config.stationId || !config.inverterSn) {
        const stationResp = await postDeyeJson(
          `${baseUrl}/station/listWithDevice`,
          { page: 1, size: 20 },
          token
        );
        const discovered = extractStationAndDevices(stationResp.json);
        if (discovered) {
          let nextTz = discovered.stationTimezone ?? config.plantTimezone ?? null;
          if (!nextTz || (discovered.locationLat !== null && discovered.locationLng !== null)) {
            const lookedUp = await resolveTimezoneFromCoordinates(
              discovered.locationLat ?? config.latitude,
              discovered.locationLng ?? config.longitude
            );
            if (lookedUp) nextTz = lookedUp;
          }
          config = await prisma.plantConfig.update({
            where: { userId },
            data: {
              stationId: discovered.stationId ?? config.stationId,
              inverterSn: discovered.inverterSn ?? config.inverterSn,
              loggerSn: discovered.loggerSn ?? config.loggerSn,
              plantStartDate: discovered.startDate ?? config.plantStartDate,
              ...(discovered.locationLat !== null ? { latitude: discovered.locationLat } : {}),
              ...(discovered.locationLng !== null ? { longitude: discovered.locationLng } : {}),
              ...(nextTz ? { plantTimezone: nextTz } : {}),
            },
          });
        }
      }

      if (!config.stationId) {
        const fb = await buildFallbackLivePayload(userId, true, config);
        cache.fetchedAtMs = Date.now();
        cache.payload = fb;
        return fb;
      }

      const plantTz = resolvePlantTimezone(config.plantTimezone);
      const stationIdNum = Number(config.stationId);
      const stationIdPayload = Number.isNaN(stationIdNum) ? config.stationId : stationIdNum;
      const initialIstDate = getIstParts(new Date(), plantTz).dateStr;

      const fetchPair = async (tok: string) =>
        Promise.all([
          postDeyeJson(`${baseUrl}/station/latest`, { stationId: stationIdPayload }, tok),
          config.inverterSn
            ? postDeyeJson(
                `${baseUrl}/device/latest`,
                { deviceList: [config.inverterSn], deviceType: "INVERTER" },
                tok
              )
            : Promise.resolve({
                ok: true,
                status: 200,
                json: {} as Record<string, unknown>,
                rawText: "",
              }),
        ]);

      const [[initialStLatestResp, initialDevLatestResp], existingDay] = await Promise.all([
        fetchPair(token),
        prisma.dailySummary.findUnique({
          where: { userId_date: { userId, date: initialIstDate } },
        }),
      ]);

      let stLatestResp = initialStLatestResp;
      let devLatestResp = initialDevLatestResp;

      // Handle unexpected early token expiry from Deye Cloud by refreshing token once
      const tokenExpired =
        stLatestResp.status === 401 ||
        devLatestResp.status === 401 ||
        String(stLatestResp.json.code ?? "") === "2101018" ||
        String(devLatestResp.json.code ?? "") === "2101018";

      if (tokenExpired && config.deyeAccount && config.deyePasswordHash) {
        await prisma.plantConfig.update({
          where: { userId },
          data: { deyeAccessToken: null, deyeTokenExpiresAt: null },
        });
        tokenCheck = await ensureValidDeyeToken(userId);
        if (tokenCheck.ok) {
          token = tokenCheck.token;
          config = tokenCheck.config;
          [stLatestResp, devLatestResp] = await fetchPair(token);
        }
      }

      const stationOk = stLatestResp.ok && isDeyeSuccess(stLatestResp.json);
      const deviceOk = config.inverterSn
        ? devLatestResp.ok && isDeyeSuccess(devLatestResp.json)
        : false;

      if (!stationOk && !deviceOk) {
        const fb = await buildFallbackLivePayload(userId, true, config);
        cache.fetchedAtMs = Date.now();
        cache.payload = fb;
        return fb;
      }

      const { dcInputW: liveDcInputW, ...live } = parseDeyeDeviceTelemetry(
        devLatestResp.json,
        stLatestResp.json,
        {
          invertCtDirection: config.invertCtDirection,
          externalCtInstalled: config.externalCtInstalled,
        }
      );
      const now = new Date();
      const ist = getIstParts(now, plantTz);

      const hasActiveTodayGen = Boolean(
        (existingDay && existingDay.peakPowerW > 25) ||
          live.powerW > 25 ||
          liveDcInputW > 25
      );
      const standbyLive = evaluateMidnightStandbyReset({
        lastReadingTimestamp: live.timestamp,
        plantTimezone: plantTz,
        now,
        powerW: live.powerW,
        dcInputW: liveDcInputW,
        todayKwh: live.dayEnergyKwh,
        hasActiveTodayGeneration: hasActiveTodayGen,
      });
      const effectiveLivePowerW = standbyLive.powerW;
      const effectiveLiveDayKwh = standbyLive.todayKwh;

      // Update TelemetryReading when minute or primary metrics/grid balance change
      const roundedLiveTs = new Date(
        Math.floor(live.timestamp.getTime() / 60_000) * 60_000
      );
      const writeKey = `${roundedLiveTs.getTime()}_${effectiveLivePowerW}_${liveDcInputW}_${live.gridVoltageV}_${effectiveLiveDayKwh}_${live.exportPowerW}_${live.importPowerW}_${live.consumptionPowerW}_${plantTz}`;
      const dbUpdates: Promise<unknown>[] = [
        // Record clean 1-minute bucketed snapshot keyed by plantTimezone date + HH:mm in parallel with summary updates
        recordMinuteTelemetryLog(
          userId,
          { ...live, powerW: effectiveLivePowerW, dayEnergyKwh: effectiveLiveDayKwh, dcInputW: liveDcInputW },
          ist.dateStr,
          ist.hour,
          ist.minute,
          plantTz
        ),
      ];

      if (cache.lastReadingWriteKey !== writeKey) {
        cache.lastReadingWriteKey = writeKey;
        dbUpdates.push(
          prisma.telemetryReading.upsert({
            where: {
              userId_timestamp: {
                userId,
                timestamp: roundedLiveTs,
              },
            },
            update: {
              ...live,
              timestamp: roundedLiveTs,
              source: "deye",
            },
            create: {
              ...live,
              userId,
              timestamp: roundedLiveTs,
              source: "deye",
            },
          })
        );
      }

      if (
        live.gridVoltageV >= config.voltageWarning ||
        live.gridVoltageV > 253 ||
        (live.gridVoltageV <= 15 && live.powerW <= 30)
      ) {
        dbUpdates.push(
          detectAndStoreVoltageEvent({
            userId,
            timestamp: now,
            gridVoltageV: live.gridVoltageV,
            powerW: live.powerW,
            warningV: config.voltageWarning,
            thresholdV: config.voltageThreshold,
            latitude: config.latitude,
            longitude: config.longitude,
            plantTimezone: plantTz,
            source: "deye",
          })
        );
      }

      const devDataArrLive =
        ((devLatestResp.json.deviceDataList as Array<Record<string, unknown>> | undefined)?.[0]
          ?.dataList as Array<Record<string, unknown>> | undefined) ??
        (devLatestResp.json.dataList as Array<Record<string, unknown>> | undefined) ??
        [];
      const stDataLive =
        (stLatestResp.json.data as Record<string, unknown> | undefined) ??
        stLatestResp.json;
      const liveCounters = extractDailyEnergyCounters({
        devDataArr: devDataArrLive,
        stData: stDataLive,
        dayEnergyKwh: Math.max(effectiveLiveDayKwh, existingDay?.generationKwh ?? 0),
        liveExportPowerW: live.exportPowerW,
        liveImportPowerW: live.importPowerW,
        externalCtInstalled: config.externalCtInstalled,
        invertCtDirection: config.invertCtDirection,
        existingDay,
      });

      if (
        !standbyLive.isNightStandbyNewDay &&
        (!existingDay ||
          effectiveLiveDayKwh > existingDay.generationKwh ||
          effectiveLivePowerW > existingDay.peakPowerW ||
          live.gridVoltageV > existingDay.peakVoltageV ||
          (liveCounters.hasRealCounters &&
            (Math.abs(liveCounters.exportKwh - existingDay.exportKwh) >= 0.05 ||
              Math.abs(liveCounters.importKwh - existingDay.importKwh) >= 0.05)) ||
          (existingDay.exportKwh === 0 &&
            existingDay.importKwh > 0 &&
            live.exportPowerW > 0 &&
            live.importPowerW === 0))
      ) {
        const gen = Math.max(effectiveLiveDayKwh, existingDay?.generationKwh ?? 0);
        const exp = liveCounters.exportKwh;
        const imp = liveCounters.importKwh;
        const savings = computeEnergySavingsInr(
          gen,
          exp,
          imp,
          config.importTariffInr,
          config.exportTariffInr
        );
        dbUpdates.push(
          prisma.dailySummary.upsert({
            where: { userId_date: { userId, date: ist.dateStr } },
            update: {
              generationKwh: gen,
              exportKwh: exp,
              importKwh: imp,
              consumptionKwh: liveCounters.consumptionKwh,
              peakPowerW: Math.max(effectiveLivePowerW, existingDay?.peakPowerW ?? 0),
              peakVoltageV: Math.max(live.gridVoltageV, existingDay?.peakVoltageV ?? 0),
              savingsInr: Math.max(savings, existingDay?.savingsInr ?? 0),
            },
            create: {
              userId,
              date: ist.dateStr,
              generationKwh: gen,
              exportKwh: exp,
              importKwh: imp,
              consumptionKwh: liveCounters.consumptionKwh,
              peakPowerW: effectiveLivePowerW,
              peakVoltageV: live.gridVoltageV,
              savingsInr: savings,
              isCompleted: false,
              source: "deye",
            },
          })
        );
      }

      if (
        !config.lastSyncedAt ||
        now.getTime() - config.lastSyncedAt.getTime() > 60_000 ||
        live.totalEnergyKwh > config.lifetimeTotalKwh
      ) {
        dbUpdates.push(
          prisma.plantConfig.update({
            where: { userId },
            data: {
              lastSyncedAt: now,
              deyeLastError: null,
              lifetimeTotalKwh: Math.max(config.lifetimeTotalKwh, live.totalEnergyKwh),
            },
          })
        );
      }

      await Promise.all(dbUpdates);

      const payload = buildLivePayloadFromMetrics({
        ok: true,
        deyeConnected: true,
        cached: false,
        stale: false,
        now,
        inverterTs: live.timestamp,
        externalCtInstalled: config.externalCtInstalled,
        powerW: live.powerW,
        dcInputW: liveDcInputW,
        gridPowerW: live.exportPowerW,
        purchasePowerW: live.importPowerW,
        consumptionPowerW: live.consumptionPowerW,
        todayKwh: live.dayEnergyKwh,
        totalEnergyKwh: Math.max(config.lifetimeTotalKwh, live.totalEnergyKwh),
        gridVoltageV: live.gridVoltageV,
        gridCurrentA: live.gridCurrentA,
        dcVoltageV: live.dcVoltageV,
        dcCurrentA: live.dcCurrentA,
        acVoltageV: live.acVoltageV,
        acCurrentA: live.acCurrentA,
        pv1VoltageV: live.pv1VoltageV,
        pv1CurrentA: live.pv1CurrentA,
        pv2VoltageV: live.pv2VoltageV,
        pv2CurrentA: live.pv2CurrentA,
        efficiencyPct: live.efficiencyPct,
        inverterTempC: live.inverterTempC,
        gridFrequencyHz: live.gridFrequencyHz,
        loggerSignalPct: live.loggerSignalPct,
        warningV: config.voltageWarning,
        thresholdV: config.voltageThreshold,
        hasData: true,
        plantTimezone: plantTz,
        hasActiveTodayGeneration: hasActiveTodayGen,
      });

      cache.fetchedAtMs = Date.now();
      cache.payload = payload;
      return payload;
    } catch (err) {
      console.error("Live telemetry fetch error:", err);
      const fb = await buildFallbackLivePayload(userId, true);
      cache.fetchedAtMs = Date.now();
      cache.payload = fb;
      return fb;
    }
  };

  const promise = run().finally(() => {
    cache.inFlight = undefined;
  });
  cache.inFlight = promise;
  return promise;
}
