"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowLeft, ArrowRight, BarChart3 } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import {
  fetchWithClientCache,
  getClientCache,
  setClientCache,
} from "@/lib/client-cache";
import { shiftIstDate } from "@/lib/time";

type AnalysisMode = "day" | "month" | "year" | "lifetime";

interface AnalysisChartBar {
  label: string;
  generation: number;
  exportVal: number;
  importVal: number;
}

interface AnalysisApiResponse {
  mode: AnalysisMode;
  periodKey: string;
  periodLabel: string;
  canPrev: boolean;
  canNext: boolean;
  unit: "W" | "kWh";
  totals: {
    generationKwh: number;
    exportKwh: number;
    importKwh: number;
  };
  chart: AnalysisChartBar[];
  plantStartDate: string | null;
}

const MODE_TABS: Array<{ id: AnalysisMode; label: string }> = [
  { id: "day", label: "Day" },
  { id: "month", label: "Month" },
  { id: "year", label: "Year" },
  { id: "lifetime", label: "Lifetime" },
];

function stepMonthYm(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const idx = y * 12 + (m - 1) + delta;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${ny}-${String(nm).padStart(2, "0")}`;
}

export function AnalysisSection() {
  const { user } = useAuth();
  const userId = user?.id;

  const savedMode = getClientCache<AnalysisMode>(userId, "ui:analysis:mode") ?? "day";
  const savedTargets = getClientCache<Record<AnalysisMode, string | null>>(
    userId,
    "ui:analysis:targets"
  ) ?? {
    day: null,
    month: null,
    year: null,
    lifetime: "lifetime",
  };
  const initialCached = getClientCache<AnalysisApiResponse>(
    userId,
    `analysis:${savedMode}:${savedTargets[savedMode] ?? "current"}`
  );

  const [mode, setMode] = useState<AnalysisMode>(savedMode);
  const [targets, setTargets] =
    useState<Record<AnalysisMode, string | null>>(savedTargets);
  const [data, setData] = useState<AnalysisApiResponse | null>(initialCached);
  const [loading, setLoading] = useState(!initialCached);
  const [fetching, setFetching] = useState(false);

  const loadAnalysis = useCallback(
    async (activeMode: AnalysisMode, targetVal: string | null) => {
      const cacheKey = `analysis:${activeMode}:${targetVal ?? "current"}`;
      try {
        const params = new URLSearchParams({ mode: activeMode });
        if (targetVal) params.set("target", targetVal);

        const json = await fetchWithClientCache<AnalysisApiResponse | null>(
          userId,
          cacheKey,
          async () => {
            const res = await fetch(`/api/analysis?${params.toString()}`, {
              cache: "no-store",
            });
            if (!res.ok) return null;
            return (await res.json()) as AnalysisApiResponse;
          }
        );

        if (json) {
          setClientCache(userId, `analysis:${json.mode}:${json.periodKey}`, json);
          if (!targetVal) {
            setClientCache(userId, `analysis:${json.mode}:current`, json);
          }
          setData(json);
          setTargets((prev) => {
            const next = { ...prev, [json.mode]: json.periodKey };
            setClientCache(userId, "ui:analysis:targets", next);
            return next;
          });
        }
      } finally {
        setLoading(false);
        setFetching(false);
      }
    },
    [userId]
  );

  useEffect(() => {
    void loadAnalysis(savedMode, savedTargets[savedMode]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadAnalysis]);

  const handleModeChange = (nextMode: AnalysisMode) => {
    setMode(nextMode);
    setClientCache(userId, "ui:analysis:mode", nextMode);
    const targetVal = targets[nextMode];
    const cached = getClientCache<AnalysisApiResponse>(
      userId,
      `analysis:${nextMode}:${targetVal ?? "current"}`
    );
    if (cached) {
      setData(cached);
      setLoading(false);
    } else {
      setFetching(true);
    }
    void loadAnalysis(nextMode, targetVal);
  };

  const handleStep = (delta: number) => {
    if (!data || mode === "lifetime") return;
    let nextTarget: string | null = null;
    if (mode === "day") {
      nextTarget = shiftIstDate(data.periodKey, delta);
    } else if (mode === "month") {
      nextTarget = stepMonthYm(data.periodKey, delta);
    } else if (mode === "year") {
      nextTarget = String(Number(data.periodKey) + delta);
    }
    if (!nextTarget) return;
    setTargets((prev) => {
      const next = { ...prev, [mode]: nextTarget };
      setClientCache(userId, "ui:analysis:targets", next);
      return next;
    });
    const cached = getClientCache<AnalysisApiResponse>(
      userId,
      `analysis:${mode}:${nextTarget}`
    );
    if (cached) {
      setData(cached);
      setLoading(false);
    } else {
      setFetching(true);
    }
    void loadAnalysis(mode, nextTarget);
  };

  return (
    <section
      aria-label="Multi-Period Solar Analysis"
      className="rounded-2xl liquid-card p-3.5 sm:p-5 w-full min-w-0 space-y-3"
    >
      {/* Header + Segmented Mode Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <BarChart3 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-50 truncate">
            Analysis
          </h2>
        </div>

        {/* Segmented Period Tabs */}
        <div
          role="tablist"
          aria-label="Analysis Period"
          className="grid grid-cols-4 rounded-xl liquid-subcard p-1 gap-1"
        >
          {MODE_TABS.map((tab) => {
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleModeChange(tab.id)}
                className={`liquid-press rounded-lg px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium text-center whitespace-nowrap ${
                  active
                    ? "bg-emerald-600/95 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Period Navigation Bar (Day, Month, Year — NO Calendar Widget) */}
      {mode !== "lifetime" ? (
        <div className="rounded-xl liquid-subcard px-2.5 py-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => handleStep(-1)}
            disabled={fetching || !data?.canPrev}
            className="liquid-press shrink-0 inline-flex items-center gap-1 rounded-lg liquid-subcard px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs font-medium text-slate-700 dark:text-zinc-200 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
            <span>Previous</span>
          </button>

          <div className="text-center min-w-0 px-1 text-[11px] sm:text-xs font-semibold text-slate-900 dark:text-zinc-50 tabular-nums truncate">
            {fetching ? "Loading..." : data?.periodLabel || "Loading..."}
          </div>

          <button
            type="button"
            onClick={() => handleStep(1)}
            disabled={fetching || !data?.canNext}
            className="liquid-press shrink-0 inline-flex items-center gap-1 rounded-lg liquid-subcard px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs font-medium text-slate-700 dark:text-zinc-200 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <span>Next</span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0" />
          </button>
        </div>
      ) : (
        <div className="rounded-xl liquid-subcard px-3 py-2 text-center text-[11px] sm:text-xs font-semibold text-slate-900 dark:text-zinc-50 tabular-nums">
          {data?.periodLabel || "Lifetime"}
        </div>
      )}

      {/* 3 Compact Summary Pills: Generated, Exported, Imported */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <div className="rounded-xl liquid-subcard p-2.5 sm:p-3 min-w-0">
          <div className="text-[10px] sm:text-[11px] font-medium text-slate-500 dark:text-zinc-400 truncate">
            Generated
          </div>
          <div className="mt-0.5 text-[13px] min-[375px]:text-sm sm:text-base font-bold text-emerald-600 dark:text-emerald-400 tabular-nums whitespace-nowrap truncate">
            {(data?.totals.generationKwh ?? 0).toLocaleString("en-IN")} kWh
          </div>
        </div>

        <div className="rounded-xl liquid-subcard p-2.5 sm:p-3 min-w-0">
          <div className="text-[10px] sm:text-[11px] font-medium text-slate-500 dark:text-zinc-400 truncate">
            Exported
          </div>
          <div className="mt-0.5 text-[13px] min-[375px]:text-sm sm:text-base font-bold text-slate-900 dark:text-zinc-50 tabular-nums whitespace-nowrap truncate">
            {(data?.totals.exportKwh ?? 0).toLocaleString("en-IN")} kWh
          </div>
        </div>

        <div className="rounded-xl liquid-subcard p-2.5 sm:p-3 min-w-0">
          <div className="text-[10px] sm:text-[11px] font-medium text-slate-500 dark:text-zinc-400 truncate">
            Imported
          </div>
          <div className="mt-0.5 text-[13px] min-[375px]:text-sm sm:text-base font-bold text-slate-900 dark:text-zinc-50 tabular-nums whitespace-nowrap truncate">
            {(data?.totals.importKwh ?? 0).toLocaleString("en-IN")} kWh
          </div>
        </div>
      </div>

      {/* Responsive Period Chart */}
      <div className="w-full min-w-0 overflow-hidden h-[230px] sm:h-[260px]">
        {loading || !data ? (
          <div className="h-full w-full rounded-lg bg-slate-100 dark:bg-zinc-900 animate-pulse" />
        ) : data.mode === "day" ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={data.chart}
              margin={{ top: 8, right: 6, left: -14, bottom: 0 }}
            >
              <defs>
                <linearGradient id="analysisDayGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#059669" stopOpacity={0.32} />
                  <stop offset="95%" stopColor="#059669" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="rgba(148,163,184,0.22)"
                vertical={false}
              />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10, fill: "#64748B" }}
                tickLine={false}
                axisLine={false}
                interval={3}
              />
              <YAxis
                tick={{ fontSize: 10, fill: "#64748B" }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${v}`)}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "rgba(18, 18, 21, 0.94)",
                  border: "1px solid rgba(63, 63, 70, 0.8)",
                  borderRadius: "10px",
                  fontSize: "11px",
                  color: "#F4F4F5",
                }}
                formatter={(value) => [
                  `${Math.round(Number(value)).toLocaleString("en-IN")} W`,
                  "Solar Output",
                ]}
              />
              <Area
                type="monotone"
                dataKey="generation"
                name="Solar Output"
                stroke="#059669"
                strokeWidth={2}
                fill="url(#analysisDayGrad)"
                dot={false}
                activeDot={{ r: 4 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data.chart}
              margin={{ top: 8, right: 6, left: -14, bottom: 0 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="rgba(148,163,184,0.22)"
                vertical={false}
              />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10, fill: "#64748B" }}
                tickLine={false}
                axisLine={false}
                interval={data.mode === "month" ? 2 : 0}
              />
              <YAxis
                tick={{ fontSize: 10, fill: "#64748B" }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "rgba(18, 18, 21, 0.94)",
                  border: "1px solid rgba(63, 63, 70, 0.8)",
                  borderRadius: "10px",
                  fontSize: "11px",
                  color: "#F4F4F5",
                }}
                formatter={(value, name) => [
                  `${Number(value).toFixed(1)} kWh`,
                  String(name),
                ]}
              />
              <Bar
                dataKey="generation"
                name="Generated"
                fill="#059669"
                radius={[4, 4, 0, 0]}
              />
              <Bar
                dataKey="exportVal"
                name="Exported"
                fill="#34D399"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
