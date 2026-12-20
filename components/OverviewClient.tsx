"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Calendar,
  ChevronDown,
  ChevronUp,
  Cpu,
  RefreshCw,
  Sun,
  Wifi,
  Zap,
} from "lucide-react";
import { MetricCard } from "@/components/MetricCard";
import {
  CombinedChartPoint,
  CombinedSolarChart,
} from "@/components/CombinedSolarChart";
import { SolarHome3DCard } from "@/components/SolarHome3DCard";
import type { PanelLayoutSyncStatus } from "@/components/Solar3DSettingsSection";
import { LightningSafetyBanner } from "@/components/LightningSafetyBanner";
import { PanelCleaningPill } from "@/components/PanelCleaningPill";
import { AutonomousHourlyReportSection } from "@/components/AutonomousHourlyReportSection";
import { PageLoader } from "@/components/PageLoader";
import { useLiveTelemetry } from "@/components/LiveTelemetryProvider";
import { useAuth } from "@/components/AuthProvider";
import {
  fetchWithClientCache,
  getClientCache,
  invalidateClientCache,
  setClientCache,
} from "@/lib/client-cache";
import { mergeLivePointChronological } from "@/lib/live-chart-merge";
import { roundTo, wattsToKw } from "@/lib/solarCalculations";
import {
  PanelLayoutPreferences,
  loadStoredPanelLayoutPrefs,
  sanitizePanelLayoutPrefs,
  saveStoredPanelLayoutPrefs,
} from "@/lib/solar-3d-config";
import type { ShadowProfilerResult } from "@/lib/shadow-profiler";
import { getIstParts, shiftIstDate } from "@/lib/time";
import type { SunWindowBounds } from "@/lib/sun-astronomy";
import type { WeatherStormAlert } from "@/lib/weather-service";
import type { PanelCleaningStatus } from "@/lib/smart-features";

interface DashboardSummary {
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
  solarProgress: number;
  timezone: string;
  localDate: string;
  localTime: string;
}

interface DashboardSnapshot {
  powerFlow: {
    externalCtInstalled?: boolean;
    generationPowerW: number;
    dcInputW?: number;
    efficiencyPct?: number;
    consumptionPowerW: number | null;
    exportPowerW: number;
    importPowerW: number;
    lastUpdated12h: string;
  };
  navigation: {
    selectedDate: string;
    todayDate: string;
    isToday: boolean;
    selectedDateLabel: string;
    timezone?: string;
    tzAbbr?: string;
    localTime?: string;
  };
  config: {
    plantName: string;
    capacityKw: number;
    deyeConnected: boolean;
    latitude?: number;
    longitude?: number;
    plantTimezone?: string;
    panelLayoutConfig?: PanelLayoutPreferences;
    voltageNominal: number;
    voltageWarning: number;
    voltageThreshold: number;
    externalCtInstalled?: boolean;
    stationId: string | null;
    inverterSn: string | null;
    lastSyncedLabel: string;
  };
  weather?: {
    location?: {
      latitude?: number;
      longitude?: number;
    };
    todayAvgCloudCoverPct?: number;
    todayHourly?: Array<{
      hour: number;
      cloudCoverPct: number;
      irradianceWm2: number;
      predictedPowerW: number;
      tempC: number;
    }>;
    todaySunWindow?: Partial<SunWindowBounds> & {
      sunriseIso?: string;
      sunsetIso?: string;
      sunrise12h?: string;
      sunset12h?: string;
      sunriseMinute?: number;
      sunsetMinute?: number;
      startHour?: number;
      endHour?: number;
    };
    stormAlert?: WeatherStormAlert;
  };
  shadowProfile?: ShadowProfilerResult;
  panelCleaning?: PanelCleaningStatus;
  hourlyAiStatus?: {
    currentHourSlot: number;
    startHour: number;
    endHour: number;
    hasCurrentHourReport: boolean;
  };
  overview: {
    row1: {
      externalCtInstalled?: boolean;
      livePowerW: number;
      dcInputW?: number;
      efficiencyPct?: number;
      liveStatus: string;
      hasLiveReading: boolean;
      isGenerating: boolean;
      dayEnergyKwh: number;
      todayPeakPowerW: number;
      todayPredictedKwh: number;
      todayPeakWindow12h: string;
    };
    summary?: DashboardSummary;
    row2: {
      gridVoltageV: number;
      gridCurrentA: number;
      voltageStatus: {
        level: "normal" | "warning" | "overvoltage";
        textColorClass: string;
      };
      todayPeakVoltageV: number;
      dcVoltageV: number;
      dcCurrentA: number;
      acVoltageV: number;
      acCurrentA: number;
    };
    row3: {
      thisMonthProductionKwh: number;
      thisMonthPredictedKwh: number;
      selectedMonthLabel: string;
    };
    chartSeries: CombinedChartPoint[];
    technicalDetails: {
      pv1VoltageV: number;
      pv1CurrentA: number;
      pv2VoltageV: number;
      pv2CurrentA: number;
      efficiencyPct: number;
      inverterTempC: number;
      gridFrequencyHz: number;
      loggerSignalPct: number;
      lastReadingTime12h: string;
    };
  };
}

export default function OverviewClient() {
  const { user } = useAuth();
  const userId = user?.id;
  const { liveData, refreshLive } = useLiveTelemetry();

  const initialSavedDate = getClientCache<string>(userId, "ui:overview:date");
  const initialCachedSnapshot = getClientCache<DashboardSnapshot>(
    userId,
    `dashboard:${initialSavedDate ?? "today"}`
  );

  const [data, setData] = useState<DashboardSnapshot | null>(
    initialCachedSnapshot
  );
  const selectedDateRef = useRef<string | null>(
    initialSavedDate ?? initialCachedSnapshot?.navigation.selectedDate ?? null
  );
  const triggeredAiHoursRef = useRef<Set<string>>(new Set());
  const [loading, setLoading] = useState(!initialCachedSnapshot);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dateBusy, setDateBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [panelPrefs, setPanelPrefs] = useState<PanelLayoutPreferences>(() => {
    if (initialCachedSnapshot?.config?.panelLayoutConfig) {
      return sanitizePanelLayoutPrefs(
        initialCachedSnapshot.config.panelLayoutConfig
      );
    }
    return loadStoredPanelLayoutPrefs(userId);
  });
  const [layoutSyncStatus, setLayoutSyncStatus] =
    useState<PanelLayoutSyncStatus>("synced");
  const layoutRevisionRef = useRef(0);
  const pendingLayoutRef = useRef(false);
  const saveLayoutTimerRef = useRef<number | null>(null);
  const panelPrefsRef = useRef(panelPrefs);
  useEffect(() => {
    panelPrefsRef.current = panelPrefs;
  }, [panelPrefs]);

  const activePlantTz: string | undefined =
    data?.config?.plantTimezone ??
    data?.navigation?.timezone ??
    initialCachedSnapshot?.config?.plantTimezone ??
    initialCachedSnapshot?.navigation?.timezone ??
    undefined;

  const [liveParts, setLiveParts] = useState(() =>
    getIstParts(new Date(), activePlantTz)
  );
  useEffect(() => {
    const tick = () => setLiveParts(getIstParts(new Date(), activePlantTz));
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, [activePlantTz]);

  const persistPanelLayoutToServer = useCallback(
    async (prefsToSave: PanelLayoutPreferences, rev: number) => {
      if (!userId) return;
      const sanitized = sanitizePanelLayoutPrefs(prefsToSave);
      setLayoutSyncStatus("saving");
      try {
        const res = await fetch("/api/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ panelLayoutConfig: sanitized }),
        });
        if (!res.ok) {
          if (rev === layoutRevisionRef.current) setLayoutSyncStatus("error");
          return;
        }
        const json = (await res.json()) as {
          panelLayoutConfig?: PanelLayoutPreferences;
        };
        const confirmed = json.panelLayoutConfig
          ? sanitizePanelLayoutPrefs(json.panelLayoutConfig)
          : sanitized;
        if (rev === layoutRevisionRef.current) {
          pendingLayoutRef.current = false;
          saveStoredPanelLayoutPrefs(confirmed, userId);
          setPanelPrefs(confirmed);
          setLayoutSyncStatus("synced");
          setData((prev) =>
            prev
              ? { ...prev, config: { ...prev.config, panelLayoutConfig: confirmed } }
              : prev
          );
          invalidateClientCache(userId, "settings");
        }
      } catch {
        if (rev === layoutRevisionRef.current) setLayoutSyncStatus("error");
      }
    },
    [userId]
  );

  const handleUpdatePanelLayout = useCallback(
    (next: PanelLayoutPreferences) => {
      const sanitized = sanitizePanelLayoutPrefs(next);
      setPanelPrefs(sanitized);
      saveStoredPanelLayoutPrefs(sanitized, userId);
      pendingLayoutRef.current = true;
      const rev = ++layoutRevisionRef.current;
      setLayoutSyncStatus("saving");
      if (saveLayoutTimerRef.current) {
        window.clearTimeout(saveLayoutTimerRef.current);
      }
      saveLayoutTimerRef.current = window.setTimeout(() => {
        void persistPanelLayoutToServer(sanitized, rev);
      }, 650);
    },
    [userId, persistPanelLayoutToServer]
  );

  const handleSavePanelLayoutNow = useCallback(() => {
    if (saveLayoutTimerRef.current) {
      window.clearTimeout(saveLayoutTimerRef.current);
      saveLayoutTimerRef.current = null;
    }
    const rev = ++layoutRevisionRef.current;
    pendingLayoutRef.current = true;
    void persistPanelLayoutToServer(panelPrefsRef.current, rev);
  }, [persistPanelLayoutToServer]);

  useEffect(() => {
    return () => {
      if (saveLayoutTimerRef.current) {
        window.clearTimeout(saveLayoutTimerRef.current);
      }
    };
  }, []);

  const fetchDashboard = useCallback(
    async (opts?: {
      targetDate?: string | null;
      forceRefresh?: boolean;
      isDateSwitch?: boolean;
    }) => {
      try {
        setLoadError(null);
        const dt = opts?.targetDate ?? selectedDateRef.current;
        const cacheKey = `dashboard:${dt ?? "today"}`;
        const cached = !opts?.forceRefresh
          ? getClientCache<DashboardSnapshot>(userId, cacheKey)
          : null;
        if (cached && opts?.isDateSwitch) {
          setData(cached);
        }

        if (opts?.forceRefresh) setRefreshing(true);
        else if (opts?.isDateSwitch && !cached) setDateBusy(true);

        const params = new URLSearchParams();
        if (dt) params.set("date", dt);
        if (opts?.forceRefresh) params.set("refresh", "1");

        const query = params.toString();
        const url = query ? `/api/dashboard?${query}` : "/api/dashboard";

        const json = await fetchWithClientCache<DashboardSnapshot | null>(
          userId,
          cacheKey,
          async () => {
            const res = await fetch(url, { cache: "no-store" });
            if (!res.ok) return null;
            return (await res.json()) as DashboardSnapshot;
          },
          { force: Boolean(opts?.forceRefresh) }
        );

        if (json) {
          setData(json);
          selectedDateRef.current = json.navigation.selectedDate;
          setClientCache(userId, "ui:overview:date", json.navigation.selectedDate);
          if (json.config?.panelLayoutConfig && !pendingLayoutRef.current) {
            const dbPrefs = sanitizePanelLayoutPrefs(json.config.panelLayoutConfig);
            setPanelPrefs(dbPrefs);
            saveStoredPanelLayoutPrefs(dbPrefs, userId);
          }
        } else if (!data && !cached) {
          setLoadError("Unable to load solar telemetry right now.");
        }
      } catch {
        if (!data) {
          setLoadError("Network error while loading solar data.");
        }
      } finally {
        setLoading(false);
        setDateBusy(false);
        setRefreshing(false);
      }
    },
    [userId, data]
  );

  useEffect(() => {
    void fetchDashboard();
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchDashboard();
      }
    }, 60_000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // Background auto-trigger for Hourly AI during plant daylight hours
  useEffect(() => {
    if (!data || !data.navigation.isToday || !data.hourlyAiStatus) return;
    const { currentHourSlot, startHour, endHour, hasCurrentHourReport } =
      data.hourlyAiStatus;

    const nowPlant = getIstParts(new Date(), activePlantTz);
    if (
      nowPlant.dateStr !== data.navigation.todayDate ||
      nowPlant.hour !== currentHourSlot
    ) {
      return;
    }

    if (
      hasCurrentHourReport ||
      currentHourSlot < startHour ||
      currentHourSlot >= endHour
    ) {
      return;
    }

    const dedupKey = `${userId || "anon"}:${data.navigation.todayDate}:${currentHourSlot}`;
    if (triggeredAiHoursRef.current.has(dedupKey)) return;

    try {
      const storageKey = `suniq_ai_auto_${dedupKey}`;
      if (window.sessionStorage.getItem(storageKey) === "1") {
        triggeredAiHoursRef.current.add(dedupKey);
        return;
      }
      window.sessionStorage.setItem(storageKey, "1");
    } catch {
      // Ignore storage access errors
    }
    triggeredAiHoursRef.current.add(dedupKey);

    let cancelled = false;
    void fetch("/api/cron/hourly-ai", { method: "GET", cache: "no-store" })
      .then((res) => {
        if (!cancelled && res.ok) {
          invalidateClientCache(userId, "hourly-reports:");
          invalidateClientCache(userId, "dashboard:");
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [data, userId, activePlantTz]);

  const handleStepDay = (deltaDays: number) => {
    if (!data) return;
    const nextDate = shiftIstDate(data.navigation.selectedDate, deltaDays);
    if (nextDate > data.navigation.todayDate) return;
    selectedDateRef.current = nextDate;
    setClientCache(userId, "ui:overview:date", nextDate);
    void fetchDashboard({ targetDate: nextDate, isDateSwitch: true });
  };

  const handleManualSync = async () => {
    await Promise.all([
      fetchDashboard({ forceRefresh: true }),
      refreshLive(),
    ]);
  };

  if (loading && !data) {
    return <PageLoader cards={6} />;
  }

  if (!data) {
    return (
      <div className="rounded-xl liquid-card p-8 text-center space-y-3">
        <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
          {loadError || "No solar plant data available yet."}
        </p>
        <button
          type="button"
          onClick={() => void handleManualSync()}
          className="liquid-press inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium px-4 py-2"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      </div>
    );
  }

  const { navigation, config, overview } = data;
  const { row1, row2, row3, technicalDetails } = overview;
  const isToday = navigation.isToday;
  const liveOverlay = isToday && liveData && liveData.ok ? liveData : null;

  // Compute display figures directly from unified telemetry
  const powerW = liveOverlay
    ? liveOverlay.metrics.generationPowerW
    : row1.livePowerW;
  const solarKw = wattsToKw(powerW);
  const dcInputW = liveOverlay
    ? liveOverlay.metrics.dcInputW
    : row1.dcInputW ?? 0;
  const effPct = liveOverlay
    ? liveOverlay.metrics.efficiencyPct
    : row1.efficiencyPct ?? technicalDetails.efficiencyPct;

  const todayKwh = isToday
    ? roundTo(
        liveOverlay ? liveOverlay.metrics.todayKwh : overview.summary?.todayKwh ?? row1.dayEnergyKwh,
        2
      )
    : roundTo(row1.dayEnergyKwh, 2);
  const targetKwh = roundTo(
    overview.summary?.targetKwh ?? row1.todayPredictedKwh,
    2
  );
  const yieldPct =
    targetKwh > 0 ? Math.min(100, Math.round((todayKwh / targetKwh) * 100)) : 0;

  const acVoltage = roundTo(
    liveOverlay ? liveOverlay.metrics.gridVoltageV : overview.summary?.acVoltage ?? row2.gridVoltageV,
    1
  );
  const acCurrent = roundTo(
    liveOverlay
      ? liveOverlay.metrics.acCurrentA > 0
        ? liveOverlay.metrics.acCurrentA
        : liveOverlay.metrics.gridCurrentA
      : overview.summary?.acCurrent ?? row2.acCurrentA,
    2
  );
  const pvVoltage = roundTo(
    liveOverlay ? liveOverlay.metrics.dcVoltageV : overview.summary?.pvVoltage ?? row2.dcVoltageV,
    1
  );
  const pvCurrent = roundTo(
    liveOverlay ? liveOverlay.metrics.dcCurrentA : overview.summary?.pvCurrent ?? row2.dcCurrentA,
    2
  );
  const voltageLimit = roundTo(
    overview.summary?.voltageLimit ?? config.voltageThreshold,
    1
  );
  const isVoltageAlert = acVoltage > 0 && acVoltage >= voltageLimit;

  const monthProgressPct =
    row3.thisMonthPredictedKwh > 0
      ? Math.min(
          100,
          Math.round(
            (row3.thisMonthProductionKwh / row3.thisMonthPredictedKwh) * 100
          )
        )
      : 0;

  const isGenerating = powerW >= 25;
  const isStale = Boolean(liveOverlay?.stale);
  const displayStatus = isVoltageAlert
    ? "Alert"
    : isStale
    ? "Stale"
    : liveOverlay
    ? liveOverlay.metrics.liveStatus
    : row1.liveStatus;

  const plantParts = liveParts;

  const chartSeries =
    isToday && liveOverlay && liveOverlay.dateStr === navigation.selectedDate
      ? mergeLivePointChronological(
          overview.chartSeries,
          liveOverlay.minuteKey,
          data.weather?.todaySunWindow?.startHour
            ? data.weather.todaySunWindow.startHour * 60
            : 360,
          data.weather?.todaySunWindow?.endHour
            ? data.weather.todaySunWindow.endHour * 60
            : 1140,
          () => ({
            timeKey: liveOverlay.minuteKey,
            timeLabel: liveOverlay.timeLabel,
            actualPowerW: liveOverlay.metrics.generationPowerW,
            predictedPowerW: 0,
            gridVoltageV: liveOverlay.metrics.gridVoltageV,
            voltageThresholdV: voltageLimit,
          }),
          (existing) => ({
            ...existing,
            actualPowerW: liveOverlay.metrics.generationPowerW,
            gridVoltageV: liveOverlay.metrics.gridVoltageV,
          })
        )
      : overview.chartSeries;

  const exportPowerW = liveOverlay
    ? liveOverlay.powerFlow.exportPowerW
    : data.powerFlow.exportPowerW;
  const importPowerW = liveOverlay
    ? liveOverlay.powerFlow.importPowerW
    : data.powerFlow.importPowerW;
  const consumptionPowerW = liveOverlay
    ? liveOverlay.powerFlow.consumptionPowerW
    : data.powerFlow.consumptionPowerW;

  return (
    <div className="space-y-5">
      {/* 1. Clean Top Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-50 truncate">
            {config.plantName}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
            {config.capacityKw.toFixed(1)} kWp · Last synced{" "}
            {liveOverlay ? liveOverlay.lastSyncedLabel : config.lastSyncedLabel}
            {isStale ? " · Showing last known reading" : ""}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex items-center rounded-lg liquid-subcard p-0.5">
            <button
              type="button"
              onClick={() => handleStepDay(-1)}
              disabled={dateBusy}
              aria-label="Previous day"
              className="liquid-press rounded-md p-1.5 text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white disabled:opacity-40"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
            <span className="px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 tabular-nums whitespace-nowrap">
              {dateBusy ? "Loading..." : navigation.selectedDateLabel}
            </span>
            <button
              type="button"
              onClick={() => handleStepDay(1)}
              disabled={isToday || dateBusy}
              aria-label="Next day"
              className="liquid-press rounded-md p-1.5 text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white disabled:opacity-35"
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleManualSync()}
            disabled={refreshing}
            className="liquid-press inline-flex items-center gap-1.5 rounded-lg liquid-subcard px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-emerald-500 ${refreshing ? "animate-spin" : ""}`}
            />
            <span className="hidden sm:inline">
              {refreshing ? "Syncing" : "Sync"}
            </span>
          </button>
        </div>
      </div>

      {/* Transient Alert / Maintenance Banners */}
      <LightningSafetyBanner stormAlert={data.weather?.stormAlert} />

      {data.panelCleaning && (
        <PanelCleaningPill
          status={data.panelCleaning}
          plantTimezone={activePlantTz}
          onCleaned={() => void fetchDashboard({ forceRefresh: true })}
        />
      )}

      {/* 2. Primary KPI Overview (6 concise cards, zero duplicates) */}
      <section aria-label="Primary Solar Metrics">
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 items-stretch">
          {/* KPI 1: Live Solar Power */}
          <MetricCard
            label="Live Solar Power"
            mobileLabel="Solar Power"
            value={`${solarKw.toFixed(2)} kW`}
            badgeText={displayStatus}
            badgeTone={
              isVoltageAlert
                ? "red"
                : isStale
                ? "amber"
                : isGenerating
                ? "emerald"
                : "neutral"
            }
            valueToneClass={
              isGenerating
                ? "text-amber-600 dark:text-amber-400"
                : "text-slate-900 dark:text-slate-50"
            }
            statusLine={
              effPct > 0
                ? `${effPct.toFixed(1)}% eff · Peak ${(row1.todayPeakPowerW / 1000).toFixed(2)} kW`
                : `Peak ${(row1.todayPeakPowerW / 1000).toFixed(2)} kW`
            }
            icon={<Sun className="h-3.5 w-3.5 text-amber-500" />}
          />

          {/* KPI 2: Today's Yield vs Target */}
          <MetricCard
            label={isToday ? "Today's Yield" : "Day Yield"}
            value={`${todayKwh.toFixed(2)} kWh`}
            badgeText={targetKwh > 0 ? `${yieldPct}%` : undefined}
            badgeTone={yieldPct >= 80 ? "emerald" : "amber"}
            progressPct={targetKwh > 0 ? yieldPct : null}
            progressTone="amber"
            statusLine={
              targetKwh > 0
                ? `Target ${targetKwh.toFixed(2)} kWh`
                : navigation.selectedDate
            }
            icon={<Zap className="h-3.5 w-3.5 text-amber-500" />}
          />

          {/* KPI 3: Grid Voltage & Current (links to detailed Grid Health page) */}
          <Link href="/over-voltage" className="block h-full min-w-0">
            <MetricCard
              label="Grid Voltage & Current"
              mobileLabel="Grid V & A"
              value={
                acVoltage > 0
                  ? `${acVoltage.toFixed(1)} V · ${acCurrent.toFixed(2)} A`
                  : "--"
              }
              badgeText={isVoltageAlert ? "ALERT" : "NORMAL"}
              badgeTone={isVoltageAlert ? "red" : "emerald"}
              valueToneClass={
                isVoltageAlert
                  ? "text-red-600 dark:text-red-400"
                  : "text-emerald-600 dark:text-emerald-400"
              }
              statusLine={`Limit ${voltageLimit.toFixed(1)} V · Peak ${row2.todayPeakVoltageV.toFixed(1)} V`}
              icon={
                <Activity
                  className={`h-3.5 w-3.5 ${
                    isVoltageAlert ? "text-red-500" : "text-emerald-500"
                  }`}
                />
              }
              className="hover:border-slate-400/40 dark:hover:border-slate-600/60 transition-colors"
            />
          </Link>

          {/* KPI 4: PV DC Input */}
          <MetricCard
            label="PV DC Input"
            value={
              pvVoltage > 0 || pvCurrent > 0
                ? `${pvVoltage.toFixed(1)} V · ${pvCurrent.toFixed(2)} A`
                : "0.0 V · 0.00 A"
            }
            badgeText={dcInputW > 20 ? "ACTIVE" : "STANDBY"}
            badgeTone={dcInputW > 20 ? "amber" : "neutral"}
            valueToneClass={
              dcInputW > 20
                ? "text-amber-600 dark:text-amber-400"
                : "text-slate-700 dark:text-slate-300"
            }
            statusLine={`DC Input ${wattsToKw(dcInputW).toFixed(2)} kW`}
            icon={<Zap className="h-3.5 w-3.5 text-amber-500" />}
          />

          {/* KPI 5: Monthly Generation */}
          <MetricCard
            label="Monthly Yield"
            value={`${row3.thisMonthProductionKwh.toFixed(1)} kWh`}
            badgeText={row3.thisMonthPredictedKwh > 0 ? `${monthProgressPct}%` : undefined}
            badgeTone="emerald"
            progressPct={row3.thisMonthPredictedKwh > 0 ? monthProgressPct : null}
            progressTone="emerald"
            statusLine={
              row3.thisMonthPredictedKwh > 0
                ? `${row3.selectedMonthLabel} · Target ${row3.thisMonthPredictedKwh.toFixed(0)} kWh`
                : row3.selectedMonthLabel
            }
            icon={<Calendar className="h-3.5 w-3.5 text-emerald-500" />}
          />

          {/* KPI 6: Peak Sun Window */}
          <MetricCard
            label="Peak Sun Window"
            mobileLabel="Peak Window"
            value={row1.todayPeakWindow12h || "--"}
            statusLine={
              data.weather?.todaySunWindow?.sunrise12h &&
              data.weather?.todaySunWindow?.sunset12h
                ? `Sun ${data.weather.todaySunWindow.sunrise12h} – ${data.weather.todaySunWindow.sunset12h}`
                : `${plantParts.timezone}`
            }
            icon={<Sun className="h-3.5 w-3.5 text-amber-500" />}
          />
        </div>
      </section>

      {/* 3. Box-Free Interactive 3D Home Solar Simulation & Live Voltage Paths */}
      <SolarHome3DCard
        externalCtInstalled={Boolean(
          config.externalCtInstalled ?? row1.externalCtInstalled
        )}
        generationPowerW={powerW}
        dcInputW={dcInputW}
        efficiencyPct={effPct}
        consumptionPowerW={consumptionPowerW}
        exportPowerW={exportPowerW}
        importPowerW={importPowerW}
        pvVoltageV={pvVoltage}
        pvCurrentA={pvCurrent}
        acCurrentA={acCurrent}
        gridStatusLabel={displayStatus}
        latitude={config.latitude ?? data.weather?.location?.latitude}
        longitude={config.longitude ?? data.weather?.location?.longitude}
        plantTimezone={activePlantTz}
        timezoneLabel={navigation.tzAbbr ?? plantParts.tzAbbr}
        capacityKw={config.capacityKw}
        dayEnergyKwh={todayKwh}
        gridVoltageV={acVoltage}
        voltageNominalV={config.voltageNominal}
        voltageWarningV={config.voltageWarning}
        voltageThresholdV={voltageLimit}
        isVoltageAlert={isVoltageAlert}
        cloudCoverPct={data.weather?.todayAvgCloudCoverPct}
        sunriseIso={data.weather?.todaySunWindow?.sunriseIso}
        sunsetIso={data.weather?.todaySunWindow?.sunsetIso}
        hourlyWeather={data.weather?.todayHourly}
        liveParts={liveParts}
        panelPrefs={panelPrefs}
        layoutSyncStatus={layoutSyncStatus}
        shadowProfile={data.shadowProfile}
        onUpdatePanelLayout={handleUpdatePanelLayout}
        onSavePanelLayoutNow={handleSavePanelLayoutNow}
      />

      {/* 4. Solar Generation & Grid Voltage Chart */}
      <CombinedSolarChart
        data={chartSeries}
        voltageThresholdV={voltageLimit}
        capacityKw={config.capacityKw}
      />

      {/* 5. Autonomous Hourly Report */}
      <AutonomousHourlyReportSection />

      {/* 6. Secondary Inverter Details (clean, no raw JSON dumps) */}
      <section className="rounded-xl liquid-card overflow-hidden">
        <button
          type="button"
          onClick={() => setDetailsOpen((v) => !v)}
          className="liquid-press w-full px-4 sm:px-5 py-3.5 flex items-center justify-between text-left"
        >
          <span className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <Cpu className="h-4 w-4 text-slate-400" />
            Inverter Details
          </span>
          {detailsOpen ? (
            <ChevronUp className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {detailsOpen && (
          <div className="border-t border-[var(--suniq-border)] p-4 sm:p-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div className="rounded-lg liquid-subcard p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                PV String 1
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums">
                {technicalDetails.pv1VoltageV.toFixed(1)} V ·{" "}
                {technicalDetails.pv1CurrentA.toFixed(2)} A
              </div>
            </div>
            <div className="rounded-lg liquid-subcard p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                PV String 2
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums">
                {technicalDetails.pv2VoltageV.toFixed(1)} V ·{" "}
                {technicalDetails.pv2CurrentA.toFixed(2)} A
              </div>
            </div>
            <div className="rounded-lg liquid-subcard p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Efficiency
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                {effPct > 0 ? `${effPct.toFixed(1)}%` : "--"}
              </div>
            </div>
            <div className="rounded-lg liquid-subcard p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Temperature
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums">
                {technicalDetails.inverterTempC.toFixed(1)} °C
              </div>
            </div>
            <div className="rounded-lg liquid-subcard p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Grid Frequency
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums">
                {technicalDetails.gridFrequencyHz.toFixed(2)} Hz
              </div>
            </div>
            <div className="rounded-lg liquid-subcard p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <Wifi className="h-3 w-3" /> Signal
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums">
                {technicalDetails.loggerSignalPct}%
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
