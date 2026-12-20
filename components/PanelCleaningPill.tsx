"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Droplets, Loader2, Sparkles } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { invalidateClientCache } from "@/lib/client-cache";
import type { PanelCleaningStatus } from "@/lib/smart-features";
import { getIstParts } from "@/lib/time";
import { useIsMounted } from "@/lib/use-mounted";

interface PanelCleaningPillProps {
  status: PanelCleaningStatus;
  plantTimezone?: string | null;
  onCleaned?: (todayLocal: string) => void;
}

export function getLastCleanStorageKey(userId?: string | null): string {
  return userId
    ? `suniq_last_panel_clean_v1_${userId}`
    : "suniq_last_panel_clean_v1";
}

function readStoredCleanDate(userId?: string | null): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(getLastCleanStorageKey(userId));
  } catch {
    return null;
  }
}

export function PanelCleaningPill({
  status,
  plantTimezone,
  onCleaned,
}: PanelCleaningPillProps) {
  const { user } = useAuth();
  const userId = user?.id;
  const mounted = useIsMounted();
  const todayIst = getIstParts(new Date(), plantTimezone).dateStr;

  const [clickedToday, setClickedToday] = useState(false);
  const [saving, setSaving] = useState(false);

  // Sync server-persisted clean date into localStorage without calling setState in effect
  useEffect(() => {
    if (typeof window === "undefined" || !status.lastCleanDate) return;
    try {
      const key = getLastCleanStorageKey(userId);
      const stored = window.localStorage.getItem(key);
      if (!stored || status.lastCleanDate >= stored) {
        window.localStorage.setItem(key, status.lastCleanDate);
      }
    } catch {
      // ignore storage errors
    }
  }, [status.lastCleanDate, userId]);

  const storedCleanDate = mounted ? readStoredCleanDate(userId) : null;

  const cleanedTodayLocally =
    clickedToday ||
    storedCleanDate === todayIst ||
    status.lastCleanDate === todayIst ||
    status.rainAutoResetToday;

  const effectiveDryDays = cleanedTodayLocally ? 0 : status.dryDays;
  const effectiveRecommended = !cleanedTodayLocally && status.cleaningRecommended;
  const displayText = effectiveRecommended
    ? `Panel Cleaning Recommended • ${effectiveDryDays} dry days • Est. dust loss ~${status.estimatedDustLossPct}%`
    : `Panels Clean • Last rain/wash ${effectiveDryDays} ${
        effectiveDryDays === 1 ? "day" : "days"
      } ago`;

  const handleMarkCleaned = async () => {
    setSaving(true);
    try {
      if (typeof window !== "undefined") {
        window.localStorage.setItem(getLastCleanStorageKey(userId), todayIst);
      }
      setClickedToday(true);
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ lastPanelCleanDate: todayIst }),
      });
      if (res.ok) {
        invalidateClientCache(userId, "dashboard:");
        invalidateClientCache(userId, "weather:");
        onCleaned?.(todayIst);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={`rounded-2xl border px-3.5 py-2.5 backdrop-blur-xl flex flex-wrap items-center justify-between gap-2 ${
        effectiveRecommended
          ? "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200"
          : "border-emerald-500/30 bg-white/65 dark:bg-white/[0.05] text-slate-800 dark:text-zinc-200"
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {effectiveRecommended ? (
          <Sparkles className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
        ) : (
          <Droplets className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
        )}
        <span className="text-xs font-medium tabular-nums truncate">
          {displayText}
        </span>
      </div>

      {!cleanedTodayLocally ? (
        <button
          type="button"
          onClick={handleMarkCleaned}
          disabled={saving}
          className={`liquid-press inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-[11px] font-semibold shrink-0 disabled:opacity-60 ${
            effectiveRecommended
              ? "bg-amber-600 hover:bg-amber-700 text-white"
              : "liquid-subcard text-emerald-700 dark:text-emerald-300"
          }`}
        >
          {saving ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <CheckCircle2 className="h-3 w-3" />
          )}
          <span>Mark Cleaned Today</span>
        </button>
      ) : (
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
          <CheckCircle2 className="h-3 w-3" />
          <span>{status.rainAutoResetToday ? "Rain Auto-Reset" : "Cleaned Today"}</span>
        </span>
      )}
    </div>
  );
}
