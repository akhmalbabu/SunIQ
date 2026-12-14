"use client";

import { AlertTriangle, ZapOff } from "lucide-react";
import type { MonthlyGridLossSummary } from "@/lib/grid-loss-tracker";

export function GridLossTrackerSection({
  monthlyGridLoss,
}: {
  monthlyGridLoss: MonthlyGridLossSummary;
}) {
  return (
    <section className="rounded-2xl liquid-card p-3.5 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <ZapOff className="h-4 w-4 text-red-600 dark:text-red-400 shrink-0" />
          <h2 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-zinc-50 truncate">
            Daytime Grid Outage &amp; Voltage Trip Loss Tracker
          </h2>
        </div>

        <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
          {monthlyGridLoss.monthLabel}
        </span>
      </div>

      {/* Monthly Summary Banner */}
      <div
        className={`rounded-xl border px-3 py-2.5 flex items-center gap-2 text-xs font-semibold tabular-nums ${
          monthlyGridLoss.eventCount > 0
            ? "border-red-500/35 bg-red-500/10 text-red-800 dark:text-red-200"
            : "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
        }`}
      >
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        <span>{monthlyGridLoss.bannerText}</span>
      </div>

      {/* Compact Event Log Table */}
      {monthlyGridLoss.events.length === 0 ? (
        <div className="rounded-xl liquid-subcard py-5 px-3 text-center text-xs text-slate-500 dark:text-zinc-400">
          Zero daytime KSEB power cuts or high-voltage (&gt;253V) trips detected in{" "}
          {monthlyGridLoss.monthLabel}.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-black/10 dark:border-white/10 text-slate-500 dark:text-zinc-400">
                <th className="py-2 pr-3 font-medium">Date</th>
                <th className="py-2 px-2.5 font-medium">Time Range</th>
                <th className="py-2 px-2.5 font-medium">Cause</th>
                <th className="py-2 px-2.5 font-medium text-right">Lost kWh</th>
                <th className="py-2 pl-2.5 font-medium text-right">Lost ₹</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5 dark:divide-white/[0.06]">
              {monthlyGridLoss.events.map((ev) => {
                const isHighVolt = ev.cause === "High Voltage (>253V)";
                return (
                  <tr key={ev.id}>
                    <td className="py-2 pr-3 font-medium text-slate-800 dark:text-zinc-200 whitespace-nowrap">
                      {ev.dateLabel}
                    </td>
                    <td className="py-2 px-2.5 text-slate-700 dark:text-zinc-300 whitespace-nowrap">
                      {ev.timeRange}
                    </td>
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                          isHighVolt
                            ? "border-red-500/35 bg-red-500/15 text-red-700 dark:text-red-300"
                            : "border-amber-500/35 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                        }`}
                      >
                        {ev.cause}
                      </span>
                    </td>
                    <td className="py-2 px-2.5 text-right font-semibold text-red-600 dark:text-red-400">
                      -{ev.lostKwh.toFixed(2)}
                    </td>
                    <td className="py-2 pl-2.5 text-right font-semibold text-slate-900 dark:text-zinc-100">
                      ₹{ev.lostInr.toLocaleString("en-IN")}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
