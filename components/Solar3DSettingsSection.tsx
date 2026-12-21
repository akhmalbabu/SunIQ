"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cloud,
  LayoutGrid,
  Loader2,
  RotateCcw,
  Save,
  Settings,
  SlidersHorizontal,
  Zap,
} from "lucide-react";
import {
  FACING_OPTIONS,
  PanelLayoutPreferences,
  clampPanelInt,
  summarizePanelLayout,
  updateColumnRows,
  updateColumnsCount,
} from "@/lib/solar-3d-config";
import type { RoofFacingDirection } from "@/lib/sun-astronomy";

export type PanelLayoutSyncStatus = "synced" | "saving" | "error";

interface Solar3DSettingsSectionProps {
  simMode: boolean;
  onSimModeChange: (sim: boolean) => void;
  activeMinute: number;
  minScrubMin: number;
  maxScrubMin: number;
  onSimMinuteChange: (minute: number) => void;
  activeDoy: number;
  onSimDoyChange: (doy: number) => void;
  onResetLive: () => void;
  time12h: string;
  shortDateLabel: string;
  seasonLabel: string;
  sunrise12h: string;
  sunset12h: string;
  capacityKw: number;
  pvVoltageV: number;
  pvCurrentA: number;
  solarKw: number;
  simPvKw: number | null;
  onSimPvKwChange: (kw: number) => void;
  simPvVoltageV: number | null;
  onSimPvVoltageChange: (v: number) => void;
  simGridVoltageV: number | null;
  onSimGridVoltageChange: (v: number) => void;
  gridVoltageV: number;
  voltageNominalV: number;
  voltageWarningV: number;
  voltageThresholdV: number;
  prefs: PanelLayoutPreferences;
  syncStatus: PanelLayoutSyncStatus;
  showShadowProfile?: boolean;
  shadowStatusBadge?: string;
  onToggleShadowProfile?: (show: boolean) => void;
  onUpdatePanelLayout: (next: PanelLayoutPreferences) => void;
  onSavePanelLayoutNow: () => void;
}

const COLUMN_COUNT_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const ROW_COUNT_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export function Solar3DSettingsSection({
  simMode,
  onSimModeChange,
  activeMinute,
  minScrubMin,
  maxScrubMin,
  onSimMinuteChange,
  activeDoy,
  onSimDoyChange,
  onResetLive,
  time12h,
  shortDateLabel,
  seasonLabel,
  sunrise12h,
  sunset12h,
  capacityKw,
  pvVoltageV,
  pvCurrentA,
  solarKw,
  simPvKw,
  onSimPvKwChange,
  simPvVoltageV,
  onSimPvVoltageChange,
  simGridVoltageV,
  onSimGridVoltageChange,
  gridVoltageV,
  voltageNominalV,
  voltageWarningV,
  voltageThresholdV,
  prefs,
  syncStatus,
  showShadowProfile = false,
  shadowStatusBadge = "Zero Recurring Shading",
  onToggleShadowProfile,
  onUpdatePanelLayout,
  onSavePanelLayoutNow,
}: Solar3DSettingsSectionProps) {
  const [open, setOpen] = useState(false);
  const summary = summarizePanelLayout(prefs);

  const voltLevel =
    gridVoltageV >= voltageThresholdV
      ? "overvoltage"
      : gridVoltageV >= voltageWarningV
      ? "warning"
      : "normal";

  return (
    <section
      aria-label="3D Simulation and Panel Layout Settings"
      className="rounded-2xl liquid-card overflow-hidden"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="liquid-press w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-2 text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          <SlidersHorizontal className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span className="text-sm font-semibold text-slate-900 dark:text-zinc-50 truncate">
            3D Simulation &amp; Panel Layout Settings
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="hidden sm:inline text-[11px] font-medium text-slate-500 dark:text-zinc-400 tabular-nums">
            {simMode ? `Sim · ${time12h}` : "Live"} · {summary.totalPanels} Panels (
            {summary.breakdownLabel})
          </span>
          {open ? (
            <ChevronUp className="h-4 w-4 text-slate-500" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-500" />
          )}
        </div>
      </button>

      {open && (
        <div className="border-t border-white/40 dark:border-white/[0.08] p-4 sm:p-5 space-y-4">
          {/* Live vs. Interactive Simulation Mode & Voltage Controls */}
          <div className="rounded-xl liquid-subcard p-3 sm:p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-50">
                    Live Telemetry &amp; Voltage Simulation
                  </span>
                  {simMode && (
                    <span className="inline-flex items-center rounded-full border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                      Simulation Preview
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {seasonLabel} · Sunrise {sunrise12h} – Sunset {sunset12h}
                </div>
              </div>

              {/* Explicit Mode Toggle */}
              <div className="inline-flex items-center rounded-lg border border-[var(--suniq-border)] p-0.5 bg-[var(--suniq-surface)]">
                <button
                  type="button"
                  onClick={onResetLive}
                  className={`liquid-press rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                    !simMode
                      ? "bg-emerald-600 text-white"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                  }`}
                >
                  Live Telemetry
                </button>
                <button
                  type="button"
                  onClick={() => onSimModeChange(true)}
                  className={`liquid-press rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                    simMode
                      ? "bg-amber-500 text-slate-950"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                  }`}
                >
                  Interactive Simulation
                </button>
              </div>
            </div>

            {/* Configured Grid Voltage Limit Readout */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--suniq-border)] bg-[var(--suniq-surface)] px-3 py-2 text-[11px] tabular-nums">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                  <Activity
                    className={`h-3.5 w-3.5 ${
                      voltLevel === "overvoltage"
                        ? "text-red-500"
                        : voltLevel === "warning"
                        ? "text-amber-500"
                        : "text-emerald-500"
                    }`}
                  />
                  Grid:{" "}
                  <strong
                    className={
                      voltLevel === "overvoltage"
                        ? "text-red-600 dark:text-red-400"
                        : voltLevel === "warning"
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-emerald-600 dark:text-emerald-400"
                    }
                  >
                    {gridVoltageV > 0 ? `${gridVoltageV.toFixed(1)} V` : "--"}
                  </strong>
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  Nominal {voltageNominalV.toFixed(0)} V · Warn{" "}
                  {voltageWarningV.toFixed(0)} V · Limit{" "}
                  <strong className="text-red-600 dark:text-red-400">
                    {voltageThresholdV.toFixed(1)} V
                  </strong>
                </span>
              </div>

              <Link
                href="/grid-voltage#limits"
                className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
              >
                <Settings className="h-3 w-3" />
                Edit limit
              </Link>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-zinc-300 tabular-nums">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-amber-500" /> Time of Day
                  </span>
                  <span>{time12h}</span>
                </div>
                <input
                  type="range"
                  min={minScrubMin}
                  max={maxScrubMin}
                  step={5}
                  value={Math.min(maxScrubMin, Math.max(minScrubMin, activeMinute))}
                  onChange={(e) => {
                    onSimModeChange(true);
                    onSimMinuteChange(Number(e.target.value));
                  }}
                  aria-label="Simulate time of day"
                  className="w-full h-1.5 accent-amber-500 cursor-pointer"
                />
              </label>

              <label className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-zinc-300 tabular-nums">
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDays className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />{" "}
                    Date / Season
                  </span>
                  <span>{shortDateLabel}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={365}
                  step={1}
                  value={activeDoy}
                  onChange={(e) => {
                    onSimModeChange(true);
                    onSimDoyChange(Number(e.target.value));
                  }}
                  aria-label="Simulate date and season sun path"
                  className="w-full h-1.5 accent-emerald-600 cursor-pointer"
                />
              </label>
            </div>

            {/* Simulated Solar PV Power, PV Voltage & Grid Voltage Sliders */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[var(--suniq-border)]">
              <label className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-300 tabular-nums">
                  <span className="inline-flex items-center gap-1">
                    <Zap className="h-3 w-3 text-amber-500" /> Solar PV Power
                  </span>
                  <span>{(simMode && simPvKw !== null ? simPvKw : solarKw).toFixed(2)} kW</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, Number(capacityKw.toFixed(1)))}
                  step={0.1}
                  value={simMode && simPvKw !== null ? simPvKw : solarKw}
                  onChange={(e) => {
                    onSimModeChange(true);
                    onSimPvKwChange(Number(e.target.value));
                  }}
                  aria-label="Simulate solar PV power"
                  className="w-full h-1.5 accent-amber-500 cursor-pointer"
                />
              </label>

              <label className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-300 tabular-nums">
                  <span>PV String Voltage</span>
                  <span>
                    {(simMode && simPvVoltageV !== null ? simPvVoltageV : pvVoltageV).toFixed(0)} V ·{" "}
                    {pvCurrentA.toFixed(2)} A
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={550}
                  step={5}
                  value={Math.min(
                    550,
                    Math.max(0, simMode && simPvVoltageV !== null ? simPvVoltageV : pvVoltageV)
                  )}
                  onChange={(e) => {
                    onSimModeChange(true);
                    onSimPvVoltageChange(Number(e.target.value));
                  }}
                  aria-label="Simulate PV DC voltage"
                  className="w-full h-1.5 accent-amber-500 cursor-pointer"
                />
              </label>

              <label className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-300 tabular-nums">
                  <span>Grid AC Voltage</span>
                  <span
                    className={
                      voltLevel === "overvoltage"
                        ? "text-red-600 dark:text-red-400 font-semibold"
                        : voltLevel === "warning"
                        ? "text-amber-600 dark:text-amber-400 font-semibold"
                        : "text-emerald-600 dark:text-emerald-400"
                    }
                  >
                    {(simMode && simGridVoltageV !== null ? simGridVoltageV : gridVoltageV).toFixed(1)} V
                  </span>
                </div>
                <input
                  type="range"
                  min={190}
                  max={280}
                  step={0.5}
                  value={Math.min(
                    280,
                    Math.max(
                      190,
                      simMode && simGridVoltageV !== null
                        ? simGridVoltageV
                        : gridVoltageV > 0
                        ? gridVoltageV
                        : voltageNominalV
                    )
                  )}
                  onChange={(e) => {
                    onSimModeChange(true);
                    onSimGridVoltageChange(Number(e.target.value));
                  }}
                  aria-label="Simulate grid AC voltage"
                  className={`w-full h-1.5 cursor-pointer ${
                    voltLevel === "overvoltage" ? "accent-red-500" : "accent-emerald-500"
                  }`}
                />
              </label>
            </div>

            {simMode && (
              <div className="flex items-center justify-between gap-2 text-[11px] text-amber-600 dark:text-amber-400">
                <span>
                  Preview only — live saved Deye telemetry and daily totals are untouched.
                </span>
                <button
                  type="button"
                  onClick={onResetLive}
                  className="liquid-press inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0"
                >
                  <RotateCcw className="h-3 w-3" />
                  Return to Live
                </button>
              </div>
            )}

            {onToggleShadowProfile && (
              <div className="pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-white/30 dark:border-white/[0.06]">
                <span className="text-[11px] font-medium text-slate-600 dark:text-zinc-300 tabular-nums">
                  {shadowStatusBadge}
                </span>
                <label className="inline-flex items-center gap-2 cursor-pointer text-[11px] font-semibold text-slate-800 dark:text-zinc-200">
                  <input
                    type="checkbox"
                    checked={showShadowProfile}
                    onChange={(e) => onToggleShadowProfile(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-emerald-600 cursor-pointer"
                  />
                  <span>Show Shadow Profile</span>
                </label>
              </div>
            )}
          </div>

          {/* Single-Roof Column-by-Column Configurator (Account-Synced) */}
          <div className="rounded-xl liquid-subcard p-3 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-zinc-50">
                  <LayoutGrid className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Single-Roof Panel Layout</span>
                </span>
                <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                  {summary.singleRoofBadge}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {/* Account Sync Status Indicator */}
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                    syncStatus === "saving"
                      ? "border-amber-500/35 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      : syncStatus === "error"
                      ? "border-red-500/35 bg-red-500/15 text-red-700 dark:text-red-300"
                      : "border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  }`}
                >
                  {syncStatus === "saving" ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : syncStatus === "error" ? (
                    <>
                      <AlertCircle className="h-3 w-3" />
                      <span>Sync Pending</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3 w-3" />
                      <span>Synced to Account</span>
                    </>
                  )}
                </span>

                <button
                  type="button"
                  onClick={onSavePanelLayoutNow}
                  disabled={syncStatus === "saving"}
                  className="liquid-press inline-flex items-center gap-1 rounded-full border border-slate-300/70 dark:border-white/15 bg-white/70 dark:bg-white/[0.08] px-2.5 py-0.5 text-[11px] font-semibold text-slate-800 dark:text-zinc-100 disabled:opacity-60"
                >
                  <Cloud className="h-3 w-3 text-emerald-600 dark:text-emerald-400 hidden sm:inline" />
                  <Save className="h-3 w-3 text-emerald-600 dark:text-emerald-400 sm:hidden" />
                  <span>Save Layout</span>
                </button>
              </div>
            </div>

            {/* Single Roof Parameters: Columns Count + Roof Facing + Roof Tilt */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <label className="space-y-1">
                <span className="block text-[10px] font-medium text-slate-500 dark:text-zinc-400">
                  Number of Columns on Roof
                </span>
                <select
                  value={prefs.columnsCount}
                  onChange={(e) =>
                    onUpdatePanelLayout(
                      updateColumnsCount(prefs, Number(e.target.value))
                    )
                  }
                  aria-label="Number of Columns on Roof"
                  className="w-full rounded-lg liquid-subcard px-2.5 py-1.5 text-xs font-semibold tabular-nums text-slate-900 dark:text-zinc-100"
                >
                  {COLUMN_COUNT_OPTIONS.map((count) => (
                    <option key={count} value={count}>
                      {count} {count === 1 ? "Column" : "Columns"}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="block text-[10px] font-medium text-slate-500 dark:text-zinc-400">
                  Roof Facing
                </span>
                <select
                  value={prefs.facing}
                  onChange={(e) =>
                    onUpdatePanelLayout({
                      ...prefs,
                      facing: e.target.value as RoofFacingDirection,
                    })
                  }
                  aria-label="Single roof facing direction"
                  className="w-full rounded-lg liquid-subcard px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:text-zinc-100"
                >
                  {FACING_OPTIONS.map((dir) => (
                    <option key={dir} value={dir}>
                      {dir}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="block text-[10px] font-medium text-slate-500 dark:text-zinc-400">
                  Roof Tilt (0°–45°)
                </span>
                <input
                  type="number"
                  min={0}
                  max={45}
                  value={prefs.tiltDeg}
                  onChange={(e) =>
                    onUpdatePanelLayout({
                      ...prefs,
                      tiltDeg: clampPanelInt(e.target.value, 0, 45, 12),
                    })
                  }
                  aria-label="Single roof tilt angle"
                  className="w-full rounded-lg liquid-subcard px-2.5 py-1.5 text-xs font-semibold tabular-nums text-slate-900 dark:text-zinc-100"
                />
              </label>
            </div>

            {/* Per-Column Row Selectors */}
            <div className="space-y-1.5">
              <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Rows per Column (Aligned Along Bottom Eave)
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
                {prefs.rowsPerColumn.map((rowCount, colIndex) => (
                  <label
                    key={colIndex}
                    className="rounded-lg border border-slate-200/70 dark:border-white/[0.08] bg-white/50 dark:bg-white/[0.03] px-2.5 py-2 space-y-1"
                  >
                    <span className="block text-[10px] font-medium text-slate-600 dark:text-zinc-300 tabular-nums">
                      Column {colIndex + 1} Rows
                    </span>
                    <select
                      value={rowCount}
                      onChange={(e) =>
                        onUpdatePanelLayout(
                          updateColumnRows(prefs, colIndex, Number(e.target.value))
                        )
                      }
                      aria-label={`Column ${colIndex + 1} Rows`}
                      className="w-full rounded-md liquid-subcard px-2 py-1 text-xs font-semibold tabular-nums text-slate-900 dark:text-zinc-100"
                    >
                      {ROW_COUNT_OPTIONS.map((rows) => (
                        <option key={rows} value={rows}>
                          {rows} {rows === 1 ? "Row" : "Rows"}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
