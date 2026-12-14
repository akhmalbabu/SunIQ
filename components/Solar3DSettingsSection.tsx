"use client";

import { useState } from "react";
import {
  Activity,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Clock,
  LayoutGrid,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import {
  FACING_OPTIONS,
  PanelLayoutPreferences,
  clampPanelInt,
  summarizePanelLayout,
} from "@/lib/solar-3d-config";
import type {
  RoofFacingDirection,
  SolarArraySideConfig,
} from "@/lib/sun-astronomy";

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
  gridVoltageV: number;
  voltageWarningV: number;
  voltageThresholdV: number;
  prefs: PanelLayoutPreferences;
  onUpdateArraySide: (
    side: "array1" | "array2",
    patch: Partial<SolarArraySideConfig>
  ) => void;
}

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
  gridVoltageV,
  voltageWarningV,
  voltageThresholdV,
  prefs,
  onUpdateArraySide,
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
            {summary.compactLabel})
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
          {/* Sun-Path Simulation Scrubbers */}
          <div className="rounded-xl liquid-subcard p-3 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-slate-900 dark:text-zinc-50">
                  Sun-Path Time &amp; Season Simulation
                </div>
                <div className="text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">
                  {seasonLabel} · Sunrise {sunrise12h} – Sunset {sunset12h}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                    voltLevel === "overvoltage"
                      ? "border-red-500/40 bg-red-500/15 text-red-700 dark:text-red-300"
                      : voltLevel === "warning"
                      ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      : "border-slate-300/60 dark:border-white/15 bg-white/40 dark:bg-white/[0.06] text-slate-700 dark:text-zinc-200"
                  }`}
                >
                  <Activity className="h-3 w-3" />
                  <span>{gridVoltageV > 0 ? `${gridVoltageV.toFixed(1)} V` : "-- V"}</span>
                </span>

                <button
                  type="button"
                  onClick={onResetLive}
                  className="liquid-press inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
                >
                  {simMode ? (
                    <>
                      <RotateCcw className="h-3 w-3" />
                      <span>Return to Live</span>
                    </>
                  ) : (
                    <>
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      <span>Live Active</span>
                    </>
                  )}
                </button>
              </div>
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
          </div>

          {/* Custom 2-Array (Rows × Cols + Facing + Tilt) Configurator */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-zinc-50">
                <LayoutGrid className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>3D Rooftop Array Layout</span>
              </span>
              <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 tabular-nums">
                {summary.totalPanels} Panels • {summary.compactLabel}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Roof Array 1 (Side A) */}
              <div className="rounded-xl liquid-subcard p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100">
                    Roof Array 1 (Side A)
                  </span>
                  <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {prefs.array1.cols}×{prefs.array1.rows} = {summary.sideACount} panels
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <label className="space-y-0.5">
                    <span className="block text-[10px] text-slate-500 dark:text-zinc-400">
                      Rows (1–10)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={prefs.array1.rows}
                      onChange={(e) =>
                        onUpdateArraySide("array1", {
                          rows: clampPanelInt(e.target.value, 1, 10, 1),
                        })
                      }
                      className="w-full rounded-lg liquid-subcard px-2 py-1 text-xs tabular-nums"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-[10px] text-slate-500 dark:text-zinc-400">
                      Cols (1–10)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={prefs.array1.cols}
                      onChange={(e) =>
                        onUpdateArraySide("array1", {
                          cols: clampPanelInt(e.target.value, 1, 10, 5),
                        })
                      }
                      className="w-full rounded-lg liquid-subcard px-2 py-1 text-xs tabular-nums"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-[10px] text-slate-500 dark:text-zinc-400">
                      Facing
                    </span>
                    <select
                      value={prefs.array1.facing}
                      onChange={(e) =>
                        onUpdateArraySide("array1", {
                          facing: e.target.value as RoofFacingDirection,
                        })
                      }
                      className="w-full rounded-lg liquid-subcard px-1.5 py-1 text-xs"
                    >
                      {FACING_OPTIONS.map((dir) => (
                        <option key={dir} value={dir}>
                          {dir}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-[10px] text-slate-500 dark:text-zinc-400">
                      Tilt (0°–45°)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={45}
                      value={prefs.array1.tiltDeg}
                      onChange={(e) =>
                        onUpdateArraySide("array1", {
                          tiltDeg: clampPanelInt(e.target.value, 0, 45, 12),
                        })
                      }
                      className="w-full rounded-lg liquid-subcard px-2 py-1 text-xs tabular-nums"
                    />
                  </label>
                </div>
              </div>

              {/* Roof Array 2 (Side B — Optional) */}
              <div className="rounded-xl liquid-subcard p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100">
                    Roof Array 2 (Side B · Optional)
                  </span>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 tabular-nums">
                    {summary.sideBActive
                      ? `${prefs.array2.cols}×${prefs.array2.rows} = ${summary.sideBCount} panels`
                      : "Hidden (Single Roof)"}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <label className="space-y-0.5">
                    <span className="block text-[10px] text-slate-500 dark:text-zinc-400">
                      Rows (0–10)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={10}
                      value={prefs.array2.rows}
                      onChange={(e) =>
                        onUpdateArraySide("array2", {
                          rows: clampPanelInt(e.target.value, 0, 10, 1),
                        })
                      }
                      className="w-full rounded-lg liquid-subcard px-2 py-1 text-xs tabular-nums"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-[10px] text-slate-500 dark:text-zinc-400">
                      Cols (0–10)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={10}
                      value={prefs.array2.cols}
                      onChange={(e) =>
                        onUpdateArraySide("array2", {
                          cols: clampPanelInt(e.target.value, 0, 10, 4),
                        })
                      }
                      className="w-full rounded-lg liquid-subcard px-2 py-1 text-xs tabular-nums"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-[10px] text-slate-500 dark:text-zinc-400">
                      Facing
                    </span>
                    <select
                      value={prefs.array2.facing}
                      onChange={(e) =>
                        onUpdateArraySide("array2", {
                          facing: e.target.value as RoofFacingDirection,
                        })
                      }
                      className="w-full rounded-lg liquid-subcard px-1.5 py-1 text-xs"
                    >
                      {FACING_OPTIONS.map((dir) => (
                        <option key={dir} value={dir}>
                          {dir}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-[10px] text-slate-500 dark:text-zinc-400">
                      Tilt (0°–45°)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={45}
                      value={prefs.array2.tiltDeg}
                      onChange={(e) =>
                        onUpdateArraySide("array2", {
                          tiltDeg: clampPanelInt(e.target.value, 0, 45, 14),
                        })
                      }
                      className="w-full rounded-lg liquid-subcard px-2 py-1 text-xs tabular-nums"
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
