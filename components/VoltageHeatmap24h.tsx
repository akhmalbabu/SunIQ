"use client";

import { useState } from "react";
import { Activity } from "lucide-react";
import type {
  VoltageHeatmap24hSummary,
  VoltageHeatmapHour,
} from "@/lib/grid-loss-tracker";

function cellStyleClass(hour: VoltageHeatmapHour): string {
  switch (hour.tier) {
    case "spike":
      return "border-red-500/45 bg-red-500/20 text-red-800 dark:text-red-200";
    case "elevated":
      return "border-amber-500/45 bg-amber-500/20 text-amber-800 dark:text-amber-200";
    case "safe":
      return "border-emerald-500/35 bg-emerald-500/18 text-emerald-800 dark:text-emerald-200";
    case "power_cut":
      return "border-slate-400/35 bg-slate-500/15 text-slate-700 dark:text-zinc-300";
    default:
      return "border-slate-300/45 dark:border-white/[0.08] bg-white/35 dark:bg-white/[0.03] text-slate-400 dark:text-zinc-500";
  }
}

export function VoltageHeatmap24h({
  heatmap,
  dateLabel,
}: {
  heatmap: VoltageHeatmap24hSummary;
  dateLabel: string;
}) {
  const [selectedHour, setSelectedHour] = useState<VoltageHeatmapHour | null>(null);

  return (
    <section className="rounded-2xl liquid-card p-3.5 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Activity className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <h2 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-zinc-50 truncate">
            24-Hour KSEB Grid Voltage Heatmap ({dateLabel})
          </h2>
        </div>

        <span className="text-[11px] font-semibold text-slate-700 dark:text-zinc-200 tabular-nums">
          {heatmap.summaryText}
        </span>
      </div>

      {/* 24-Hour (12 AM – 11 PM) Tile Grid */}
      <div className="grid grid-cols-6 sm:grid-cols-8 lg:grid-cols-12 gap-1.5">
        {heatmap.hours.map((h) => {
          const isSelected = selectedHour?.hour === h.hour;
          return (
            <button
              key={h.hour}
              type="button"
              onClick={() =>
                setSelectedHour((prev) => (prev?.hour === h.hour ? null : h))
              }
              title={`${h.timeLabel12h}: ${
                h.peakVoltageV !== null ? `${h.peakVoltageV.toFixed(1)}V peak` : "No data"
              }`}
              className={`liquid-press rounded-xl border px-1.5 py-2 flex flex-col items-center justify-center gap-0.5 tabular-nums transition ${cellStyleClass(
                h
              )} ${isSelected ? "ring-2 ring-slate-900 dark:ring-white" : ""}`}
            >
              <span className="text-[10px] font-medium opacity-80">
                {h.shortLabel}
              </span>
              <span className="text-[11px] font-bold">
                {h.tier === "no_data"
                  ? "--"
                  : h.tier === "power_cut"
                  ? "0V"
                  : `${Math.round(h.peakVoltageV ?? 0)}V`}
              </span>
            </button>
          );
        })}
      </div>

      {/* Interactive Hour Detail + Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[10px] sm:text-[11px] text-slate-600 dark:text-zinc-400">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500/70" />
            Safe (215–249V)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-amber-500/75" />
            Elevated (250–253V)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-red-500/80" />
            Spike Risk (&gt;253V)
          </span>
        </div>

        {selectedHour && (
          <span className="font-semibold text-slate-800 dark:text-zinc-200 tabular-nums">
            {selectedHour.timeLabel12h}:{" "}
            {selectedHour.tier === "no_data"
              ? "No samples"
              : selectedHour.tier === "power_cut"
              ? "Grid Offline (0V)"
              : `Peak ${selectedHour.peakVoltageV?.toFixed(1)}V · Avg ${selectedHour.avgVoltageV?.toFixed(1)}V (${selectedHour.sampleCount} pts)`}
          </span>
        )}
      </div>
    </section>
  );
}
