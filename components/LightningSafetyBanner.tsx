"use client";

import { CloudLightning } from "lucide-react";
import type { WeatherStormAlert } from "@/lib/weather-service";

export function LightningSafetyBanner({
  stormAlert,
}: {
  stormAlert?: WeatherStormAlert | null;
}) {
  if (!stormAlert?.active) return null;

  const isCritical = stormAlert.severity === "critical" || stormAlert.currentRisk;

  return (
    <div
      role="alert"
      className={`rounded-2xl border p-3.5 sm:p-4 backdrop-blur-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
        isCritical
          ? "border-red-500/45 bg-red-500/12 text-red-900 dark:text-red-100"
          : "border-amber-500/45 bg-amber-500/12 text-amber-900 dark:text-amber-100"
      }`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <div
          className={`mt-0.5 rounded-xl p-1.5 shrink-0 ${
            isCritical ? "bg-red-500/20 text-red-600 dark:text-red-300" : "bg-amber-500/20 text-amber-600 dark:text-amber-300"
          }`}
        >
          <CloudLightning className="h-4 w-4" />
        </div>
        <div className="space-y-0.5 min-w-0">
          <div className="text-xs sm:text-sm font-semibold leading-snug">
            Lightning &amp; Surge Alert: Thunderstorm activity near your location — consider isolating AC/DC breakers to protect the Deye inverter.
          </div>
          <div className="text-[11px] opacity-80 tabular-nums">
            {stormAlert.reason}
            {stormAlert.capeJkg > 0 ? ` • CAPE ${stormAlert.capeJkg} J/kg` : ""}
          </div>
        </div>
      </div>

      {stormAlert.windowLabel12h && (
        <span
          className={`shrink-0 self-start sm:self-center rounded-full border px-2.5 py-1 text-[10px] font-semibold tabular-nums ${
            isCritical
              ? "border-red-500/40 bg-red-500/15 text-red-800 dark:text-red-200"
              : "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200"
          }`}
        >
          {stormAlert.currentRisk ? "Active Now" : "Next 2h"} · {stormAlert.windowLabel12h}
        </span>
      )}
    </div>
  );
}
