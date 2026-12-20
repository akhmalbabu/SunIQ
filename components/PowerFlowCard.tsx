"use client";

import { Activity, ArrowRight, Sun, Sunrise, Sunset, Zap } from "lucide-react";

interface PowerFlowCardProps {
  externalCtInstalled: boolean;
  generationPowerW: number;
  dcInputW: number;
  efficiencyPct: number;
  consumptionPowerW: number | null;
  exportPowerW: number;
  importPowerW: number;
  sunrise12h: string;
  sunset12h: string;
  solarProgress: number;
  localTimeLabel: string;
  timezoneLabel: string;
  capacityKw: number;
  isVoltageAlert?: boolean;
  acVoltage: number;
  voltageLimit: number;
}

function formatKw(watts: number): string {
  const safe = Number.isFinite(watts) ? Math.max(0, watts) : 0;
  return `${(safe / 1000).toFixed(2)} kW`;
}

export function PowerFlowCard({
  externalCtInstalled,
  generationPowerW,
  dcInputW,
  efficiencyPct,
  consumptionPowerW,
  exportPowerW,
  importPowerW,
  sunrise12h,
  sunset12h,
  solarProgress,
  localTimeLabel,
  timezoneLabel,
  capacityKw,
  isVoltageAlert = false,
  acVoltage,
  voltageLimit,
}: PowerFlowCardProps) {
  const clampedProgress = Math.min(
    100,
    Math.max(0, Math.round((Number.isFinite(solarProgress) ? solarProgress : 0) * 100))
  );
  const isGenerating = generationPowerW >= 25;
  const loadPct =
    capacityKw > 0
      ? Math.min(100, Math.round((Math.max(0, generationPowerW) / (capacityKw * 1000)) * 100))
      : 0;

  return (
    <section
      aria-label="Energy Flow and Solar Day Progress"
      className="rounded-xl liquid-card p-4 sm:p-5 space-y-4"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sun className="h-4 w-4 text-amber-500" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Live Energy Flow &amp; Sun Progress
          </h2>
        </div>

        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
          {localTimeLabel} · {timezoneLabel}
        </span>
      </div>

      {/* Simple Horizontal Power Flow Nodes */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-stretch">
        {/* Node 1: Solar PV DC */}
        <div className="rounded-lg liquid-subcard p-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Solar PV (DC)
            </div>
            <div
              className={`text-base font-semibold tabular-nums mt-0.5 ${
                dcInputW > 20
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-slate-700 dark:text-slate-300"
              }`}
            >
              {formatKw(dcInputW)}
            </div>
          </div>
          <Zap
            className={`h-4 w-4 shrink-0 ${
              dcInputW > 20 ? "text-amber-500" : "text-slate-400"
            }`}
          />
        </div>

        {/* Node 2: Inverter AC */}
        <div className="rounded-lg liquid-subcard p-3 flex items-center justify-between gap-2 relative">
          <ArrowRight className="hidden sm:block absolute -left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 bg-[var(--suniq-surface)] rounded-full" />
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Inverter Output (AC)
            </div>
            <div
              className={`text-base font-semibold tabular-nums mt-0.5 ${
                isGenerating
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-slate-700 dark:text-slate-300"
              }`}
            >
              {formatKw(generationPowerW)}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
              {efficiencyPct > 0 ? `${efficiencyPct.toFixed(1)}% eff · ` : ""}
              {loadPct}% of {capacityKw.toFixed(1)} kWp
            </div>
          </div>
          <Activity
            className={`h-4 w-4 shrink-0 ${
              isGenerating ? "text-emerald-500" : "text-slate-400"
            }`}
          />
        </div>

        {/* Node 3: Grid / Load */}
        <div className="rounded-lg liquid-subcard p-3 flex items-center justify-between gap-2 relative">
          <ArrowRight className="hidden sm:block absolute -left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 bg-[var(--suniq-surface)] rounded-full" />
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {externalCtInstalled && importPowerW > 15
                ? "Grid Import"
                : "Grid Export"}
            </div>
            <div
              className={`text-base font-semibold tabular-nums mt-0.5 ${
                isVoltageAlert
                  ? "text-red-600 dark:text-red-400"
                  : exportPowerW > 15
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-slate-700 dark:text-slate-300"
              }`}
            >
              {externalCtInstalled && importPowerW > 15
                ? formatKw(importPowerW)
                : formatKw(exportPowerW)}
            </div>
            <div
              className={`text-[10px] tabular-nums ${
                isVoltageAlert
                  ? "text-red-600 dark:text-red-400 font-medium"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              {acVoltage > 0 ? `${acVoltage.toFixed(1)} V` : "--"} · Limit{" "}
              {voltageLimit.toFixed(1)} V
              {externalCtInstalled && consumptionPowerW !== null
                ? ` · Load ${formatKw(consumptionPowerW)}`
                : ""}
            </div>
          </div>
          <span
            className={`h-2.5 w-2.5 rounded-full shrink-0 ${
              isVoltageAlert
                ? "bg-red-500"
                : exportPowerW > 15
                ? "bg-emerald-500"
                : "bg-slate-400"
            }`}
          />
        </div>
      </div>

      {/* Sunrise-to-Sunset Day Progress Bar */}
      <div className="space-y-1.5 pt-1">
        <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
          <span className="inline-flex items-center gap-1">
            <Sunrise className="h-3.5 w-3.5 text-amber-500" />
            {sunrise12h}
          </span>
          <span className="text-slate-700 dark:text-slate-200 font-semibold">
            {clampedProgress}% of daylight elapsed
          </span>
          <span className="inline-flex items-center gap-1">
            {sunset12h}
            <Sunset className="h-3.5 w-3.5 text-slate-400" />
          </span>
        </div>

        <div className="relative w-full h-2 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
          <div
            className="h-full rounded-full bg-amber-500 dark:bg-amber-400 transition-all duration-500"
            style={{ width: `${clampedProgress}%` }}
          />
        </div>
      </div>
    </section>
  );
}
