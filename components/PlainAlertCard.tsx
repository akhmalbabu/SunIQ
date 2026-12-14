"use client";

import { useState } from "react";
import { AlertTriangle, ChevronDown, ChevronUp, Info, ShieldAlert } from "lucide-react";

interface PlainAlertCardProps {
  title: string;
  explanation: string;
  tip: string;
  severity?: "info" | "warning" | "critical";
  timestampLabel?: string;
  badgeText?: string;
  metaChips?: string[];
  rawCode?: string | null;
  rawDetails?: string | null;
  isUnread?: boolean;
  onMarkRead?: () => void;
}

export function PlainAlertCard({
  title,
  explanation,
  tip,
  severity = "warning",
  timestampLabel,
  badgeText,
  metaChips,
  rawCode,
  rawDetails,
  isUnread,
  onMarkRead,
}: PlainAlertCardProps) {
  const [techOpen, setTechOpen] = useState(false);

  const toneStyles =
    severity === "critical"
      ? {
          ring: "ring-1 ring-red-500/35",
          icon: <ShieldAlert className="h-4 w-4 text-red-600 dark:text-red-400 shrink-0" />,
          badge:
            "bg-red-500/15 text-red-700 border-red-500/30 dark:bg-red-400/15 dark:text-red-300 dark:border-red-400/30",
        }
      : severity === "warning"
      ? {
          ring: "ring-1 ring-amber-500/35",
          icon: <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />,
          badge:
            "bg-amber-500/15 text-amber-700 border-amber-500/30 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/30",
        }
      : {
          ring: "",
          icon: <Info className="h-4 w-4 text-emerald-600 shrink-0" />,
          badge:
            "bg-emerald-500/15 text-emerald-700 border-emerald-500/30 dark:bg-emerald-400/15 dark:text-emerald-300 dark:border-emerald-400/30",
        };

  return (
    <div
      className={`rounded-2xl liquid-card ${toneStyles.ring} p-3.5 sm:p-4 space-y-2`}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2 min-w-0">
          <div className="mt-0.5">{toneStyles.icon}</div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-zinc-50 leading-snug">
                {title}
              </h3>
              {isUnread && (
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-600" />
              )}
              {badgeText && (
                <span
                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold tabular-nums ${toneStyles.badge}`}
                >
                  {badgeText}
                </span>
              )}
            </div>
            {timestampLabel && (
              <p className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 mt-0.5 tabular-nums">
                {timestampLabel}
              </p>
            )}
          </div>
        </div>

        {isUnread && onMarkRead && (
          <button
            type="button"
            onClick={onMarkRead}
            className="liquid-press shrink-0 text-[11px] font-medium text-emerald-600 hover:text-emerald-700 dark:text-emerald-400"
          >
            Read
          </button>
        )}
      </div>

      <p className="text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
        {explanation}
      </p>

      <div className="rounded-xl liquid-subcard px-3 py-2 text-xs text-slate-700 dark:text-zinc-300">
        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
          Action:{" "}
        </span>
        {tip}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {metaChips?.map((chip) => (
            <span
              key={chip}
              className="inline-flex items-center rounded-lg liquid-subcard px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:text-zinc-300 tabular-nums"
            >
              {chip}
            </span>
          ))}
        </div>

        {(rawCode || rawDetails) && (
          <button
            type="button"
            onClick={() => setTechOpen((v) => !v)}
            className="liquid-press inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200"
          >
            <span>Technical Info</span>
            {techOpen ? (
              <ChevronUp className="h-3 w-3" />
            ) : (
              <ChevronDown className="h-3 w-3" />
            )}
          </button>
        )}
      </div>

      {techOpen && (rawCode || rawDetails) && (
        <div className="rounded-xl liquid-subcard p-2.5 text-[11px] font-mono text-slate-600 dark:text-zinc-300 space-y-1">
          {rawCode && <div>Code: {rawCode}</div>}
          {rawDetails && <div className="break-all">{rawDetails}</div>}
        </div>
      )}
    </div>
  );
}
