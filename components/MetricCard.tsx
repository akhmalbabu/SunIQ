import React from "react";

interface MetricCardProps {
  label: string;
  mobileLabel?: string;
  value: string;
  statusLine?: string;
  badgeText?: string;
  badgeTone?: "emerald" | "amber" | "red" | "neutral";
  valueToneClass?: string;
  statusToneClass?: string;
  icon?: React.ReactNode;
  className?: string;
  highlight?: boolean;
}

const BADGE_TONES = {
  emerald:
    "bg-emerald-500/15 text-emerald-700 border-emerald-500/30 dark:bg-emerald-400/15 dark:text-emerald-300 dark:border-emerald-400/30",
  amber:
    "bg-amber-500/15 text-amber-700 border-amber-500/30 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/30",
  red:
    "bg-red-500/15 text-red-700 border-red-500/30 dark:bg-red-400/15 dark:text-red-300 dark:border-red-400/30",
  neutral:
    "bg-slate-500/10 text-slate-600 border-slate-400/25 dark:bg-white/[0.08] dark:text-zinc-300 dark:border-white/[0.12]",
};

export function MetricCard({
  label,
  mobileLabel,
  value,
  statusLine,
  badgeText,
  badgeTone = "neutral",
  valueToneClass = "text-slate-900 dark:text-zinc-50",
  statusToneClass = "text-slate-500 dark:text-zinc-400",
  icon,
  className = "",
  highlight = false,
}: MetricCardProps) {
  return (
    <div
      className={`h-full min-w-0 rounded-2xl ${
        highlight ? "liquid-card-highlight" : "liquid-card"
      } p-3.5 sm:p-4 flex flex-col justify-between gap-1.5 ${className}`}
    >
      {/* (1) Crisp Muted Label */}
      <div className="flex items-center justify-between gap-1.5 min-w-0">
        <span className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-zinc-400 truncate flex items-center gap-1 min-w-0">
          {icon && <span className="shrink-0">{icon}</span>}
          {mobileLabel ? (
            <>
              <span className="sm:hidden truncate">{mobileLabel}</span>
              <span className="hidden sm:inline truncate">{label}</span>
            </>
          ) : (
            <span className="truncate">{label}</span>
          )}
        </span>
        {badgeText && (
          <span
            className={`shrink-0 inline-flex items-center rounded-full border px-1.5 sm:px-2 py-0.5 text-[9px] sm:text-[10px] font-semibold whitespace-nowrap ${BADGE_TONES[badgeTone]}`}
          >
            {badgeText}
          </span>
        )}
      </div>

      {/* (2) Bold Fluid Metric */}
      <div
        className={`text-base min-[375px]:text-lg min-[412px]:text-xl sm:text-2xl font-bold tracking-tight tabular-nums leading-tight whitespace-nowrap truncate transition-all duration-300 ${valueToneClass}`}
      >
        {value}
      </div>

      {/* (3) Single Compact Unit/Status Line */}
      {statusLine && (
        <div
          className={`text-[11px] sm:text-xs font-medium truncate transition-all duration-300 tabular-nums ${statusToneClass}`}
        >
          {statusLine}
        </div>
      )}
    </div>
  );
}
