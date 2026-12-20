"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ShieldAlert,
  ZapOff,
} from "lucide-react";
import { MetricCard } from "@/components/MetricCard";
import { PageLoader } from "@/components/PageLoader";
import { PlainAlertCard } from "@/components/PlainAlertCard";
import { LightningSafetyBanner } from "@/components/LightningSafetyBanner";
import { VoltageHeatmap24h } from "@/components/VoltageHeatmap24h";
import { GridLossTrackerSection } from "@/components/GridLossTrackerSection";
import { useLiveTelemetry } from "@/components/LiveTelemetryProvider";
import type { WeatherStormAlert } from "@/lib/weather-service";
import type {
  MonthlyGridLossSummary,
  VoltageHeatmap24hSummary,
} from "@/lib/grid-loss-tracker";
import { useAuth } from "@/components/AuthProvider";
import {
  fetchWithClientCache,
  getClientCache,
  setClientCache,
} from "@/lib/client-cache";
import { mergeLivePointChronological } from "@/lib/live-chart-merge";
import { shiftIstDate } from "@/lib/time";

interface VoltageEventItem {
  id: string;
  dateStr: string;
  timeLabel12h: string;
  peakVoltageV: number;
  durationSec: number;
  durationLabel: string;
  eventType: string;
  isDaytimeTrip: boolean;
  estimatedLostKwh: number;
  title: string;
  explanation: string;
  tip: string;
  rawCode?: string | null;
  rawDetails?: string | null;
}

interface OverVoltageResponse {
  navigation: {
    selectedDate: string;
    todayDate: string;
    isToday: boolean;
    selectedDateLabel: string;
    tzAbbr?: string;
  };
  config: {
    voltageNominal: number;
    voltageWarning: number;
    voltageThreshold: number;
  };
  overview: {
    chartSeries: Array<{
      timeKey: string;
      timeLabel: string;
      actualPowerW: number | null;
      gridVoltageV: number | null;
    }>;
  };
  weather?: {
    stormAlert?: WeatherStormAlert;
  };
  overVoltage: {
    liveGridVoltageV: number;
    voltageStatus: {
      level: "normal" | "warning" | "overvoltage";
      label: string;
      shortLabel: string;
      textColorClass: string;
    };
    selectedDate: string;
    selectedPeakVoltageV: number;
    selectedSpikeCount: number;
    selectedDaytimeTripsCount: number;
    selectedDayLostKwh: number;
    todayPeakVoltageV: number;
    todaySpikeCount: number;
    spikeCount7d: number;
    daytimeTripsTotal: number;
    totalLostKwh: number;
    monthlyGridLoss?: MonthlyGridLossSummary;
    voltageHeatmap24h?: VoltageHeatmap24hSummary;
    selectedDayEvents: VoltageEventItem[];
    events: VoltageEventItem[];
  };
}

export default function OverVoltagePage() {
  const { user } = useAuth();
  const userId = user?.id;
  const { liveData } = useLiveTelemetry();

  const initialSavedDate = getClientCache<string>(userId, "ui:overvolt:date");
  const initialCached = getClientCache<OverVoltageResponse>(
    userId,
    `dashboard:${initialSavedDate ?? "today"}`
  );

  const [data, setData] = useState<OverVoltageResponse | null>(initialCached);
  const [selectedDate, setSelectedDate] = useState<string | null>(
    initialSavedDate ?? initialCached?.navigation?.selectedDate ?? null
  );
  const [loading, setLoading] = useState(!initialCached);
  const [switchingDate, setSwitchingDate] = useState(false);
  const [showAllRecent, setShowAllRecent] = useState(false);
  const [filter, setFilter] = useState<"all" | "daytime_trip" | "overvoltage">("all");

  const loadData = useCallback(
    async (dateOverride?: string | null) => {
      const cacheKey = `dashboard:${dateOverride ?? "today"}`;
      try {
        const q = dateOverride ? `?date=${encodeURIComponent(dateOverride)}` : "";
        const json = await fetchWithClientCache<OverVoltageResponse | null>(
          userId,
          cacheKey,
          async () => {
            const res = await fetch(`/api/dashboard${q}`, { cache: "no-store" });
            if (!res.ok) return null;
            return (await res.json()) as OverVoltageResponse;
          }
        );

        if (json) {
          if (json.navigation?.selectedDate) {
            setClientCache(userId, "ui:overvolt:date", json.navigation.selectedDate);
            setClientCache(userId, `dashboard:${json.navigation.selectedDate}`, json);
            if (json.navigation.isToday) {
              setClientCache(userId, "dashboard:today", json);
            }
            setSelectedDate(json.navigation.selectedDate);
          }
          setData(json);
        }
      } finally {
        setLoading(false);
        setSwitchingDate(false);
      }
    },
    [userId]
  );

  useEffect(() => {
    void loadData(selectedDate);
    const id = setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadData(selectedDate);
      }
    }, 60_000);
    return () => clearInterval(id);
  }, [loadData, selectedDate]);

  if (loading || !data) {
    return <PageLoader cards={3} />;
  }

  const { config, overVoltage, overview, navigation } = data;
  const activeDate = navigation.selectedDate;
  const todayDate = navigation.todayDate;
  const isToday = navigation.isToday;
  const liveOverlay = liveData && liveData.ok && !liveData.stale ? liveData : null;

  const liveGridVoltageV = liveOverlay
    ? liveOverlay.metrics.gridVoltageV
    : overVoltage.liveGridVoltageV;
  const voltageStatus = liveOverlay
    ? liveOverlay.metrics.voltageStatus
    : overVoltage.voltageStatus;

  const handleStepDate = (deltaDays: number) => {
    const next = shiftIstDate(activeDate, deltaDays);
    if (next > todayDate) return;
    setClientCache(userId, "ui:overvolt:date", next);
    const cached = getClientCache<OverVoltageResponse>(userId, `dashboard:${next}`);
    if (cached) setData(cached);
    else setSwitchingDate(true);
    setSelectedDate(next);
  };

  const voltTone =
    voltageStatus.level === "overvoltage"
      ? "red"
      : voltageStatus.level === "warning"
      ? "amber"
      : "emerald";

  const dayPeakV = isToday && liveOverlay
    ? Math.max(overVoltage.selectedPeakVoltageV, liveGridVoltageV)
    : overVoltage.selectedPeakVoltageV;
  const peakToneClass =
    dayPeakV >= config.voltageThreshold
      ? "text-red-600 dark:text-red-400"
      : dayPeakV >= config.voltageWarning
      ? "text-amber-600 dark:text-amber-400"
      : "text-emerald-600 dark:text-emerald-400";

  const sourceEvents = showAllRecent
    ? overVoltage.events
    : overVoltage.selectedDayEvents;

  const filteredEvents = sourceEvents.filter((ev) => {
    if (filter === "daytime_trip") return ev.isDaytimeTrip;
    if (filter === "overvoltage") return ev.peakVoltageV >= config.voltageThreshold;
    return true;
  });

  const mergedOverviewSeries =
    isToday && liveOverlay && liveOverlay.dateStr === activeDate
      ? mergeLivePointChronological(
          overview.chartSeries,
          liveOverlay.minuteKey,
          360,
          1140,
          () => ({
            timeKey: liveOverlay.minuteKey,
            timeLabel: liveOverlay.timeLabel,
            actualPowerW: liveOverlay.metrics.generationPowerW,
            gridVoltageV: liveOverlay.metrics.gridVoltageV,
          }),
          (existing) => ({
            ...existing,
            actualPowerW: liveOverlay.metrics.generationPowerW,
            gridVoltageV: liveOverlay.metrics.gridVoltageV,
          })
        )
      : overview.chartSeries;

  const voltageSeries = mergedOverviewSeries.filter((p) => p.gridVoltageV !== null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-base sm:text-lg font-semibold tracking-tight text-slate-900 dark:text-zinc-50">
          Grid Health · {config.voltageThreshold}V Limit
        </h1>
        <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 tabular-nums">
          {config.voltageNominal}V · Warn {config.voltageWarning}V · Trip {config.voltageThreshold}V
        </span>
      </div>

      {/* Live Thunderstorm & Lightning Surge Safety Alert */}
      <LightningSafetyBanner stormAlert={data.weather?.stormAlert} />

      {/* Previous / Selected Date / Next Day Navigation Bar */}
      <div className="rounded-2xl liquid-card px-2.5 sm:px-3 py-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => handleStepDate(-1)}
          disabled={switchingDate}
          className="liquid-press inline-flex items-center gap-1 rounded-xl liquid-subcard disabled:opacity-50 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-zinc-200 shrink-0"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          <span>Previous</span>
        </button>

        <div className="text-center min-w-0 px-1 text-xs sm:text-sm font-semibold text-slate-900 dark:text-zinc-50 tabular-nums truncate">
          {switchingDate ? "Scanning..." : navigation.selectedDateLabel}
        </div>

        <button
          type="button"
          onClick={() => handleStepDate(1)}
          disabled={switchingDate || isToday}
          className="liquid-press inline-flex items-center gap-1 rounded-xl liquid-subcard disabled:opacity-40 disabled:pointer-events-none px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-zinc-200 shrink-0"
        >
          <span>Next</span>
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Top Diagnostic Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4 items-stretch">
        <MetricCard
          label="Live L1 Voltage"
          value={
            liveGridVoltageV > 0
              ? `${liveGridVoltageV.toFixed(1)} V`
              : "--"
          }
          badgeText={voltageStatus.shortLabel}
          badgeTone={voltTone}
          valueToneClass={voltageStatus.textColorClass}
          statusToneClass={voltageStatus.textColorClass}
          statusLine={voltageStatus.label}
          icon={<Activity className="h-3.5 w-3.5 text-emerald-600" />}
        />

        <MetricCard
          label={isToday ? "Today Peak" : "Day Peak"}
          value={`${dayPeakV.toFixed(1)} V`}
          valueToneClass={peakToneClass}
          statusLine={`${overVoltage.selectedSpikeCount} spikes >= ${config.voltageThreshold}V`}
          icon={<AlertTriangle className="h-3.5 w-3.5 text-amber-500" />}
        />

        <MetricCard
          label={isToday ? "Spikes (7d)" : "Day Trips"}
          value={
            isToday
              ? `${overVoltage.spikeCount7d}`
              : `${overVoltage.selectedSpikeCount}`
          }
          badgeText={
            (isToday ? overVoltage.daytimeTripsTotal : overVoltage.selectedDaytimeTripsCount) > 0
              ? `${isToday ? overVoltage.daytimeTripsTotal : overVoltage.selectedDaytimeTripsCount} trips`
              : "Stable"
          }
          badgeTone={
            (isToday ? overVoltage.daytimeTripsTotal : overVoltage.selectedDaytimeTripsCount) > 0
              ? "red"
              : "emerald"
          }
          statusLine={`${(isToday ? overVoltage.totalLostKwh : overVoltage.selectedDayLostKwh).toFixed(2)} kWh lost`}
          icon={<ZapOff className="h-3.5 w-3.5 text-red-600" />}
          className="col-span-2 lg:col-span-1"
        />
      </div>

      {/* Selected Day L1 Voltage Profile Chart */}
      <section className="rounded-2xl liquid-card p-3.5 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-zinc-50">
            L1 Voltage Profile ({navigation.selectedDateLabel})
          </h2>
          <div className="flex items-center gap-3 text-[11px] font-medium">
            <span className="text-amber-600 dark:text-amber-400">
              {config.voltageWarning}V Warn
            </span>
            <span className="text-red-600 dark:text-red-400">
              {config.voltageThreshold}V Trip
            </span>
          </div>
        </div>

        {voltageSeries.length === 0 ? (
          <div className="h-[230px] flex items-center justify-center rounded-xl liquid-subcard text-xs text-slate-500 dark:text-zinc-400">
            No voltage points for {navigation.selectedDateLabel}.
          </div>
        ) : (
          <div className="w-full min-w-0 overflow-hidden h-[230px] sm:h-[290px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={voltageSeries}
                margin={{ top: 10, right: 8, left: -12, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" vertical={false} />
                <XAxis
                  dataKey="timeLabel"
                  tick={{ fontSize: 10, fill: "#64748B" }}
                  tickLine={false}
                  axisLine={false}
                  interval="preserveStartEnd"
                  minTickGap={34}
                />
                <YAxis
                  domain={[215, 275]}
                  tick={{ fontSize: 10, fill: "#64748B" }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `${v}V`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "rgba(12, 18, 30, 0.92)",
                    border: "1px solid rgba(255, 255, 255, 0.14)",
                    borderRadius: "12px",
                    fontSize: "11px",
                    color: "#F4F4F5",
                  }}
                  formatter={(value) => [`${Number(value).toFixed(1)} V`, "L1 Voltage"]}
                />
                <ReferenceLine
                  y={config.voltageWarning}
                  stroke="#F59E0B"
                  strokeDasharray="4 4"
                />
                <ReferenceLine
                  y={config.voltageThreshold}
                  stroke="#DC2626"
                  strokeDasharray="5 4"
                  strokeWidth={1.5}
                />
                <Line
                  type="monotone"
                  dataKey="gridVoltageV"
                  stroke="#0EA5E9"
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* 24-Hour KSEB Grid Voltage Heatmap */}
      {overVoltage.voltageHeatmap24h && (
        <VoltageHeatmap24h
          heatmap={overVoltage.voltageHeatmap24h}
          dateLabel={navigation.selectedDateLabel}
        />
      )}

      {/* Monthly Daytime Grid Outage & High-Voltage (>253V) Loss Tracker */}
      {overVoltage.monthlyGridLoss && (
        <GridLossTrackerSection monthlyGridLoss={overVoltage.monthlyGridLoss} />
      )}

      {/* Over-Voltage Event Log */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-red-600" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-50">
              Voltage Events
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowAllRecent((v) => !v)}
              className={`liquid-press rounded-xl px-2.5 py-1 text-xs font-medium ${
                showAllRecent
                  ? "bg-slate-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                  : "border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              }`}
            >
              All Recent Events ({overVoltage.events.length})
            </button>

            {(
              [
                { id: "all", label: "All" },
                { id: "daytime_trip", label: "Trips (9–4)" },
                { id: "overvoltage", label: "264V+" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`liquid-press rounded-xl px-2.5 py-1 text-xs font-medium ${
                  filter === tab.id
                    ? "bg-emerald-600 text-white"
                    : "liquid-subcard text-slate-600 dark:text-zinc-300"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {filteredEvents.length === 0 ? (
          <div className="rounded-2xl liquid-card p-6 text-center text-xs text-slate-500 dark:text-zinc-400 space-y-2">
            <p>
              {showAllRecent
                ? "No voltage spikes logged."
                : `No spikes logged on ${navigation.selectedDateLabel}.`}
            </p>
            {!showAllRecent && overVoltage.events.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAllRecent(true)}
                className="liquid-press inline-flex items-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300"
              >
                All Recent Events ({overVoltage.events.length})
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredEvents.map((ev) => (
              <PlainAlertCard
                key={ev.id}
                title={ev.title}
                explanation={ev.explanation}
                tip={ev.tip}
                severity={ev.peakVoltageV >= config.voltageThreshold ? "critical" : "warning"}
                timestampLabel={`${ev.timeLabel12h} ${data?.navigation?.tzAbbr || ""}`.trim()}
                badgeText={`${ev.peakVoltageV.toFixed(1)} V`}
                metaChips={[
                  ev.durationLabel,
                  ev.isDaytimeTrip ? "Day Trip" : "Grid Spike",
                  `-${ev.estimatedLostKwh.toFixed(2)} kWh`,
                ]}
                rawCode={ev.rawCode}
                rawDetails={ev.rawDetails}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
