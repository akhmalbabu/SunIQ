"use client";

import { useState } from "react";
import {
  Bike,
  CheckCircle2,
  Clock,
  Droplet,
  Flame,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  WashingMachine,
  Zap,
} from "lucide-react";
import {
  type AppliancePreset,
  type AppliancePresetId,
  DEFAULT_APPLIANCE_PRESETS,
  computeSmartApplianceAdvice,
  loadStoredAppliancePresets,
  saveStoredAppliancePresets,
} from "@/lib/smart-features";
import type { SunWindowBounds } from "@/lib/sun-astronomy";
import type { HourlySolarWeather } from "@/lib/weather-service";
import { getIstParts } from "@/lib/time";
import { useIsMounted } from "@/lib/use-mounted";

interface SmartApplianceAdvisorCardProps {
  userId?: string | null;
  todayHourly: HourlySolarWeather[];
  sunWindow?: Partial<SunWindowBounds> | null;
  livePowerW: number;
  plantTimezone?: string | null;
}

function ApplianceIcon({ id }: { id: AppliancePresetId }) {
  switch (id) {
    case "water_pump":
      return <Droplet className="h-3.5 w-3.5 text-sky-500 shrink-0" />;
    case "washing_machine":
      return (
        <WashingMachine className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
      );
    case "iron_box":
      return <Flame className="h-3.5 w-3.5 text-amber-500 shrink-0" />;
    case "ev_charger":
      return (
        <Bike className="h-3.5 w-3.5 text-indigo-500 dark:text-indigo-400 shrink-0" />
      );
  }
}

export function SmartApplianceAdvisorCard({
  userId,
  todayHourly,
  sunWindow,
  livePowerW,
  plantTimezone,
}: SmartApplianceAdvisorCardProps) {
  const mounted = useIsMounted();
  const userKey = userId || "anon";
  const [editedByKey, setEditedByKey] = useState<Record<string, AppliancePreset[]>>(
    {}
  );
  const [editing, setEditing] = useState(false);

  const presets: AppliancePreset[] = mounted
    ? editedByKey[userKey] ?? loadStoredAppliancePresets(userId)
    : DEFAULT_APPLIANCE_PRESETS;

  const ist = getIstParts(new Date(), plantTimezone);
  const isGeneratingDaylight =
    livePowerW >= 25 &&
    ist.hour >= (sunWindow?.startHour ?? 5) &&
    ist.hour <= (sunWindow?.endHour ?? 19);

  const advice = computeSmartApplianceAdvice({
    todayHourly,
    sunWindow,
    livePowerW,
    isGeneratingDaylight,
    presets,
  });

  const handleWattChange = (id: AppliancePresetId, valueStr: string) => {
    const parsed = Number(valueStr);
    const next = presets.map((p) => {
      if (p.id !== id) return p;
      const safe = Number.isFinite(parsed)
        ? Math.min(15000, Math.max(100, Math.round(parsed)))
        : p.watts;
      return { ...p, watts: safe };
    });
    saveStoredAppliancePresets(next, userId);
    setEditedByKey((prev) => ({ ...prev, [userKey]: next }));
  };

  const handleResetDefaults = () => {
    const defaults = DEFAULT_APPLIANCE_PRESETS.map((a) => ({ ...a }));
    saveStoredAppliancePresets(defaults, userId);
    setEditedByKey((prev) => ({ ...prev, [userKey]: defaults }));
  };

  return (
    <section
      aria-label="Smart Appliance Window Advisor"
      className="rounded-2xl liquid-card p-3.5 sm:p-5 space-y-3"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Zap className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-50 truncate">
            Smart Appliance Window Advisor
          </h2>
        </div>

        <button
          type="button"
          onClick={() => setEditing((v) => !v)}
          className="liquid-press inline-flex items-center gap-1 rounded-xl liquid-subcard px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-zinc-200"
        >
          <SlidersHorizontal className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
          <span>{editing ? "Done" : "Edit Watts"}</span>
        </button>
      </div>

      {/* Recommended Solar Window Banner */}
      <div
        className={`rounded-xl border px-3 py-2.5 flex items-start sm:items-center justify-between gap-2 ${
          advice.isLowSolarDay
            ? "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200"
            : "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
        }`}
      >
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span>{advice.bannerText}</span>
          </div>
          <p className="text-[11px] opacity-85 leading-snug">
            {advice.advisoryNote}
          </p>
        </div>
      </div>

      {/* Custom Wattage Presets Editor */}
      {editing && (
        <div className="rounded-xl liquid-subcard p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-800 dark:text-zinc-100">
              Custom Appliance Wattages (W)
            </span>
            <button
              type="button"
              onClick={handleResetDefaults}
              className="liquid-press inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset</span>
            </button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            {presets.map((p) => (
              <label key={p.id} className="space-y-1">
                <span className="block text-[10px] text-slate-600 dark:text-zinc-300 truncate">
                  {p.name}
                </span>
                <input
                  type="number"
                  min={100}
                  max={15000}
                  step={50}
                  value={p.watts}
                  onChange={(e) => handleWattChange(p.id, e.target.value)}
                  className="w-full rounded-lg liquid-subcard px-2 py-1 text-xs font-semibold tabular-nums text-slate-900 dark:text-zinc-100"
                />
              </label>
            ))}
          </div>
        </div>
      )}

      {/* 4 High-Draw Home Appliance Readiness Tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 items-stretch">
        {advice.appliances.map((item) => {
          const isOptimal = item.status === "optimal_now";
          const isScheduled = item.status === "scheduled";

          return (
            <div
              key={item.id}
              className="rounded-xl liquid-subcard p-3 flex flex-col justify-between gap-2 min-w-0"
            >
              <div className="flex items-start justify-between gap-1.5 min-w-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <ApplianceIcon id={item.id} />
                    <span className="text-xs font-semibold text-slate-900 dark:text-zinc-100 truncate">
                      {item.name}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-500 dark:text-zinc-400 tabular-nums">
                    ~{(item.watts / 1000).toFixed(1)} kW ({item.watts} W)
                  </div>
                </div>
              </div>

              <div className="pt-0.5">
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold tabular-nums max-w-full truncate ${
                    isOptimal
                      ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : isScheduled
                      ? "border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                      : "border-amber-500/35 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  }`}
                >
                  {isOptimal ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                  ) : (
                    <Clock className="h-3 w-3 shrink-0" />
                  )}
                  <span className="truncate">{item.badgeText}</span>
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
