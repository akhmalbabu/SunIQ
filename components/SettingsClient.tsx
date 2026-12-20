"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Compass,
  Download,
  Globe,
  History,
  KeyRound,
  LogIn,
  LogOut,
  MapPin,
  Save,
  Search,
  Smartphone,
  User,
} from "lucide-react";
import { getPlantDateParts, resolvePlantTimezone } from "@/lib/timezone";
import { BrandLogo } from "@/components/BrandLogo";
import { PageLoader } from "@/components/PageLoader";
import { useAuth } from "@/components/AuthProvider";
import { usePwa } from "@/components/PwaManager";
import { PlainAlertCard } from "@/components/PlainAlertCard";
import {
  fetchWithClientCache,
  getClientCache,
  invalidateClientCache,
} from "@/lib/client-cache";

interface SettingsPayload {
  deyeBaseUrl: string;
  deyeAppId: string;
  hasDeyeAppSecret?: boolean;
  maskedDeyeAppSecret?: string;
  deyeAccount: string;
  deyeConnected: boolean;
  deyeLastError: string | null;
  stationId: string;
  inverterSn: string;
  loggerSn: string;
  plantStartDate: string | null;
  lifetimeTotalKwh: number;
  syncedDaysCount: number;
  plantName: string;
  capacityKw: number;
  latitude: number;
  longitude: number;
  plantTimezone?: string;
  tzAbbr?: string;
  localTime?: string;
  panelTilt: number;
  panelAzimuth: number;
  efficiencyCalFactor: number;
  hasGeminiKey: boolean;
  maskedGeminiKey: string;
  voltageNominal: number;
  voltageWarning: number;
  voltageThreshold: number;
  externalCtInstalled?: boolean;
  invertCtDirection?: boolean;
  billingResetDay: number;
  importTariffInr: number;
  exportTariffInr: number;
  fixedMonthlyChargeInr: number;
  carriedForwardUnits: number;
  installationCostInr: number;
  lastSyncedLabel: string;
}

const ROOF_PRESETS = [
  {
    id: "se",
    label: "North Raised → South-East (12° tilt, -15°)",
    tilt: 12,
    azimuth: -15,
  },
  {
    id: "south",
    label: "North Raised → Due South (12° tilt, 0°)",
    tilt: 12,
    azimuth: 0,
  },
  {
    id: "sw",
    label: "North Raised → South-West (12° tilt, +15°)",
    tilt: 12,
    azimuth: 15,
  },
  {
    id: "flat",
    label: "Flat Roof (2° tilt, 0°)",
    tilt: 2,
    azimuth: 0,
  },
];

function detectRoofPreset(tilt: number, azimuth: number): string {
  const found = ROOF_PRESETS.find(
    (p) => Math.abs(p.tilt - tilt) < 0.5 && Math.abs(p.azimuth - azimuth) < 0.5
  );
  return found ? found.id : "custom";
}

export default function SettingsPage() {
  const { user, signOut, refreshAuth } = useAuth();
  const userId = user?.id;
  const { openInstallModal, isStandalone, isInstalled } = usePwa();

  const cached = getClientCache<SettingsPayload>(userId, "settings");
  const dirtyRef = useRef(false);

  const [loading, setLoading] = useState(!cached);
  const [deyeBaseUrl, setDeyeBaseUrl] = useState(
    cached?.deyeBaseUrl || "https://india-developer.deyecloud.com/v1.0"
  );
  const [deyeAppId, setDeyeAppId] = useState(cached?.deyeAppId ?? "");
  const [deyeAppSecret, setDeyeAppSecret] = useState("");
  const [hasDeyeAppSecret, setHasDeyeAppSecret] = useState(
    Boolean(cached?.hasDeyeAppSecret)
  );
  const [maskedDeyeAppSecret, setMaskedDeyeAppSecret] = useState(
    cached?.maskedDeyeAppSecret || ""
  );
  const [deyeAccount, setDeyeAccount] = useState(cached?.deyeAccount ?? "");
  const [deyePassword, setDeyePassword] = useState("");
  const [showDeveloperKeys, setShowDeveloperKeys] = useState(false);

  const [deyeConnected, setDeyeConnected] = useState(
    Boolean(cached?.deyeConnected)
  );
  const [stationId, setStationId] = useState(cached?.stationId ?? "");
  const [inverterSn, setInverterSn] = useState(cached?.inverterSn ?? "");
  const [plantStartDate, setPlantStartDate] = useState<string | null>(
    cached?.plantStartDate ?? null
  );
  const [lifetimeTotalKwh, setLifetimeTotalKwh] = useState(
    cached?.lifetimeTotalKwh ?? 0
  );
  const [syncedDaysCount, setSyncedDaysCount] = useState(
    cached?.syncedDaysCount ?? 0
  );
  const [lastSyncedLabel, setLastSyncedLabel] = useState(
    cached?.lastSyncedLabel || "Awaiting Sync"
  );

  const [plantName, setPlantName] = useState(cached?.plantName || "My Solar Plant");
  const [capacityKw, setCapacityKw] = useState(
    cached ? String(cached.capacityKw) : "5.0"
  );
  const [latitude, setLatitude] = useState(
    cached ? String(cached.latitude) : "10.9647324"
  );
  const [longitude, setLongitude] = useState(
    cached ? String(cached.longitude) : "75.9924238"
  );
  const [plantTimezone, setPlantTimezone] = useState(
    cached?.plantTimezone || resolvePlantTimezone()
  );
  const [cityQuery, setCityQuery] = useState("");
  const [cityResults, setCityResults] = useState<
    Array<{
      id: number;
      displayLabel: string;
      latitude: number;
      longitude: number;
      timezone: string;
    }>
  >([]);
  const [citySearching, setCitySearching] = useState(false);
  const [panelTilt, setPanelTilt] = useState(
    cached ? String(cached.panelTilt) : "12"
  );
  const [panelAzimuth, setPanelAzimuth] = useState(
    cached ? String(cached.panelAzimuth) : "-15"
  );
  const [roofPreset, setRoofPreset] = useState(
    cached ? detectRoofPreset(cached.panelTilt, cached.panelAzimuth) : "se"
  );

  const [voltageWarning, setVoltageWarning] = useState(
    cached ? String(cached.voltageWarning) : "258"
  );
  const [voltageThreshold, setVoltageThreshold] = useState(
    cached ? String(cached.voltageThreshold) : "264"
  );
  const [externalCtInstalled, setExternalCtInstalled] = useState<boolean>(
    Boolean(cached?.externalCtInstalled)
  );
  const [invertCtDirection, setInvertCtDirection] = useState<boolean>(
    Boolean(cached?.invertCtDirection)
  );
  const [billingResetDay, setBillingResetDay] = useState(
    cached ? String(cached.billingResetDay) : "3"
  );
  const [importTariffInr, setImportTariffInr] = useState(
    cached ? String(cached.importTariffInr) : "6.5"
  );
  const [exportTariffInr, setExportTariffInr] = useState(
    cached ? String(cached.exportTariffInr) : "3.2"
  );
  const [fixedMonthlyChargeInr, setFixedMonthlyChargeInr] = useState(
    cached ? String(cached.fixedMonthlyChargeInr) : "150"
  );
  const [carriedForwardUnits, setCarriedForwardUnits] = useState(
    cached ? String(cached.carriedForwardUnits ?? 0) : "0"
  );
  const [installationCostInr, setInstallationCostInr] = useState(
    cached ? String(cached.installationCostInr) : "320000"
  );
  const [geminiApiKey, setGeminiApiKey] = useState("");
  const [hasGeminiKey, setHasGeminiKey] = useState(Boolean(cached?.hasGeminiKey));
  const [maskedGeminiKey, setMaskedGeminiKey] = useState(
    cached?.maskedGeminiKey || ""
  );
  const [geminiSaveNotice, setGeminiSaveNotice] = useState<string | null>(null);

  const [loginBusy, setLoginBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    type: "success" | "error";
    title: string;
    explanation?: string;
    tip?: string;
    rawCode?: string;
    rawDetails?: string;
  } | null>(null);

  const loadSettings = useCallback(
    async (opts?: { forceApply?: boolean }) => {
      try {
        const s = await fetchWithClientCache<SettingsPayload | null>(
          userId,
          "settings",
          async () => {
            const res = await fetch("/api/settings", { cache: "no-store" });
            if (!res.ok) return null;
            return (await res.json()) as SettingsPayload;
          }
        );
        if (!s) return;

        setDeyeConnected(Boolean(s.deyeConnected));
        setHasDeyeAppSecret(Boolean(s.hasDeyeAppSecret));
        setMaskedDeyeAppSecret(s.maskedDeyeAppSecret || "");
        setStationId(s.stationId);
        setInverterSn(s.inverterSn);
        setPlantStartDate(s.plantStartDate);
        setLifetimeTotalKwh(s.lifetimeTotalKwh);
        setSyncedDaysCount(s.syncedDaysCount);
        setLastSyncedLabel(s.lastSyncedLabel);
        setHasGeminiKey(Boolean(s.hasGeminiKey));
        setMaskedGeminiKey(s.maskedGeminiKey || "");

        if (opts?.forceApply || !dirtyRef.current) {
          setDeyeBaseUrl(s.deyeBaseUrl);
          setDeyeAppId(s.deyeAppId);
          setDeyeAppSecret("");
          setDeyeAccount(s.deyeAccount);
          setPlantName(s.plantName);
          setCapacityKw(String(s.capacityKw));
          setLatitude(String(s.latitude));
          setLongitude(String(s.longitude));
          if (s.plantTimezone) setPlantTimezone(s.plantTimezone);
          setPanelTilt(String(s.panelTilt));
          setPanelAzimuth(String(s.panelAzimuth));
          setRoofPreset(detectRoofPreset(s.panelTilt, s.panelAzimuth));
          setVoltageWarning(String(s.voltageWarning));
          setVoltageThreshold(String(s.voltageThreshold));
          setExternalCtInstalled(Boolean(s.externalCtInstalled));
          setInvertCtDirection(Boolean(s.invertCtDirection));
          setBillingResetDay(String(s.billingResetDay));
          setImportTariffInr(String(s.importTariffInr));
          setExportTariffInr(String(s.exportTariffInr));
          setFixedMonthlyChargeInr(String(s.fixedMonthlyChargeInr));
          setCarriedForwardUnits(String(s.carriedForwardUnits ?? 0));
          setInstallationCostInr(String(s.installationCostInr));
          setGeminiApiKey("");
        }
      } finally {
        setLoading(false);
      }
    },
    [userId]
  );

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const invalidateRelatedCaches = () => {
    invalidateClientCache(userId, "dashboard:");
    invalidateClientCache(userId, "billing:");
    invalidateClientCache(userId, "weather:");
    invalidateClientCache(userId, "analysis:");
    invalidateClientCache(userId, "hourly-reports:");
    invalidateClientCache(userId, "alerts");
    invalidateClientCache(userId, "settings");
  };

  const handleDeyeLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginBusy(true);
    setStatusBanner(null);

    try {
      const res = await fetch("/api/deye/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseUrl: deyeBaseUrl,
          appId: deyeAppId,
          ...(deyeAppSecret.trim() ? { appSecret: deyeAppSecret.trim() } : {}),
          account: deyeAccount,
          password: deyePassword,
        }),
      });

      const json = (await res.json()) as {
        success: boolean;
        message: string;
        translatedError?: {
          title: string;
          explanation: string;
          tip: string;
          rawCode?: string;
          rawDetails?: string;
        };
      };

      if (json.success) {
        dirtyRef.current = false;
        setDeyePassword("");
        setStatusBanner({ type: "success", title: json.message });
        invalidateRelatedCaches();
        await Promise.all([loadSettings({ forceApply: true }), refreshAuth()]);
      } else {
        setStatusBanner({
          type: "error",
          title: json.translatedError?.title || json.message || "Deye sign-in failed",
          explanation: json.translatedError?.explanation,
          tip: json.translatedError?.tip,
          rawCode: json.translatedError?.rawCode,
          rawDetails: json.translatedError?.rawDetails,
        });
      }
    } catch {
      setStatusBanner({
        type: "error",
        title: "Network error during Deye sign-in.",
        explanation: "Could not connect to server.",
        tip: "Check internet and retry.",
      });
    } finally {
      setLoginBusy(false);
    }
  };

  const handleSyncPastData = async () => {
    setSyncBusy(true);
    setStatusBanner(null);
    try {
      const res = await fetch("/api/deye/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ backfill: true }),
      });
      const json = (await res.json()) as {
        success: boolean;
        message: string;
        plantStartDate?: string | null;
        lifetimeTotalKwh?: number;
        syncedDays?: number;
        syncedMonths?: number;
        syncedYears?: number;
        translatedError?: {
          title: string;
          explanation: string;
          tip: string;
          rawCode?: string;
          rawDetails?: string;
        };
      };

      if (json.success) {
        const startLabel = json.plantStartDate || plantStartDate || "start";
        setStatusBanner({
          type: "success",
          title: `Synced ${json.syncedDays ?? 0} days since ${startLabel} (${Math.round(json.lifetimeTotalKwh ?? 0).toLocaleString("en-IN")} kWh lifetime).`,
        });
        invalidateRelatedCaches();
        await loadSettings({ forceApply: true });
      } else {
        setStatusBanner({
          type: "error",
          title: json.translatedError?.title || json.message,
          explanation: json.translatedError?.explanation,
          tip: json.translatedError?.tip,
          rawCode: json.translatedError?.rawCode,
          rawDetails: json.translatedError?.rawDetails,
        });
      }
    } finally {
      setSyncBusy(false);
    }
  };

  const handleRoofChange = (presetId: string) => {
    setRoofPreset(presetId);
    const found = ROOF_PRESETS.find((p) => p.id === presetId);
    if (found) {
      setPanelTilt(String(found.tilt));
      setPanelAzimuth(String(found.azimuth));
    }
  };

  const handleCitySearch = async () => {
    const q = cityQuery.trim();
    if (q.length < 2) return;
    setCitySearching(true);
    try {
      const res = await fetch(
        `/api/location/search?q=${encodeURIComponent(q)}`,
        { cache: "no-store" }
      );
      if (res.ok) {
        const json = (await res.json()) as {
          results?: Array<{
            id: number;
            displayLabel: string;
            latitude: number;
            longitude: number;
            timezone: string;
          }>;
        };
        setCityResults(json.results ?? []);
      }
    } finally {
      setCitySearching(false);
    }
  };

  const handleSelectCity = (item: {
    displayLabel: string;
    latitude: number;
    longitude: number;
    timezone: string;
  }) => {
    dirtyRef.current = true;
    setLatitude(String(item.latitude));
    setLongitude(String(item.longitude));
    setPlantTimezone(item.timezone);
    setCityQuery(item.displayLabel);
    setCityResults([]);
  };

  const handleSavePlantSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveBusy(true);
    setStatusBanner(null);
    setGeminiSaveNotice(null);

    const submittedKey = geminiApiKey.trim();

    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deyeBaseUrl,
          deyeAppId,
          ...(deyeAppSecret.trim() ? { deyeAppSecret: deyeAppSecret.trim() } : {}),
          plantName,
          capacityKw: Number(capacityKw),
          latitude: Number(latitude),
          longitude: Number(longitude),
          plantTimezone: plantTimezone.trim() || undefined,
          panelTilt: Number(panelTilt),
          panelAzimuth: Number(panelAzimuth),
          voltageWarning: Number(voltageWarning),
          voltageThreshold: Number(voltageThreshold),
          externalCtInstalled,
          invertCtDirection,
          billingResetDay: Number(billingResetDay),
          importTariffInr: Number(importTariffInr),
          exportTariffInr: Number(exportTariffInr),
          fixedMonthlyChargeInr: Number(fixedMonthlyChargeInr),
          carriedForwardUnits: Number(carriedForwardUnits),
          installationCostInr: Number(installationCostInr),
          ...(submittedKey ? { geminiApiKey: submittedKey } : {}),
        }),
      });

      const json = (await res.json()) as {
        success?: boolean;
        plantTimezone?: string;
        hasGeminiKey?: boolean;
        maskedGeminiKey?: string;
        error?: string;
      };

      if (res.ok && json.success) {
        dirtyRef.current = false;
        if (json.plantTimezone) setPlantTimezone(json.plantTimezone);
        setHasGeminiKey(Boolean(json.hasGeminiKey));
        setMaskedGeminiKey(json.maskedGeminiKey || "");
        setGeminiApiKey("");

        if (submittedKey) {
          setGeminiSaveNotice(`Gemini API Key Saved (${json.maskedGeminiKey || "active"}).`);
        }

        setStatusBanner({
          type: "success",
          title: submittedKey
            ? `Settings & Gemini API Key saved (${json.maskedGeminiKey || "active"}).`
            : "Settings saved.",
        });
        invalidateRelatedCaches();
        await Promise.all([loadSettings({ forceApply: true }), refreshAuth()]);
      } else {
        setStatusBanner({
          type: "error",
          title: json.error || "Unable to save settings.",
        });
      }
    } finally {
      setSaveBusy(false);
    }
  };

  if (loading) {
    return <PageLoader cards={3} />;
  }

  return (
    <div className="space-y-4">
      <h1 className="text-base sm:text-lg font-semibold tracking-tight text-slate-900 dark:text-zinc-50">
        Settings
      </h1>

      {/* 0. Account & Sign Out */}
      <section className="rounded-2xl liquid-card p-3.5 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-emerald-600 dark:text-emerald-400 shrink-0">
            <User className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 dark:text-zinc-50 truncate">
              {user?.name || "Account"}
            </div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 truncate">
              {user?.email || ""}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void signOut()}
          className="liquid-press inline-flex items-center gap-1.5 rounded-xl liquid-subcard px-3.5 py-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 shrink-0"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign Out</span>
        </button>
      </section>

      {statusBanner &&
        (statusBanner.type === "success" ? (
          <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 flex items-center gap-2.5 text-xs font-medium text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>{statusBanner.title}</span>
          </div>
        ) : (
          <PlainAlertCard
            title={statusBanner.title}
            explanation={statusBanner.explanation || "Check input values and retry."}
            tip={statusBanner.tip || "Verify Deye login credentials."}
            severity="warning"
            rawCode={statusBanner.rawCode}
            rawDetails={statusBanner.rawDetails}
          />
        ))}

      {/* 1. Deye Cloud India */}
      <section className="rounded-2xl liquid-card p-3.5 sm:p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandLogo variant="icon" size="sm" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-50">
                Deye Cloud India
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate tabular-nums">
                {deyeConnected
                  ? `Station ${stationId} · SN ${inverterSn} · ${syncedDaysCount}d · ${Math.round(lifetimeTotalKwh).toLocaleString("en-IN")} kWh · ${lastSyncedLabel}`
                  : "Sign in to sync live inverter data"}
              </p>
            </div>
          </div>
        </div>

        <form
          onSubmit={handleDeyeLogin}
          onChangeCapture={() => {
            dirtyRef.current = true;
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Email or Mobile (+91)
              </label>
              <input
                type="text"
                value={deyeAccount}
                onChange={(e) => setDeyeAccount(e.target.value)}
                placeholder="email@example.com"
                className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Password
              </label>
              <input
                type="password"
                value={deyePassword}
                onChange={(e) => setDeyePassword(e.target.value)}
                placeholder="Deye password"
                className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs"
                required
              />
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowDeveloperKeys((v) => !v)}
              className="text-[11px] font-medium text-slate-500 hover:text-slate-700 dark:text-zinc-400"
            >
              {showDeveloperKeys ? "Hide API Keys" : "API Keys"}
            </button>
            {showDeveloperKeys && (
              <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-xl liquid-subcard p-3">
                <div>
                  <label className="block text-[10px] font-medium text-slate-500 mb-1">
                    Base URL
                  </label>
                  <input
                    type="text"
                    value={deyeBaseUrl}
                    onChange={(e) => setDeyeBaseUrl(e.target.value)}
                    className="w-full rounded-lg liquid-subcard px-2.5 py-1.5 text-[11px] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-slate-500 mb-1">
                    App ID
                  </label>
                  <input
                    type="text"
                    value={deyeAppId}
                    onChange={(e) => setDeyeAppId(e.target.value)}
                    className="w-full rounded-lg liquid-subcard px-2.5 py-1.5 text-[11px] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-slate-500 mb-1">
                    App Secret {hasDeyeAppSecret && maskedDeyeAppSecret ? `(${maskedDeyeAppSecret})` : ""}
                  </label>
                  <input
                    type="password"
                    autoComplete="off"
                    value={deyeAppSecret}
                    onChange={(e) => setDeyeAppSecret(e.target.value)}
                    placeholder={hasDeyeAppSecret ? "Saved — enter to replace" : "Enter App Secret"}
                    className="w-full rounded-lg liquid-subcard px-2.5 py-1.5 text-[11px] font-mono"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="submit"
              disabled={loginBusy}
              className="liquid-press inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-medium px-3.5 py-2"
            >
              <LogIn className="h-3.5 w-3.5" />
              {loginBusy ? "Signing In..." : "Login & Sync"}
            </button>

            <button
              type="button"
              onClick={handleSyncPastData}
              disabled={syncBusy || !deyeConnected}
              className="liquid-press inline-flex items-center gap-1.5 rounded-xl liquid-subcard disabled:opacity-50 text-slate-700 dark:text-zinc-200 text-xs font-medium px-3.5 py-2"
            >
              <History className={`h-3.5 w-3.5 text-emerald-600 ${syncBusy ? "animate-spin" : ""}`} />
              {syncBusy ? "Syncing..." : "Sync All History (Since Start)"}
            </button>
          </div>
        </form>
      </section>

      {/* 2 & 3. Grid Thresholds, Plant Profile, KSEB Billing & Gemini AI */}
      <form
        onSubmit={handleSavePlantSettings}
        onChangeCapture={() => {
          dirtyRef.current = true;
        }}
        className="space-y-4"
      >
        <section className="rounded-2xl liquid-card p-3.5 sm:p-5 space-y-3.5">
          <div className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-emerald-600" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-50">
              Grid Over-Voltage &amp; Plant Settings
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Roof / Panel Direction
              </label>
              <select
                value={roofPreset}
                onChange={(e) => handleRoofChange(e.target.value)}
                className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs"
              >
                {ROOF_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
                <option value="custom">Custom Tilt &amp; Azimuth</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                  Tilt (°)
                </label>
                <input
                  type="number"
                  step="0.5"
                  value={panelTilt}
                  onChange={(e) => {
                    setPanelTilt(e.target.value);
                    setRoofPreset("custom");
                  }}
                  className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                  Azimuth (°)
                </label>
                <input
                  type="number"
                  step="1"
                  value={panelAzimuth}
                  onChange={(e) => {
                    setPanelAzimuth(e.target.value);
                    setRoofPreset("custom");
                  }}
                  className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Plant Name
              </label>
              <input
                type="text"
                value={plantName}
                onChange={(e) => setPlantName(e.target.value)}
                className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Capacity (kW)
              </label>
              <input
                type="number"
                step="0.1"
                value={capacityKw}
                onChange={(e) => setCapacityKw(e.target.value)}
                className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Latitude
              </label>
              <input
                type="number"
                step="0.0000001"
                value={latitude}
                onChange={(e) => setLatitude(e.target.value)}
                className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Longitude
              </label>
              <input
                type="number"
                step="0.0000001"
                value={longitude}
                onChange={(e) => setLongitude(e.target.value)}
                className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Warning (V)
              </label>
              <input
                type="number"
                step="0.5"
                value={voltageWarning}
                onChange={(e) => setVoltageWarning(e.target.value)}
                className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Trip Limit (V)
              </label>
              <input
                type="number"
                step="0.5"
                value={voltageThreshold}
                onChange={(e) => setVoltageThreshold(e.target.value)}
                className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
              />
            </div>
          </div>

          {/* City Search & Dynamic Plant Timezone */}
          <div className="rounded-xl liquid-subcard p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-zinc-100">
                <Globe className="h-3.5 w-3.5 text-emerald-600" />
                <span>Plant Location &amp; Timezone Engine</span>
              </div>
              {(() => {
                const p = getPlantDateParts(new Date(), plantTimezone);
                return (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                    {p.timezone} ({p.tzAbbr}) · {p.dateStr} {p.time12h}
                  </span>
                );
              })()}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
              <div className="sm:col-span-2 relative">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-400 mb-1">
                  Search City Worldwide (auto-sets coordinates &amp; timezone)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={cityQuery}
                    onChange={(e) => setCityQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleCitySearch();
                      }
                    }}
                    placeholder="e.g. Kochi, Dubai, London, New York..."
                    className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCitySearch()}
                    disabled={citySearching}
                    className="liquid-press inline-flex items-center gap-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-medium px-3 py-2 shrink-0"
                  >
                    <Search className="h-3.5 w-3.5" />
                    <span>{citySearching ? "..." : "Find"}</span>
                  </button>
                </div>

                {cityResults.length > 0 && (
                  <div className="mt-1.5 rounded-xl border border-slate-200/70 dark:border-white/10 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-xl shadow-lg overflow-hidden divide-y divide-slate-200/50 dark:divide-white/5">
                    {cityResults.map((item) => (
                      <button
                        key={`${item.id}-${item.latitude}-${item.longitude}`}
                        type="button"
                        onClick={() => handleSelectCity(item)}
                        className="w-full text-left px-3 py-2 hover:bg-emerald-500/10 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="flex items-center gap-1.5 font-medium text-slate-800 dark:text-zinc-100 truncate">
                          <MapPin className="h-3 w-3 text-emerald-600 shrink-0" />
                          <span className="truncate">{item.displayLabel}</span>
                        </span>
                        <span className="text-[10px] font-mono text-emerald-700 dark:text-emerald-300 shrink-0">
                          {item.timezone}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-400 mb-1">
                  IANA Timezone
                </label>
                <input
                  type="text"
                  value={plantTimezone}
                  onChange={(e) => setPlantTimezone(e.target.value)}
                  placeholder="Auto (e.g. Asia/Kolkata)"
                  className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <label className="flex items-center justify-between gap-3 rounded-xl liquid-subcard px-3 py-2.5 cursor-pointer select-none">
              <div className="min-w-0">
                <span className="block text-xs font-medium text-slate-700 dark:text-zinc-200">
                  External CT Sensor Installed
                </span>
                <span className="block text-[10px] text-slate-500 dark:text-zinc-400">
                  Off: Pure Solar DC &amp; Inverter AC telemetry (never guesses Home Load)
                </span>
              </div>
              <input
                type="checkbox"
                checked={externalCtInstalled}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setExternalCtInstalled(e.target.checked);
                }}
                className="h-4 w-4 rounded accent-emerald-600 cursor-pointer shrink-0"
              />
            </label>

            {externalCtInstalled && (
              <label className="flex items-center justify-between gap-3 rounded-xl liquid-subcard px-3 py-2.5 cursor-pointer select-none">
                <span className="text-xs font-medium text-slate-700 dark:text-zinc-200">
                  Invert CT / Grid Direction
                </span>
                <input
                  type="checkbox"
                  checked={invertCtDirection}
                  onChange={(e) => {
                    dirtyRef.current = true;
                    setInvertCtDirection(e.target.checked);
                  }}
                  className="h-4 w-4 rounded accent-emerald-600 cursor-pointer shrink-0"
                />
              </label>
            )}
          </div>
        </section>

        <section className="rounded-2xl liquid-card p-3.5 sm:p-5 space-y-3.5">
          <div className="flex items-center gap-2">
            <Save className="h-4 w-4 text-emerald-600" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-50">
              KSEB Billing &amp; Tariff Settings
            </h2>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Reset Day
              </label>
              <input
                type="number"
                min="1"
                max="28"
                value={billingResetDay}
                onChange={(e) => setBillingResetDay(e.target.value)}
                className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Import (₹/kWh)
              </label>
              <input
                type="number"
                step="0.05"
                min="0"
                value={importTariffInr}
                onChange={(e) => setImportTariffInr(e.target.value)}
                className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Export (₹/kWh)
              </label>
              <input
                type="number"
                step="0.05"
                min="0"
                value={exportTariffInr}
                onChange={(e) => setExportTariffInr(e.target.value)}
                className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Fixed (₹/mo)
              </label>
              <input
                type="number"
                step="5"
                min="0"
                value={fixedMonthlyChargeInr}
                onChange={(e) => setFixedMonthlyChargeInr(e.target.value)}
                className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Banked (kWh)
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={carriedForwardUnits}
                onChange={(e) => setCarriedForwardUnits(e.target.value)}
                className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Install Cost (₹)
              </label>
              <input
                type="number"
                step="1000"
                min="0"
                value={installationCostInr}
                onChange={(e) => setInstallationCostInr(e.target.value)}
                className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-2 pt-0.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div className="sm:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-zinc-300">
                    <KeyRound className="h-3.5 w-3.5 text-emerald-600" />
                    GEMINI_API_KEY
                  </label>

                  {hasGeminiKey && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                      <CheckCircle2 className="h-3 w-3" />
                      Saved {maskedGeminiKey ? `(${maskedGeminiKey})` : ""}
                    </span>
                  )}
                </div>

                <input
                  type="password"
                  autoComplete="off"
                  value={geminiApiKey}
                  onChange={(e) => setGeminiApiKey(e.target.value)}
                  placeholder={
                    hasGeminiKey ? `Saved (${maskedGeminiKey})` : "AIzaSy..."
                  }
                  className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs font-mono"
                />
              </div>

              <button
                type="submit"
                disabled={saveBusy}
                className="liquid-press inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-medium px-4 py-2"
              >
                <Save className="h-3.5 w-3.5" />
                {saveBusy ? "Saving..." : "Save Configuration"}
              </button>
            </div>

            {geminiSaveNotice && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{geminiSaveNotice}</span>
              </div>
            )}
          </div>
        </section>
      </form>

      {/* 4. Install App (PWA) */}
      <section className="rounded-2xl liquid-card p-3.5 sm:p-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2 text-emerald-600 shrink-0">
            <Smartphone className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-50 truncate">
              Install App
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
              {isStandalone
                ? "Standalone mode active"
                : isInstalled
                ? "Added to Home Screen"
                : "Add to Android / iOS Home Screen"}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={openInstallModal}
          className="liquid-press inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium px-3.5 py-2 shrink-0"
        >
          <Download className="h-3.5 w-3.5" />
          Install
        </button>
      </section>
    </div>
  );
}
