"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Calendar,
  ChevronDown,
  ChevronUp,
  CloudSun,
  Cpu,
  IndianRupee,
  RefreshCw,
  Sun,
  TrendingUp,
  Wifi,
  Zap,
} from "lucide-react";
import { MetricCard } from "@/components/MetricCard";
import { PageLoader } from "@/components/PageLoader";
import { PowerFlowCard } from "@/components/PowerFlowCard";
import {
  Solar3DSettingsSection,
  type PanelLayoutSyncStatus,
} from "@/components/Solar3DSettingsSection";
import { AnalysisSection } from "@/components/AnalysisSection";
import { EnvironmentalBenefitsSection } from "@/components/EnvironmentalBenefitsSection";
import { SmartApplianceAdvisorCard } from "@/components/SmartApplianceAdvisorCard";
import { PanelCleaningPill } from "@/components/PanelCleaningPill";
import { LightningSafetyBanner } from "@/components/LightningSafetyBanner";
import {
  CombinedChartPoint,
  CombinedSolarChart,
} from "@/components/CombinedSolarChart";
import { useLiveTelemetry } from "@/components/LiveTelemetryProvider";
import { useAuth } from "@/components/AuthProvider";
import {
  fetchWithClientCache,
  getClientCache,
  invalidateClientCache,
  setClientCache,
} from "@/lib/client-cache";
import { mergeLivePointChronological } from "@/lib/live-chart-merge";
import {
  PanelLayoutPreferences,
  loadStoredPanelLayoutPrefs,
  sanitizePanelLayoutPrefs,
  saveStoredPanelLayoutPrefs,
} from "@/lib/solar-3d-config";
import {
  calculateSolarPosition,
  dateStrToDayOfYear,
  dayOfYearToDateStr,
  resolvePlantCoordinates,
  resolveSunWindow,
  type SunWindowBounds,
} from "@/lib/sun-astronomy";
import type { PanelCleaningStatus } from "@/lib/smart-features";
import type { ShadowProfilerResult } from "@/lib/shadow-profiler";
import type {
  HourlySolarWeather,
  WeatherStormAlert,
} from "@/lib/weather-service";
import { getIstParts, shiftIstDate } from "@/lib/time";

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
  environmental: {
    lifetimeTotalKwh: number;
    co2AvoidedKg: number;
    treesPlanted: number;
    coalSavedKg: number;
  };
  navigation: {
    selectedDate: string;
    todayDate: string;
    isToday: boolean;
    selectedDateLabel: string;
    plantStartDate: string | null;
    totalSyncedDays: number;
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
    efficiencyCalFactor: number;
    voltageWarning: number;
    voltageThreshold: number;
    externalCtInstalled?: boolean;
    stationId: string | null;
    inverterSn: string | null;
    loggerSn: string | null;
    plantStartDate: string | null;
    lifetimeTotalKwh: number;
    lastSyncedLabel: string;
  };
  weather?: {
    location?: {
      latitude?: number;
      longitude?: number;
    };
    todayAvgCloudCoverPct?: number;
    todaySunWindow?: Partial<SunWindowBounds> & {
      sunriseIso?: string;
      sunsetIso?: string;
      startHour?: number;
      endHour?: number;
    };
    stormAlert?: WeatherStormAlert;
    todayHourly?: HourlySolarWeather[];
  };
  panelCleaning?: PanelCleaningStatus;
  shadowProfile?: ShadowProfilerResult;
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
      homeLoadW?: number | null;
      liveStatus: string;
      hasLiveReading?: boolean;
      isGenerating: boolean;
      dayEnergyKwh: number;
      todayPeakPowerW: number;
      todayPredictedKwh: number;
      todayAvgCloudCoverPct: number;
      todayPeakWindow12h: string;
    };
    row2: {
      gridVoltageV: number;
      gridCurrentA: number;
      voltageStatus: {
        level: "normal" | "warning" | "overvoltage";
        label: string;
        shortLabel: string;
        textColorClass: string;
      };
      todayPeakVoltageV: number;
      dcVoltageV: number;
      dcCurrentA: number;
      todayPeakDcV: number;
      todayPeakDcA: number;
      acVoltageV: number;
      acCurrentA: number;
      todayPeakAcA: number;
    };
    row3: {
      thisMonthProductionKwh: number;
      thisMonthPredictedKwh: number;
      thisYearProductionKwh: number;
      selectedMonthLabel: string;
      selectedYearLabel: string;
      elapsedMonthDays: number;
      daysInMonth: number;
    };
    chartSeries: CombinedChartPoint[];
    row5: {
      todaySavedInr: number;
      dayEnergyKwh: number;
      thisMonthSavedInr: number;
      thisYearSavedInr: number;
      totalSavedInr: number;
      lifetimeAnchorKwh: number;
    };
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
      rawJson: string | null;
    };
  };
}

function formatInr(val: number): string {
  return `₹${Math.round(val).toLocaleString("en-IN")}`;
}

function formatLivePower(watts: number): string {
  if (watts >= 1000) {
    return `${(watts / 1000).toFixed(2)} kW`;
  }
  return `${Math.round(watts).toLocaleString("en-IN")} W`;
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

  const [data, setData] = useState<DashboardSnapshot | null>(initialCachedSnapshot);
  const selectedDateRef = useRef<string | null>(
    initialSavedDate ?? initialCachedSnapshot?.navigation.selectedDate ?? null
  );
  const triggeredAiHoursRef = useRef<Set<string>>(new Set());
  const [loading, setLoading] = useState(!initialCachedSnapshot);
  const [dateBusy, setDateBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [techOpen, setTechOpen] = useState(false);
  const [rawOpen, setRawOpen] = useState(false);
  const [showShadowProfile, setShowShadowProfile] = useState(false);

  const activePlantTz =
    data?.config?.plantTimezone ??
    data?.navigation?.timezone ??
    initialCachedSnapshot?.config?.plantTimezone ??
    initialCachedSnapshot?.navigation?.timezone ??
    undefined;

  // Shared state synchronizing top seamless 3D hero with bottom collapsible 3D Settings card
  const [liveIst, setLiveIst] = useState(() => getIstParts(new Date(), activePlantTz));
  const [simMode, setSimMode] = useState(false);
  const [simMinute, setSimMinute] = useState(() => {
    const p = getIstParts(new Date(), activePlantTz);
    return p.hour * 60 + p.minute;
  });
  const [simDoy, setSimDoy] = useState(() =>
    dateStrToDayOfYear(getIstParts(new Date(), activePlantTz).dateStr)
  );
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

  useEffect(() => {
    if (simMode) return;
    const tick = () => setLiveIst(getIstParts(new Date(), activePlantTz));
    tick();
    const timer = window.setInterval(tick, 30_000);
    return () => window.clearInterval(timer);
  }, [simMode, activePlantTz]);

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
          throw new Error(`HTTP ${res.status}`);
        }
        const json = (await res.json()) as {
          panelLayoutConfig?: PanelLayoutPreferences;
        };
        const confirmed = json.panelLayoutConfig
          ? sanitizePanelLayoutPrefs(json.panelLayoutConfig)
          : sanitized;

        if (layoutRevisionRef.current === rev) {
          pendingLayoutRef.current = false;
          saveStoredPanelLayoutPrefs(confirmed, userId);
          setPanelPrefs(confirmed);
          setLayoutSyncStatus("synced");
        }

        setData((prev) => {
          if (!prev) return prev;
          const updated: DashboardSnapshot = {
            ...prev,
            config: { ...prev.config, panelLayoutConfig: confirmed },
          };
          setClientCache(
            userId,
            `dashboard:${prev.navigation.selectedDate}`,
            updated
          );
          if (prev.navigation.isToday) {
            setClientCache(userId, "dashboard:today", updated);
          }
          return updated;
        });
      } catch {
        if (layoutRevisionRef.current === rev) {
          setLayoutSyncStatus("error");
        }
      }
    },
    [userId]
  );

  const handleUpdatePanelLayout = useCallback(
    (nextRaw: PanelLayoutPreferences) => {
      const next = sanitizePanelLayoutPrefs(nextRaw);
      const rev = ++layoutRevisionRef.current;
      pendingLayoutRef.current = true;
      setPanelPrefs(next);
      saveStoredPanelLayoutPrefs(next, userId);
      setLayoutSyncStatus("saving");

      if (saveLayoutTimerRef.current !== null) {
        window.clearTimeout(saveLayoutTimerRef.current);
      }
      saveLayoutTimerRef.current = window.setTimeout(() => {
        saveLayoutTimerRef.current = null;
        void persistPanelLayoutToServer(next, rev);
      }, 280);
    },
    [persistPanelLayoutToServer, userId]
  );

  const handleSavePanelLayoutNow = useCallback(() => {
    if (saveLayoutTimerRef.current !== null) {
      window.clearTimeout(saveLayoutTimerRef.current);
      saveLayoutTimerRef.current = null;
    }
    const rev = ++layoutRevisionRef.current;
    pendingLayoutRef.current = true;
    const current = sanitizePanelLayoutPrefs(panelPrefsRef.current);
    saveStoredPanelLayoutPrefs(current, userId);
    void persistPanelLayoutToServer(current, rev);
  }, [persistPanelLayoutToServer, userId]);

  // Sync saved panel layout from user's database account on load & tab focus/visibility
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;

    const syncFromAccount = () => {
      if (pendingLayoutRef.current) return;
      void fetch("/api/settings", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((json: { panelLayoutConfig?: PanelLayoutPreferences } | null) => {
          if (
            cancelled ||
            !json?.panelLayoutConfig ||
            pendingLayoutRef.current
          ) {
            return;
          }
          const dbLayout = sanitizePanelLayoutPrefs(json.panelLayoutConfig);
          saveStoredPanelLayoutPrefs(dbLayout, userId);
          setPanelPrefs(dbLayout);
          setLayoutSyncStatus("synced");
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  config: { ...prev.config, panelLayoutConfig: dbLayout },
                }
              : prev
          );
        })
        .catch(() => undefined);
    };

    syncFromAccount();
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        syncFromAccount();
      }
    };
    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
    };
  }, [userId]);

  // Flush any pending debounced panel layout edit cleanly if component unmounts
  useEffect(() => {
    return () => {
      if (saveLayoutTimerRef.current !== null) {
        window.clearTimeout(saveLayoutTimerRef.current);
        saveLayoutTimerRef.current = null;
        void fetch("/api/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          keepalive: true,
          body: JSON.stringify({
            panelLayoutConfig: sanitizePanelLayoutPrefs(panelPrefsRef.current),
          }),
        }).catch(() => undefined);
      }
    };
  }, []);

  const handleReset3DLive = useCallback(() => {
    const now = getIstParts(new Date(), activePlantTz);
    setLiveIst(now);
    setSimMinute(now.hour * 60 + now.minute);
    setSimDoy(dateStrToDayOfYear(now.dateStr));
    setSimMode(false);
  }, [activePlantTz]);

  const fetchDashboard = useCallback(
    async (opts?: { targetDate?: string | null; forceRefresh?: boolean; isDateSwitch?: boolean }) => {
      try {
        const dt = opts?.targetDate ?? selectedDateRef.current;
        const cacheKey = `dashboard:${dt ?? "today"}`;
        const cached = !opts?.forceRefresh ? getClientCache<DashboardSnapshot>(userId, cacheKey) : null;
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
          }
        );

        if (json) {
          selectedDateRef.current = json.navigation.selectedDate;
          setClientCache(userId, "ui:overview:date", json.navigation.selectedDate);
          setClientCache(userId, `dashboard:${json.navigation.selectedDate}`, json);
          if (json.navigation.isToday) {
            setClientCache(userId, "dashboard:today", json);
          }
          if (json.config?.panelLayoutConfig && !pendingLayoutRef.current) {
            const dbLayout = sanitizePanelLayoutPrefs(
              json.config.panelLayoutConfig
            );
            saveStoredPanelLayoutPrefs(dbLayout, userId);
            setPanelPrefs(dbLayout);
            setLayoutSyncStatus("synced");
          }
          setData(json);
        }
        if (opts?.forceRefresh) {
          void refreshLive();
        }
      } finally {
        setLoading(false);
        setDateBusy(false);
        setRefreshing(false);
      }
    },
    [refreshLive, userId]
  );

  useEffect(() => {
    void fetchDashboard({ forceRefresh: false });
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchDashboard({ forceRefresh: false });
      }
    }, 60_000);
    return () => clearInterval(interval);
  }, [fetchDashboard]);

  // Background auto-trigger for Hourly AI during live sunrise–sunset hours when un-generated
  useEffect(() => {
    if (!data || !data.navigation.isToday || !data.hourlyAiStatus) return;
    const { currentHourSlot, startHour, endHour, hasCurrentHourReport } =
      data.hourlyAiStatus;

    const nowIst = getIstParts(new Date(), activePlantTz);
    if (
      nowIst.dateStr !== data.navigation.todayDate ||
      nowIst.hour !== currentHourSlot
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
      // Ignore sessionStorage availability issues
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
      .catch(() => {
        // Non-blocking background trigger
      });

    return () => {
      cancelled = true;
    };
  }, [data, userId]);

  const handleStepDay = (deltaDays: number) => {
    if (!data) return;
    const nextDate = shiftIstDate(data.navigation.selectedDate, deltaDays);
    if (nextDate > data.navigation.todayDate) return;
    selectedDateRef.current = nextDate;
    setClientCache(userId, "ui:overview:date", nextDate);
    void fetchDashboard({ targetDate: nextDate, isDateSwitch: true });
  };

  if (loading || !data) {
    return <PageLoader cards={6} />;
  }

  const { navigation, config, overview } = data;
  const liveOverlay = liveData && liveData.ok && !liveData.stale ? liveData : null;
  const isToday = navigation.isToday;

  const effectivePowerFlow = liveOverlay ? liveOverlay.powerFlow : data.powerFlow;
  const row1 = liveOverlay
    ? {
        ...overview.row1,
        externalCtInstalled: liveOverlay.metrics.externalCtInstalled,
        livePowerW: liveOverlay.metrics.generationPowerW,
        dcInputW: liveOverlay.metrics.dcInputW,
        efficiencyPct: liveOverlay.metrics.efficiencyPct,
        homeLoadW: liveOverlay.metrics.consumptionPowerW,
        liveStatus: liveOverlay.metrics.liveStatus,
        hasLiveReading: true,
        isGenerating: liveOverlay.metrics.isGenerating,
        dayEnergyKwh: isToday
          ? Math.max(overview.row1.dayEnergyKwh, liveOverlay.metrics.todayKwh)
          : overview.row1.dayEnergyKwh,
        todayPeakPowerW: isToday
          ? Math.max(overview.row1.todayPeakPowerW, liveOverlay.metrics.generationPowerW)
          : overview.row1.todayPeakPowerW,
      }
    : overview.row1;

  const row2 = liveOverlay
    ? {
        ...overview.row2,
        gridVoltageV: liveOverlay.metrics.gridVoltageV,
        gridCurrentA: liveOverlay.metrics.gridCurrentA,
        voltageStatus: liveOverlay.metrics.voltageStatus,
        todayPeakVoltageV: Math.max(
          overview.row2.todayPeakVoltageV,
          liveOverlay.metrics.gridVoltageV
        ),
        dcVoltageV: liveOverlay.metrics.dcVoltageV,
        dcCurrentA: liveOverlay.metrics.dcCurrentA,
        todayPeakDcV: Math.max(overview.row2.todayPeakDcV, liveOverlay.metrics.dcVoltageV),
        todayPeakDcA: Math.max(overview.row2.todayPeakDcA, liveOverlay.metrics.dcCurrentA),
        acVoltageV: liveOverlay.metrics.acVoltageV,
        acCurrentA: liveOverlay.metrics.acCurrentA,
        todayPeakAcA: Math.max(overview.row2.todayPeakAcA, liveOverlay.metrics.acCurrentA),
      }
    : overview.row2;

  const row3 = overview.row3;
  const row5 = overview.row5;

  const chartSunWin =
    typeof data.weather?.todaySunWindow?.startHour === "number" &&
    typeof data.weather?.todaySunWindow?.endHour === "number"
      ? {
          startHour: data.weather.todaySunWindow.startHour,
          endHour: data.weather.todaySunWindow.endHour,
        }
      : resolveSunWindow({
          sunriseIso: data.weather?.todaySunWindow?.sunriseIso,
          sunsetIso: data.weather?.todaySunWindow?.sunsetIso,
          ...resolvePlantCoordinates(
            config.latitude ?? data.weather?.location?.latitude,
            config.longitude ?? data.weather?.location?.longitude
          ),
          dateStr: navigation.selectedDate,
        });
  const chartStartMinute = Math.max(0, chartSunWin.startHour * 60);
  const chartEndMinute = Math.min(23 * 60 + 59, chartSunWin.endHour * 60);

  const chartSeries =
    isToday && liveOverlay && liveOverlay.dateStr === navigation.selectedDate
      ? mergeLivePointChronological(
          overview.chartSeries,
          liveOverlay.minuteKey,
          chartStartMinute,
          chartEndMinute,
          ({ prev, next }) => ({
            timeKey: liveOverlay.minuteKey,
            timeLabel: liveOverlay.timeLabel,
            actualPowerW: liveOverlay.metrics.generationPowerW,
            predictedPowerW:
              prev && next
                ? Math.round((prev.predictedPowerW + next.predictedPowerW) / 2)
                : prev?.predictedPowerW ?? next?.predictedPowerW ?? 0,
            gridVoltageV: liveOverlay.metrics.gridVoltageV,
            voltageThresholdV: config.voltageThreshold,
          }),
          (existing) => ({
            ...existing,
            actualPowerW: liveOverlay.metrics.generationPowerW,
            gridVoltageV: liveOverlay.metrics.gridVoltageV,
          })
        )
      : overview.chartSeries;

  const technicalDetails = liveOverlay
    ? {
        ...overview.technicalDetails,
        pv1VoltageV: liveOverlay.metrics.pv1VoltageV,
        pv1CurrentA: liveOverlay.metrics.pv1CurrentA,
        pv2VoltageV: liveOverlay.metrics.pv2VoltageV,
        pv2CurrentA: liveOverlay.metrics.pv2CurrentA,
        efficiencyPct: liveOverlay.metrics.efficiencyPct,
        inverterTempC: liveOverlay.metrics.inverterTempC,
        gridFrequencyHz: liveOverlay.metrics.gridFrequencyHz,
        loggerSignalPct: liveOverlay.metrics.loggerSignalPct,
        lastReadingTime12h: liveOverlay.inverterTime12h,
      }
    : overview.technicalDetails;

  const lastSyncedDisplay = liveOverlay
    ? liveOverlay.lastSyncedLabel
    : config.lastSyncedLabel;
  const hasReadings =
    row1.hasLiveReading !== false &&
    (row2.gridVoltageV > 0 || row1.livePowerW > 0 || row1.dayEnergyKwh > 0);
  const liveDcInputW =
    row1.dcInputW !== undefined
      ? row1.dcInputW
      : Math.round(row2.dcVoltageV * row2.dcCurrentA);
  const liveEffPct = row1.efficiencyPct ?? technicalDetails.efficiencyPct ?? 0;

  const voltTone =
    row2.voltageStatus.level === "overvoltage"
      ? "red"
      : row2.voltageStatus.level === "warning"
      ? "amber"
      : "emerald";

  const monthProgressPct =
    row3.thisMonthPredictedKwh > 0
      ? Math.min(100, Math.round((row3.thisMonthProductionKwh / row3.thisMonthPredictedKwh) * 100))
      : 0;

  const dayVsPredPct =
    row1.todayPredictedKwh > 0
      ? Math.round(((row1.dayEnergyKwh - row1.todayPredictedKwh) / row1.todayPredictedKwh) * 100)
      : 0;

  return (
    <div className="space-y-4">
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-semibold tracking-tight text-slate-900 dark:text-zinc-50 truncate">
            {config.plantName} · {config.capacityKw} kW
          </h1>
          <p className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 truncate tabular-nums">
            {lastSyncedDisplay}
          </p>
        </div>
        <button
          type="button"
          onClick={() => fetchDashboard({ forceRefresh: true })}
          disabled={refreshing}
          className="liquid-press shrink-0 inline-flex items-center gap-1.5 rounded-xl liquid-subcard px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-zinc-200 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 ${refreshing ? "animate-spin" : ""}`} />
          <span>{refreshing ? "Syncing" : "Sync"}</span>
        </button>
      </div>

      {/* Lightning & Surge Safety Banner + Panel Cleaning Status */}
      <LightningSafetyBanner stormAlert={data.weather?.stormAlert} />

      {data.panelCleaning && (
        <PanelCleaningPill
          status={data.panelCleaning}
          plantTimezone={activePlantTz}
          onCleaned={() => void fetchDashboard({ forceRefresh: true })}
        />
      )}

      {/* 1. Seamless 3D Solar Energy Circulation & Sun-Path Visualizer */}
      <PowerFlowCard
        externalCtInstalled={Boolean(
          effectivePowerFlow.externalCtInstalled ??
            row1.externalCtInstalled ??
            config.externalCtInstalled
        )}
        generationPowerW={effectivePowerFlow.generationPowerW}
        dcInputW={effectivePowerFlow.dcInputW ?? liveDcInputW}
        efficiencyPct={effectivePowerFlow.efficiencyPct ?? liveEffPct}
        consumptionPowerW={effectivePowerFlow.consumptionPowerW}
        exportPowerW={effectivePowerFlow.exportPowerW}
        importPowerW={effectivePowerFlow.importPowerW}
        deyeConnected={config.deyeConnected}
        latitude={config.latitude ?? data.weather?.location?.latitude}
        longitude={config.longitude ?? data.weather?.location?.longitude}
        capacityKw={config.capacityKw}
        dayEnergyKwh={row1.dayEnergyKwh}
        gridVoltageV={row2.gridVoltageV}
        voltageWarningV={config.voltageWarning}
        voltageThresholdV={config.voltageThreshold}
        inverterTempC={technicalDetails.inverterTempC}
        cloudCoverPct={
          data.weather?.todayAvgCloudCoverPct ?? row1.todayAvgCloudCoverPct
        }
        sunriseIso={data.weather?.todaySunWindow?.sunriseIso}
        sunsetIso={data.weather?.todaySunWindow?.sunsetIso}
        hourlyWeather={data.weather?.todayHourly}
        plantTimezone={activePlantTz}
        liveIst={liveIst}
        simMode={simMode}
        simMinute={simMinute}
        simDoy={simDoy}
        panelPrefs={panelPrefs}
        shadowProfile={data.shadowProfile}
        showShadowProfile={showShadowProfile}
      />

      {/* Previous / Next Day Switcher */}
      <div className="rounded-2xl liquid-card px-2.5 sm:px-3 py-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => handleStepDay(-1)}
          disabled={dateBusy}
          className="liquid-press shrink-0 inline-flex items-center gap-1 rounded-xl liquid-subcard px-2.5 py-1.5 text-[11px] sm:text-xs font-medium text-slate-700 dark:text-zinc-200 disabled:opacity-50"
        >
          <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
          <span>Previous</span>
        </button>

        <div className="text-center min-w-0 px-1 text-[11px] min-[375px]:text-xs sm:text-sm font-semibold text-slate-900 dark:text-zinc-50 tabular-nums truncate">
          {dateBusy ? "Loading..." : navigation.selectedDateLabel}
        </div>

        <button
          type="button"
          onClick={() => handleStepDay(1)}
          disabled={isToday || dateBusy}
          className="liquid-press shrink-0 inline-flex items-center gap-1 rounded-xl liquid-subcard px-2.5 py-1.5 text-[11px] sm:text-xs font-medium text-slate-700 dark:text-zinc-200 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <span>Next</span>
          <ArrowRight className="h-3.5 w-3.5 shrink-0" />
        </button>
      </div>

      {/* Responsive 2-Column Mobile & 3-Column Desktop Grid */}
      <section aria-label="Solar Overview Metrics and Chart">
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4 items-stretch">
          {/* 1: Inverter AC Output */}
          <MetricCard
            label="Inverter AC"
            value={hasReadings ? formatLivePower(row1.livePowerW) : "--"}
            badgeText={row1.isGenerating ? "LIVE" : row1.liveStatus}
            badgeTone={row1.isGenerating ? "emerald" : "neutral"}
            valueToneClass={
              row1.isGenerating
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-slate-900 dark:text-zinc-50"
            }
            statusLine={
              liveEffPct > 0
                ? `${liveEffPct.toFixed(1)}% Eff · Peak ${row1.todayPeakPowerW.toLocaleString("en-IN")}W`
                : `Peak ${row1.todayPeakPowerW.toLocaleString("en-IN")}W`
            }
            icon={<Zap className="h-3.5 w-3.5 text-emerald-600" />}
            className="lg:order-1"
          />

          {/* 2: Total Day Output */}
          <MetricCard
            label={isToday ? "Today Output" : "Day Output"}
            value={`${row1.dayEnergyKwh.toFixed(2)} kWh`}
            statusLine={
              row1.todayPredictedKwh > 0
                ? `${dayVsPredPct >= 0 ? "+" : ""}${dayVsPredPct}% vs target`
                : navigation.selectedDate
            }
            statusToneClass={
              dayVsPredPct >= -5
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-slate-500 dark:text-zinc-400"
            }
            icon={<Sun className="h-3.5 w-3.5 text-amber-500" />}
            className="lg:order-2"
          />

          {/* 3: AI Predicted */}
          <MetricCard
            label="AI Predicted"
            value={`${row1.todayPredictedKwh.toFixed(2)} kWh`}
            statusLine={row1.todayPeakWindow12h}
            icon={<CloudSun className="h-3.5 w-3.5 text-emerald-600" />}
            className="lg:order-3"
          />

          {/* 4: L1 Grid V & A */}
          <MetricCard
            label="L1 Grid V & A"
            value={
              row2.gridVoltageV > 0
                ? `${row2.gridVoltageV.toFixed(1)}V · ${row2.gridCurrentA.toFixed(1)}A`
                : "--"
            }
            badgeText={
              row2.voltageStatus.level === "overvoltage"
                ? "264V!"
                : row2.voltageStatus.level === "warning"
                ? "WARN"
                : "LIVE"
            }
            badgeTone={voltTone}
            valueToneClass={row2.voltageStatus.textColorClass}
            statusToneClass={row2.voltageStatus.textColorClass}
            statusLine={`Peak ${row2.todayPeakVoltageV.toFixed(1)}V`}
            icon={<Activity className="h-3.5 w-3.5 text-emerald-600" />}
            className="lg:order-4"
          />

          {/* 5: Solar DC Input (PV1 + PV2) */}
          <MetricCard
            label="Solar DC Input"
            value={hasReadings ? formatLivePower(liveDcInputW) : "--"}
            badgeText="LIVE"
            badgeTone={liveDcInputW > 20 || row2.dcVoltageV > 10 ? "emerald" : "neutral"}
            statusLine={
              hasReadings
                ? `${row2.dcVoltageV.toFixed(1)}V · ${row2.dcCurrentA.toFixed(1)}A`
                : `Peak ${row2.todayPeakDcV.toFixed(0)}V`
            }
            icon={<Zap className="h-3.5 w-3.5 text-amber-500" />}
            className="lg:order-5"
          />

          {/* 6: Solar AC Output V, A & Efficiency */}
          <MetricCard
            label="Solar AC"
            value={
              row2.acVoltageV > 0
                ? `${row2.acVoltageV.toFixed(1)}V · ${row2.acCurrentA.toFixed(1)}A`
                : "--"
            }
            badgeText={liveEffPct > 0 ? `${liveEffPct.toFixed(1)}% Eff` : "LIVE"}
            badgeTone={row2.acCurrentA > 0.1 ? "emerald" : "neutral"}
            statusLine={`Peak ${row2.todayPeakAcA.toFixed(1)}A`}
            icon={<Activity className="h-3.5 w-3.5 text-slate-500" />}
            className="lg:order-6"
          />

          {/* 7: Month Output */}
          <MetricCard
            label="Month Output"
            value={`${row3.thisMonthProductionKwh.toLocaleString("en-IN")} kWh`}
            statusLine={row3.selectedMonthLabel}
            icon={<Calendar className="h-3.5 w-3.5 text-emerald-600" />}
            className="lg:order-7"
          />

          {/* 8: Month Predicted */}
          <MetricCard
            label="Month Target"
            value={`${row3.thisMonthPredictedKwh.toLocaleString("en-IN")} kWh`}
            statusLine={`${monthProgressPct}% achieved`}
            statusToneClass="text-emerald-600 dark:text-emerald-400"
            icon={<TrendingUp className="h-3.5 w-3.5 text-emerald-600" />}
            className="lg:order-8"
          />

          {/* 9: Year Output */}
          <MetricCard
            label="Year Output"
            value={`${row3.thisYearProductionKwh.toLocaleString("en-IN")} kWh`}
            statusLine={row3.selectedYearLabel}
            icon={<Sun className="h-3.5 w-3.5 text-emerald-600" />}
            className="lg:order-9"
          />

          {/* 10: Today / Day Saved */}
          <MetricCard
            label={isToday ? "Today Saved" : "Day Saved"}
            value={formatInr(row5.todaySavedInr)}
            statusLine={`${row5.dayEnergyKwh.toFixed(2)} kWh`}
            valueToneClass="text-emerald-600 dark:text-emerald-400"
            icon={<IndianRupee className="h-3.5 w-3.5 text-emerald-600" />}
            className="lg:order-11"
          />

          {/* 11: Combined Solar + Forecast + Grid Chart */}
          <div className="col-span-2 lg:col-span-3 lg:order-10 min-w-0">
            <CombinedSolarChart
              data={chartSeries}
              voltageThresholdV={config.voltageThreshold}
            />
          </div>

          {/* 12: Month Saved */}
          <MetricCard
            label="Month Saved"
            value={formatInr(row5.thisMonthSavedInr)}
            statusLine={row3.selectedMonthLabel}
            icon={<IndianRupee className="h-3.5 w-3.5 text-emerald-600" />}
            className="lg:order-12"
          />

          {/* 13: Year Saved */}
          <MetricCard
            label="Year Saved"
            value={formatInr(row5.thisYearSavedInr)}
            statusLine={row3.selectedYearLabel}
            icon={<IndianRupee className="h-3.5 w-3.5 text-emerald-600" />}
            className="lg:order-13"
          />

          {/* 14: Lifetime Saved Highlight */}
          <div className="col-span-2 lg:col-span-3 lg:order-14 min-w-0">
            <MetricCard
              label="Total Lifetime Saved"
              value={formatInr(row5.totalSavedInr)}
              badgeText="All-Time"
              badgeTone="emerald"
              highlight
              valueToneClass="text-emerald-600 dark:text-emerald-400"
              statusLine={`${Math.round(row5.lifetimeAnchorKwh).toLocaleString("en-IN")} kWh lifetime`}
              icon={<IndianRupee className="h-3.5 w-3.5 text-emerald-600" />}
            />
          </div>
        </div>
      </section>

      {/* Standalone Smart Appliance Window Advisor */}
      <SmartApplianceAdvisorCard
        userId={userId}
        todayHourly={data.weather?.todayHourly ?? []}
        sunWindow={data.weather?.todaySunWindow}
        livePowerW={row1.livePowerW}
        plantTimezone={activePlantTz}
      />

      {/* 3. Multi-Period Analysis Section */}
      <AnalysisSection />

      {/* 4. Environmental Benefits Section */}
      <EnvironmentalBenefitsSection
        lifetimeTotalKwh={data.environmental.lifetimeTotalKwh}
      />

      {/* 5. Collapsed Technical View Accordion */}
      <section
        aria-label="Technical View"
        className="rounded-2xl liquid-card overflow-hidden"
      >
        <button
          type="button"
          onClick={() => setTechOpen((v) => !v)}
          className="liquid-press w-full px-4 sm:px-5 py-3.5 flex items-center justify-between text-left"
        >
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-slate-500 dark:text-zinc-400" />
            <span className="text-sm font-semibold text-slate-900 dark:text-zinc-50">
              Technical View
            </span>
          </div>
          {techOpen ? (
            <ChevronUp className="h-4 w-4 text-slate-500" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-500" />
          )}
        </button>

        {techOpen && (
          <div className="border-t border-white/40 dark:border-white/[0.08] p-4 sm:p-5 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
              <div className="rounded-xl liquid-subcard p-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                  PV1 String
                </div>
                <div className="mt-1 text-sm font-semibold tabular-nums">
                  {technicalDetails.pv1VoltageV.toFixed(1)}V · {technicalDetails.pv1CurrentA.toFixed(2)}A
                </div>
              </div>

              <div className="rounded-xl liquid-subcard p-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                  PV2 String
                </div>
                <div className="mt-1 text-sm font-semibold tabular-nums">
                  {technicalDetails.pv2VoltageV.toFixed(1)}V · {technicalDetails.pv2CurrentA.toFixed(2)}A
                </div>
              </div>

              <div className="rounded-xl liquid-subcard p-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                  Efficiency
                </div>
                <div className="mt-1 text-sm font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {technicalDetails.efficiencyPct > 0
                    ? `${technicalDetails.efficiencyPct.toFixed(1)}%`
                    : "--"}
                </div>
              </div>

              <div className="rounded-xl liquid-subcard p-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                  Temp
                </div>
                <div className="mt-1 text-sm font-semibold tabular-nums">
                  {technicalDetails.inverterTempC.toFixed(1)} °C
                </div>
              </div>

              <div className="rounded-xl liquid-subcard p-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                  Frequency
                </div>
                <div className="mt-1 text-sm font-semibold tabular-nums">
                  {technicalDetails.gridFrequencyHz.toFixed(2)} Hz
                </div>
              </div>

              <div className="rounded-xl liquid-subcard p-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 flex items-center gap-1">
                  <Wifi className="h-3 w-3" /> Signal
                </div>
                <div className="mt-1 text-sm font-semibold tabular-nums">
                  {technicalDetails.loggerSignalPct}%
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-zinc-400">
              <div className="flex flex-wrap gap-3 tabular-nums">
                <span>Station: {config.stationId || "--"}</span>
                <span>SN: {config.inverterSn || "--"}</span>
                <span>Cal: {config.efficiencyCalFactor.toFixed(2)}</span>
              </div>
              <button
                type="button"
                onClick={() => setRawOpen((v) => !v)}
                className="liquid-press font-medium text-emerald-600 hover:underline dark:text-emerald-400"
              >
                {rawOpen ? "Hide Raw JSON" : "Raw JSON"}
              </button>
            </div>

            {rawOpen && (
              <pre className="rounded-xl liquid-subcard p-3 text-[11px] font-mono overflow-x-auto text-slate-700 dark:text-zinc-300">
                {technicalDetails.rawJson
                  ? JSON.stringify(JSON.parse(technicalDetails.rawJson), null, 2)
                  : JSON.stringify(technicalDetails, null, 2)}
              </pre>
            )}
          </div>
        )}
      </section>

      {/* 6. Collapsible 3D Simulation & Panel Layout Settings */}
      {(() => {
        const coords = resolvePlantCoordinates(
          config.latitude ?? data.weather?.location?.latitude,
          config.longitude ?? data.weather?.location?.longitude
        );
        const activeDateStr = simMode
          ? dayOfYearToDateStr(liveIst.year, simDoy)
          : liveIst.dateStr;
        const sunWin = resolveSunWindow({
          sunriseIso: simMode ? null : data.weather?.todaySunWindow?.sunriseIso,
          sunsetIso: simMode ? null : data.weather?.todaySunWindow?.sunsetIso,
          latitude: coords.latitude,
          longitude: coords.longitude,
          dateStr: activeDateStr,
          plantTimezone: activePlantTz,
        });
        const minScrubMin = sunWin.startHour * 60;
        const maxScrubMin = Math.min(1435, sunWin.endHour * 60);
        const activeMinute = simMode
          ? Math.min(maxScrubMin, Math.max(minScrubMin, simMinute))
          : liveIst.hour * 60 + liveIst.minute;
        const solarPos = calculateSolarPosition({
          latitude: coords.latitude,
          longitude: coords.longitude,
          dateStr: activeDateStr,
          minuteOfDay: activeMinute,
          plantTimezone: activePlantTz,
        });

        return (
          <Solar3DSettingsSection
            simMode={simMode}
            onSimModeChange={setSimMode}
            activeMinute={activeMinute}
            minScrubMin={minScrubMin}
            maxScrubMin={maxScrubMin}
            onSimMinuteChange={setSimMinute}
            activeDoy={simMode ? simDoy : dateStrToDayOfYear(liveIst.dateStr)}
            onSimDoyChange={setSimDoy}
            onResetLive={handleReset3DLive}
            time12h={solarPos.time12h}
            shortDateLabel={solarPos.shortDateLabel}
            seasonLabel={solarPos.season}
            sunrise12h={sunWin.sunrise12h}
            sunset12h={sunWin.sunset12h}
            gridVoltageV={row2.gridVoltageV}
            voltageWarningV={config.voltageWarning}
            voltageThresholdV={config.voltageThreshold}
            prefs={panelPrefs}
            syncStatus={layoutSyncStatus}
            showShadowProfile={showShadowProfile}
            shadowStatusBadge={data.shadowProfile?.statusBadge}
            onToggleShadowProfile={setShowShadowProfile}
            onUpdatePanelLayout={handleUpdatePanelLayout}
            onSavePanelLayoutNow={handleSavePanelLayoutNow}
          />
        );
      })()}
    </div>
  );
}
