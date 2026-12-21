"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  Printer,
  RefreshCw,
  Save,
  ShieldAlert,
  SlidersHorizontal,
} from "lucide-react";
import { MetricCard } from "@/components/MetricCard";
import { PageLoader } from "@/components/PageLoader";
import { useLiveTelemetry } from "@/components/LiveTelemetryProvider";
import { useAuth } from "@/components/AuthProvider";
import {
  fetchWithClientCache,
  getClientCache,
  invalidateClientCache,
} from "@/lib/client-cache";
import { roundTo } from "@/lib/solarCalculations";
import type { GridVoltageApiPayload } from "@/app/api/grid-voltage/route";

type RangeOption = "today" | "7d" | "30d";
type EventFilter = "all" | "Over-Voltage" | "Warning Margin" | "Under-Voltage" | "Power Cut";
type EventSort = "newest" | "oldest" | "highest";

function statusTone(
  status: GridVoltageApiPayload["status"]
): "emerald" | "amber" | "red" | "neutral" {
  switch (status) {
    case "Normal":
      return "emerald";
    case "Approaching Limit":
      return "amber";
    case "Over-Voltage Alert":
    case "Under-Voltage":
      return "red";
    default:
      return "neutral";
  }
}

export default function GridVoltageClient() {
  const { user } = useAuth();
  const userId = user?.id;
  const { liveData, refreshLive } = useLiveTelemetry();

  const [range, setRange] = useState<RangeOption>("today");
  const initialCached = getClientCache<GridVoltageApiPayload>(
    userId,
    "grid-voltage:today"
  );
  const [data, setData] = useState<GridVoltageApiPayload | null>(initialCached);
  const lastValidRef = useRef<GridVoltageApiPayload | null>(initialCached);
  const [loading, setLoading] = useState(!initialCached);
  const [syncing, setSyncing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Events table state
  const [eventFilter, setEventFilter] = useState<EventFilter>("all");
  const [eventSort, setEventSort] = useState<EventSort>("newest");

  // Linked voltage limit editor state
  const [nominalInput, setNominalInput] = useState<string>(
    initialCached ? String(initialCached.limits.nominalV) : "230"
  );
  const [warningInput, setWarningInput] = useState<string>(
    initialCached ? String(initialCached.limits.warningV) : "258"
  );
  const [limitInput, setLimitInput] = useState<string>(
    initialCached ? String(initialCached.limits.upperLimitV) : "264"
  );
  const [savingLimits, setSavingLimits] = useState(false);
  const [limitMessage, setLimitMessage] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);
  const dirtyLimitsRef = useRef(false);

  const loadData = useCallback(
    async (opts?: { targetRange?: RangeOption; force?: boolean }) => {
      const targetRange = opts?.targetRange ?? range;
      const cacheKey = `grid-voltage:${targetRange}`;
      if (opts?.force) setSyncing(true);
      try {
        setLoadError(null);
        const json = await fetchWithClientCache<GridVoltageApiPayload | null>(
          userId,
          cacheKey,
          async () => {
            const res = await fetch(
              `/api/grid-voltage?range=${encodeURIComponent(targetRange)}`,
              { cache: "no-store" }
            );
            if (!res.ok) return null;
            return (await res.json()) as GridVoltageApiPayload;
          },
          { force: Boolean(opts?.force) }
        );
        if (json) {
          setData(json);
          lastValidRef.current = json;
          if (!dirtyLimitsRef.current) {
            setNominalInput(String(json.limits.nominalV));
            setWarningInput(String(json.limits.warningV));
            setLimitInput(String(json.limits.upperLimitV));
          }
        } else if (!lastValidRef.current) {
          setLoadError("Unable to load grid voltage readings right now.");
        }
      } catch {
        if (!lastValidRef.current) {
          setLoadError("Network error while loading grid voltage monitoring.");
        }
      } finally {
        setLoading(false);
        setSyncing(false);
      }
    },
    [userId, range]
  );

  useEffect(() => {
    void loadData({ targetRange: range });
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadData({ targetRange: range });
      }
    }, 60_000);
    return () => window.clearInterval(id);
  }, [range, loadData]);

  const handleManualSync = async () => {
    await Promise.all([loadData({ force: true }), refreshLive()]);
  };

  const handleExportCsv = () => {
    if (!data) return;
    const rows: string[] = [
      "timestamp,label,voltage_v,current_a,status,limit_v,timezone",
      ...data.trend.map((pt) =>
        [
          `"${pt.timestampIso}"`,
          `"${pt.fullLabel.replace(/"/g, '""')}"`,
          pt.voltageV.toFixed(1),
          pt.currentA.toFixed(2),
          pt.status,
          data.limits.upperLimitV.toFixed(1),
          data.timezone,
        ].join(",")
      ),
    ];
    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `suniq-grid-voltage-${data.localDate}-${data.range}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleSaveLimits = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextNominal = Number(nominalInput);
    const nextWarning = Number(warningInput);
    const nextLimit = Number(limitInput);

    if (
      !Number.isFinite(nextNominal) ||
      !Number.isFinite(nextWarning) ||
      !Number.isFinite(nextLimit)
    ) {
      setLimitMessage({ type: "err", text: "Enter valid numeric voltage values." });
      return;
    }
    if (nextWarning > nextLimit) {
      setLimitMessage({
        type: "err",
        text: "Warning margin must be less than or equal to the upper voltage limit.",
      });
      return;
    }

    setSavingLimits(true);
    setLimitMessage(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          voltageNominal: nextNominal,
          voltageWarning: nextWarning,
          voltageThreshold: nextLimit,
        }),
      });
      if (!res.ok) {
        setLimitMessage({ type: "err", text: "Failed to save voltage limits." });
        return;
      }
      dirtyLimitsRef.current = false;
      invalidateClientCache(userId, "grid-voltage:");
      invalidateClientCache(userId, "dashboard:");
      invalidateClientCache(userId, "settings");
      await Promise.all([loadData({ force: true }), refreshLive()]);
      setLimitMessage({
        type: "ok",
        text: "Saved — synced across Grid Voltage, Overview, 3D simulation, and /api/widget/summary.",
      });
    } catch {
      setLimitMessage({ type: "err", text: "Network error while saving limits." });
    } finally {
      setSavingLimits(false);
    }
  };

  // Overlay fresher live telemetry only when valid (never flash 0 V on hiccups)
  const effectiveLiveV =
    liveData && liveData.ok && !liveData.stale && liveData.metrics.gridVoltageV > 0
      ? roundTo(liveData.metrics.gridVoltageV, 1)
      : data?.live.acVoltageV ?? 0;
  const effectiveLiveA =
    liveData && liveData.ok && !liveData.stale
      ? roundTo(
          liveData.metrics.acCurrentA > 0
            ? liveData.metrics.acCurrentA
            : liveData.metrics.gridCurrentA,
          2
        )
      : data?.live.acCurrentA ?? 0;
  const isStale = Boolean(
    (liveData && liveData.stale) || (data && data.isStale && !(liveData && liveData.ok && !liveData.stale))
  );

  const limits = data?.limits;
  const effectiveHeadroomV =
    limits && effectiveLiveV > 0
      ? roundTo(limits.upperLimitV - effectiveLiveV, 1)
      : null;

  const effectiveStatus: GridVoltageApiPayload["status"] = useMemo(() => {
    if (!limits || effectiveLiveV <= 0) return "Standby";
    if (effectiveLiveV >= limits.upperLimitV) return "Over-Voltage Alert";
    if (effectiveLiveV < limits.lowerSafeV) return "Under-Voltage";
    if (effectiveLiveV >= limits.warningV) return "Approaching Limit";
    return "Normal";
  }, [limits, effectiveLiveV]);

  const filteredEvents = useMemo(() => {
    if (!data) return [];
    const list =
      eventFilter === "all"
        ? data.events
        : data.events.filter((ev) => ev.eventType === eventFilter);
    return [...list].sort((a, b) => {
      if (eventSort === "highest") return b.voltageV - a.voltageV;
      const ta = new Date(a.timestampIso).getTime();
      const tb = new Date(b.timestampIso).getTime();
      return eventSort === "oldest" ? ta - tb : tb - ta;
    });
  }, [data, eventFilter, eventSort]);

  if (loading && !data) {
    return <PageLoader cards={4} />;
  }

  if (!data || !limits) {
    return (
      <div className="rounded-xl liquid-card p-8 text-center space-y-3">
        <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
          {loadError || "Grid voltage telemetry is unavailable right now."}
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

  // Gauge scale spans safely beyond lowerSafeV and upperLimitV
  const gaugeMin = Math.floor((limits.lowerSafeV - 15) / 10) * 10;
  const gaugeMax = Math.ceil((limits.upperLimitV + 12) / 10) * 10;
  const toGaugePct = (v: number) =>
    Math.min(100, Math.max(0, ((v - gaugeMin) / Math.max(1, gaugeMax - gaugeMin)) * 100));

  const lowerPct = toGaugePct(limits.lowerSafeV);
  const warningPct = toGaugePct(limits.warningV);
  const limitPct = toGaugePct(limits.upperLimitV);
  const nominalPct = toGaugePct(limits.nominalV);
  const needlePct = effectiveLiveV > 0 ? toGaugePct(effectiveLiveV) : null;

  const badgeTone = statusTone(effectiveStatus);
  const chartMinY = Math.min(
    gaugeMin,
    ...(data.trend.length ? data.trend.map((p) => p.minVoltageV ?? p.voltageV) : [limits.lowerSafeV])
  );
  const chartMaxY = Math.max(
    gaugeMax,
    ...(data.trend.length ? data.trend.map((p) => p.maxVoltageV ?? p.voltageV) : [limits.upperLimitV])
  );

  return (
    <div className="space-y-5">
      {/* 1. Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-50 flex items-center gap-2">
              <Activity className="h-4 w-4 text-emerald-500" />
              Grid Voltage Monitoring
            </h1>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                badgeTone === "red"
                  ? "border-red-500/35 bg-red-500/15 text-red-600 dark:text-red-400"
                  : badgeTone === "amber"
                  ? "border-amber-500/35 bg-amber-500/15 text-amber-600 dark:text-amber-400"
                  : badgeTone === "emerald"
                  ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
                  : "border-slate-500/30 bg-slate-500/10 text-slate-600 dark:text-slate-300"
              }`}
            >
              {effectiveStatus}
            </span>
            {isStale && (
              <span className="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                Stale
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
            {data.plantName} · {data.localDate} ({data.tzAbbr}) · Last updated{" "}
            {data.lastUpdatedLabel}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 print:hidden">
          <button
            type="button"
            onClick={() => void handleManualSync()}
            disabled={syncing}
            className="liquid-press inline-flex items-center gap-1.5 rounded-lg liquid-subcard px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-emerald-500 ${syncing ? "animate-spin" : ""}`} />
            Sync
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={data.trend.length === 0}
            className="liquid-press inline-flex items-center gap-1.5 rounded-lg liquid-subcard px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="liquid-press inline-flex items-center gap-1.5 rounded-lg liquid-subcard px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            <Printer className="h-3.5 w-3.5" />
            PDF
          </button>
        </div>
      </div>

      {/* 2. Primary Voltage KPI Strip */}
      <section aria-label="Primary Grid Voltage Metrics">
        <div
          className={`grid grid-cols-2 ${
            data.live.frequencyHz !== null || data.live.powerFactor !== null
              ? "lg:grid-cols-5"
              : "lg:grid-cols-4"
          } gap-3 items-stretch`}
        >
          <MetricCard
            label="Live AC Grid"
            value={
              effectiveLiveV > 0
                ? `${effectiveLiveV.toFixed(1)} V`
                : "--"
            }
            badgeText={data.live.isThreePhase ? "3-PHASE" : "1-PHASE"}
            badgeTone={badgeTone}
            valueToneClass={
              badgeTone === "red"
                ? "text-red-600 dark:text-red-400"
                : badgeTone === "amber"
                ? "text-amber-600 dark:text-amber-400"
                : badgeTone === "emerald"
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-slate-900 dark:text-slate-50"
            }
            statusLine={`Current ${effectiveLiveA.toFixed(2)} A`}
          />

          <MetricCard
            label="Limit & Headroom"
            value={`${limits.upperLimitV.toFixed(1)} V`}
            badgeText={
              effectiveHeadroomV === null
                ? "STANDBY"
                : effectiveHeadroomV < 0
                ? `+${Math.abs(effectiveHeadroomV).toFixed(1)}V OVER`
                : `${effectiveHeadroomV.toFixed(1)}V left`
            }
            badgeTone={
              effectiveHeadroomV === null
                ? "neutral"
                : effectiveHeadroomV < 0
                ? "red"
                : effectiveLiveV >= limits.warningV
                ? "amber"
                : "emerald"
            }
            statusLine={`Safe ${limits.lowerSafeV.toFixed(0)}–${limits.warningV.toFixed(0)} V · Nom ${limits.nominalV.toFixed(0)} V`}
          />

          <MetricCard
            label={`Today High / Low`}
            value={
              data.todayStats.peakVoltageV !== null
                ? `${data.todayStats.peakVoltageV.toFixed(1)} / ${
                    data.todayStats.minVoltageV !== null
                      ? data.todayStats.minVoltageV.toFixed(1)
                      : "--"
                  } V`
                : "--"
            }
            statusLine={
              data.todayStats.peakTimeLabel && data.todayStats.minTimeLabel
                ? `Hi ${data.todayStats.peakTimeLabel} · Lo ${data.todayStats.minTimeLabel}`
                : `${data.todayStats.samplesCount} samples (${data.tzAbbr})`
            }
          />

          <MetricCard
            label="Threshold Events Today"
            value={String(data.todayStats.thresholdEventsCount)}
            badgeText={
              data.todayStats.overVoltageEventsCount > 0
                ? `${data.todayStats.overVoltageEventsCount} OVER`
                : "SAFE"
            }
            badgeTone={
              data.todayStats.overVoltageEventsCount > 0
                ? "red"
                : data.todayStats.warningEventsCount > 0
                ? "amber"
                : "emerald"
            }
            statusLine={`Warn ${data.todayStats.warningEventsCount} · Under ${data.todayStats.underVoltageEventsCount}`}
          />

          {(data.live.frequencyHz !== null || data.live.powerFactor !== null) && (
            <MetricCard
              label="Frequency / PF"
              value={
                data.live.frequencyHz !== null
                  ? `${data.live.frequencyHz.toFixed(2)} Hz`
                  : `PF ${data.live.powerFactor?.toFixed(2)}`
              }
              statusLine={
                data.live.powerFactor !== null
                  ? `Power Factor ${data.live.powerFactor.toFixed(2)}`
                  : `AC grid frequency`
              }
            />
          )}
        </div>

        {/* Multi-phase breakdown shown ONLY when real L2/L3 values exist */}
        {data.live.isThreePhase && (
          <div className="mt-3 grid grid-cols-3 gap-2.5">
            {data.live.phases.map((p) => (
              <div
                key={p.phase}
                className="rounded-lg liquid-subcard px-3 py-2 flex items-center justify-between text-xs tabular-nums"
              >
                <span className="font-semibold text-slate-600 dark:text-slate-300">
                  {p.phase}
                </span>
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  {p.voltageV.toFixed(1)} V · {p.currentA.toFixed(2)} A
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 3. Visual Voltage Safety Gauge */}
      <section
        aria-label="Voltage Safety Gauge"
        className="rounded-xl liquid-card p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Voltage Safety Gauge
          </h2>
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
            Live:{" "}
            <strong
              className={
                badgeTone === "red"
                  ? "text-red-600 dark:text-red-400"
                  : badgeTone === "amber"
                  ? "text-amber-600 dark:text-amber-400"
                  : badgeTone === "emerald"
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-slate-700 dark:text-slate-200"
              }
            >
              {effectiveLiveV > 0 ? `${effectiveLiveV.toFixed(1)} V` : "Standby"}
            </strong>{" "}
            / {limits.upperLimitV.toFixed(1)} V cutoff
          </span>
        </div>

        <div className="relative pt-5 pb-2">
          {/* Segmented Horizontal Safety Bar */}
          <div className="relative h-3.5 w-full rounded-full overflow-hidden flex bg-slate-800/70">
            <div
              className="h-full bg-red-500/55"
              style={{ width: `${lowerPct}%` }}
              title={`Under-voltage (< ${limits.lowerSafeV} V)`}
            />
            <div
              className="h-full bg-emerald-500/70"
              style={{ width: `${Math.max(0, warningPct - lowerPct)}%` }}
              title={`Safe band (${limits.lowerSafeV}–${limits.warningV} V)`}
            />
            <div
              className="h-full bg-amber-500/75"
              style={{ width: `${Math.max(0, limitPct - warningPct)}%` }}
              title={`Warning zone (${limits.warningV}–${limits.upperLimitV} V)`}
            />
            <div
              className="h-full bg-red-600/80"
              style={{ width: `${Math.max(0, 100 - limitPct)}%` }}
              title={`Over-voltage cutoff (>= ${limits.upperLimitV} V)`}
            />
          </div>

          {/* Nominal Tick */}
          <div
            className="absolute top-4 h-5 w-px bg-white/70"
            style={{ left: `${nominalPct}%` }}
          />

          {/* Live Reading Needle Marker */}
          {needlePct !== null && (
            <div
              className="absolute top-1 -translate-x-1/2 flex flex-col items-center transition-all duration-300"
              style={{ left: `${needlePct}%` }}
            >
              <span className="h-2 w-2 rotate-45 bg-white border border-slate-900" />
              <span className="h-6 w-0.5 bg-white shadow" />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
          <span>Min {gaugeMin} V</span>
          <span className="text-emerald-600 dark:text-emerald-400">
            Safe ≥ {limits.lowerSafeV.toFixed(0)} V
          </span>
          <span>Nominal {limits.nominalV.toFixed(0)} V</span>
          <span className="text-amber-600 dark:text-amber-400">
            Warn {limits.warningV.toFixed(1)} V
          </span>
          <span className="text-red-600 dark:text-red-400 font-semibold">
            Limit {limits.upperLimitV.toFixed(1)} V
          </span>
        </div>
      </section>

      {/* 4. Full-Width Voltage Trend Chart & Safe Zone Band */}
      <section
        aria-label="Grid Voltage Trend Chart"
        className="rounded-xl liquid-card p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              Voltage Trend &amp; Safe Operating Band
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Timestamps shown in plant local time ({data.timezone}).
            </p>
          </div>

          <div className="inline-flex items-center rounded-lg liquid-subcard p-0.5 print:hidden">
            {(
              [
                { id: "today", label: "Today" },
                { id: "7d", label: "7 Days" },
                { id: "30d", label: "30 Days" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`liquid-press rounded-md px-3 py-1 text-xs font-medium ${
                  range === opt.id
                    ? "bg-emerald-600 text-white"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {data.trend.length === 0 ? (
          <div className="h-[240px] rounded-lg liquid-subcard flex items-center justify-center p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            {data.historyAvailability.message ||
              "No voltage telemetry recorded for this period yet."}
          </div>
        ) : (
          <div className="w-full min-w-0 h-[280px] sm:h-[320px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={data.trend}
                margin={{ top: 10, right: 12, left: -10, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="rgba(148,163,184,0.16)"
                  vertical={false}
                />
                {/* Safe Operating Band */}
                <ReferenceArea
                  y1={limits.lowerSafeV}
                  y2={limits.warningV}
                  fill="#10b981"
                  fillOpacity={0.07}
                />
                <ReferenceArea
                  y1={limits.warningV}
                  y2={limits.upperLimitV}
                  fill="#f59e0b"
                  fillOpacity={0.07}
                />
                <ReferenceLine
                  y={limits.warningV}
                  stroke="#f59e0b"
                  strokeDasharray="4 4"
                  strokeWidth={1.25}
                />
                <ReferenceLine
                  y={limits.upperLimitV}
                  stroke="#ef4444"
                  strokeDasharray="4 4"
                  strokeWidth={1.75}
                />
                <ReferenceLine
                  y={limits.lowerSafeV}
                  stroke="#64748b"
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10, fill: "#94a3b8" }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={28}
                />
                <YAxis
                  domain={[Math.floor(chartMinY), Math.ceil(chartMaxY)]}
                  tick={{ fontSize: 10, fill: "#94a3b8" }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `${v}V`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#0f1623",
                    border: "1px solid rgba(148, 163, 184, 0.22)",
                    borderRadius: "10px",
                    fontSize: "11px",
                    color: "#f1f5f9",
                  }}
                  labelFormatter={(_, payload) =>
                    String(payload?.[0]?.payload?.fullLabel ?? "")
                  }
                  formatter={(value) => [`${Number(value).toFixed(1)} V`, "Grid Voltage"]}
                />
                <Line
                  type="monotone"
                  dataKey="voltageV"
                  stroke="#10b981"
                  strokeWidth={2}
                  dot={range !== "today"}
                  activeDot={{ r: 4, fill: "#10b981" }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* 5. Voltage Events & Threshold Breach Log Table */}
      <section
        aria-label="Voltage Events Log"
        className="rounded-xl liquid-card p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Voltage Events &amp; Threshold Breach Log
          </h2>

          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <select
              value={eventFilter}
              onChange={(e) => setEventFilter(e.target.value as EventFilter)}
              aria-label="Filter voltage events"
              className="rounded-lg liquid-subcard px-2.5 py-1 text-xs text-slate-700 dark:text-slate-200"
            >
              <option value="all">All events</option>
              <option value="Over-Voltage">Over-Voltage</option>
              <option value="Warning Margin">Warning Margin</option>
              <option value="Under-Voltage">Under-Voltage</option>
              <option value="Power Cut">Power Cut</option>
            </select>

            <select
              value={eventSort}
              onChange={(e) => setEventSort(e.target.value as EventSort)}
              aria-label="Sort voltage events"
              className="rounded-lg liquid-subcard px-2.5 py-1 text-xs text-slate-700 dark:text-slate-200"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="highest">Highest voltage</option>
            </select>
          </div>
        </div>

        {filteredEvents.length === 0 ? (
          <div className="rounded-lg liquid-subcard p-6 text-center space-y-1">
            <CheckCircle2 className="h-5 w-5 text-emerald-500 mx-auto" />
            <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
              No voltage alerts recorded
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Grid voltage stayed within configured safe limits for this range.
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-[var(--suniq-border)]">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="bg-[var(--suniq-subsurface)] text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-[var(--suniq-border)]">
                <tr>
                  <th className="px-3 py-2.5">Timestamp ({data.tzAbbr})</th>
                  <th className="px-3 py-2.5">Event</th>
                  <th className="px-3 py-2.5">Voltage</th>
                  <th className="px-3 py-2.5">vs. Limit</th>
                  <th className="px-3 py-2.5">Duration</th>
                  <th className="px-3 py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--suniq-border)]">
                {filteredEvents.map((ev) => {
                  const isOver = ev.eventType === "Over-Voltage";
                  const isWarn = ev.eventType === "Warning Margin";
                  const isUnder = ev.eventType === "Under-Voltage" || ev.eventType === "Power Cut";
                  return (
                    <tr key={ev.id} className="hover:bg-white/[0.02]">
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-700 dark:text-slate-200">
                        {ev.localTimeLabel}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                            isOver || isUnder
                              ? "border-red-500/35 bg-red-500/12 text-red-600 dark:text-red-400"
                              : isWarn
                              ? "border-amber-500/35 bg-amber-500/12 text-amber-600 dark:text-amber-400"
                              : "border-emerald-500/35 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
                          }`}
                        >
                          {isOver ? (
                            <ShieldAlert className="h-3 w-3" />
                          ) : (
                            <AlertTriangle className="h-3 w-3" />
                          )}
                          {ev.eventType}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap font-semibold">
                        {ev.voltageV.toFixed(1)} V
                        {ev.currentA !== null ? ` · ${ev.currentA.toFixed(2)} A` : ""}
                      </td>
                      <td
                        className={`px-3 py-2.5 whitespace-nowrap font-medium ${
                          ev.deltaFromLimitV >= 0
                            ? "text-red-600 dark:text-red-400"
                            : "text-slate-500 dark:text-slate-400"
                        }`}
                      >
                        {ev.deltaFromLimitV >= 0 ? "+" : ""}
                        {ev.deltaFromLimitV.toFixed(1)} V
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-500 dark:text-slate-400">
                        {ev.durationLabel}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300 max-w-xs truncate">
                        {ev.note}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 6. Linked Voltage Limit Settings Control */}
      <section
        id="limits"
        aria-label="Voltage Limit Settings"
        className="rounded-xl liquid-card p-4 sm:p-5 space-y-3 print:hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-emerald-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              Configured Voltage Limits (Shared Plant Config)
            </h2>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Updates Grid Voltage, Overview, 3D simulation &amp; /api/widget/summary
          </span>
        </div>

        <form
          onSubmit={handleSaveLimits}
          className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
        >
          <label className="space-y-1">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Nominal (V)
            </span>
            <input
              type="number"
              step="1"
              min="100"
              max="280"
              value={nominalInput}
              onChange={(e) => {
                dirtyLimitsRef.current = true;
                setNominalInput(e.target.value);
              }}
              className="w-full rounded-lg liquid-subcard px-3 py-2 text-xs tabular-nums"
            />
          </label>

          <label className="space-y-1">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Warning Margin (V)
            </span>
            <input
              type="number"
              step="0.5"
              min="100"
              max="280"
              value={warningInput}
              onChange={(e) => {
                dirtyLimitsRef.current = true;
                setWarningInput(e.target.value);
              }}
              className="w-full rounded-lg liquid-subcard px-3 py-2 text-xs tabular-nums"
            />
          </label>

          <label className="space-y-1">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Upper Limit (V)
            </span>
            <input
              type="number"
              step="0.5"
              min="110"
              max="300"
              value={limitInput}
              onChange={(e) => {
                dirtyLimitsRef.current = true;
                setLimitInput(e.target.value);
              }}
              className="w-full rounded-lg liquid-subcard px-3 py-2 text-xs tabular-nums"
            />
          </label>

          <button
            type="submit"
            disabled={savingLimits}
            className="liquid-press inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-medium px-4 py-2"
          >
            <Save className="h-3.5 w-3.5" />
            {savingLimits ? "Saving..." : "Save Limits"}
          </button>
        </form>

        {limitMessage && (
          <div
            className={`text-xs font-medium ${
              limitMessage.type === "ok"
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-red-600 dark:text-red-400"
            }`}
          >
            {limitMessage.text}
          </div>
        )}
      </section>
    </div>
  );
}
