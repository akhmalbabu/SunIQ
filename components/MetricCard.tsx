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
  progressPct?: number | null;
  progressTone?: "amber" | "emerald" | "red";
}

const BADGE_TONES = {
  emerald:
    "bg-emerald-500/12 text-emerald-700 border-emerald-500/25 dark:bg-emerald-400/12 dark:text-emerald-300 dark:border-emerald-400/25",
  amber:
    "bg-amber-500/12 text-amber-700 border-amber-500/25 dark:bg-amber-400/12 dark:text-amber-300 dark:border-amber-400/25",
  red:
    "bg-red-500/12 text-red-700 border-red-500/25 dark:bg-red-400/12 dark:text-red-300 dark:border-red-400/25",
  neutral:
    "bg-slate-500/10 text-slate-600 border-slate-400/25 dark:bg-slate-400/10 dark:text-slate-300 dark:border-slate-400/20",
};

const PROGRESS_TONES = {
  amber: "bg-amber-500 dark:bg-amber-400",
  emerald: "bg-emerald-600 dark:bg-emerald-400",
  red: "bg-red-600 dark:bg-red-400",
};

export function MetricCard({
  label,
  mobileLabel,
  value,
  statusLine,
  badgeText,
  badgeTone = "neutral",
  valueToneClass = "text-slate-900 dark:text-slate-50",
  statusToneClass = "text-slate-500 dark:text-slate-400",
  icon,
  className = "",
  highlight = false,
  progressPct = null,
  progressTone = "amber",
}: MetricCardProps) {
  const clampedProgress =
    progressPct !== null && Number.isFinite(progressPct)
      ? Math.min(100, Math.max(0, Math.round(progressPct)))
      : null;

  return (
    <div
      className={`h-full min-w-0 rounded-xl ${
        highlight ? "liquid-card-highlight" : "liquid-card"
      } p-4 flex flex-col justify-between gap-2 ${className}`}
    >
      <div className="flex items-center justify-between gap-2 min-w-0">
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5 min-w-0">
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
            className={`shrink-0 inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap ${BADGE_TONES[badgeTone]}`}
          >
            {badgeText}
          </span>
        )}
      </div>

      <div
        className={`text-lg sm:text-2xl font-semibold tracking-tight tabular-nums leading-tight whitespace-nowrap truncate ${valueToneClass}`}
      >
        {value}
      </div>

      {clampedProgress !== null && (
        <div className="w-full h-1.5 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${PROGRESS_TONES[progressTone]}`}
            style={{ width: `${clampedProgress}%` }}
          />
        </div>
      )}

      {statusLine && (
        <div
          className={`text-[11px] sm:text-xs font-medium truncate tabular-nums ${statusToneClass}`}
        >
          {statusLine}
        </div>
      )}
    </div>
  );
}
