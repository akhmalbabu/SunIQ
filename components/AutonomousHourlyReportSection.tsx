"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Wrench,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import {
  fetchWithClientCache,
  getClientCache,
  setClientCache,
} from "@/lib/client-cache";
import { formatIstDateFull, getIstParts, shiftIstDate } from "@/lib/time";
import type { HourlyAiReportDto } from "@/lib/autonomous-hourly-ai";

interface HourlyReportsResponse {
  dateStr: string;
  todayIst: string;
  timezone?: string;
  isToday: boolean;
  activeWindow?: {
    startHour: number;
    endHour: number;
    sunrise12h: string;
    sunset12h: string;
    label: string;
  };
  reports: HourlyAiReportDto[];
}

export function AutonomousHourlyReportSection() {
  const { user } = useAuth();
  const userId = user?.id;
  const cachedDate: string | null = getClientCache<string>(
    userId,
    "ui:hourly-reports:date"
  );
  const cachedForDate: HourlyReportsResponse | null = cachedDate
    ? getClientCache<HourlyReportsResponse>(
        userId,
        `hourly-reports:${cachedDate}`
      )
    : null;
  const fallbackToday: string = getIstParts(
    new Date(),
    cachedForDate?.timezone
  ).dateStr;
  const initialDate: string = cachedDate ?? fallbackToday;
  const initialCached: HourlyReportsResponse | null =
    cachedForDate ??
    getClientCache<HourlyReportsResponse>(
      userId,
      `hourly-reports:${initialDate}`
    );

  const [selectedDate, setSelectedDate] = useState<string>(initialDate);
  const [todayIst, setTodayIst] = useState<string>(
    initialCached?.todayIst ?? fallbackToday
  );
  const [reports, setReports] = useState<HourlyAiReportDto[]>(
    initialCached?.reports ?? []
  );
  const [activeWindowLabel, setActiveWindowLabel] = useState<string>(
    initialCached?.activeWindow?.label ?? "Active Window: Sunrise–Sunset"
  );
  const [loading, setLoading] = useState<boolean>(!initialCached);
  const [runningManual, setRunningManual] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const cacheKey = `hourly-reports:${selectedDate}`;
    const hasCached = Boolean(getClientCache<HourlyReportsResponse>(userId, cacheKey));

    fetchWithClientCache<HourlyReportsResponse>(userId, cacheKey, async () => {
      const res = await fetch(
        `/api/hourly-reports?date=${encodeURIComponent(selectedDate)}`,
        { cache: "no-store" }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as HourlyReportsResponse;
    })
      .then((data) => {
        if (!active) return;
        setTodayIst(data.todayIst);
        setReports(data.reports ?? []);
        if (data.activeWindow?.sunrise12h && data.activeWindow?.sunset12h) {
          setActiveWindowLabel(
            `Active Window: Sunrise–Sunset (${data.activeWindow.sunrise12h} – ${data.activeWindow.sunset12h})`
          );
        }
      })
      .catch(() => {
        if (!active || hasCached) return;
        setReports([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedDate, userId]);

  function handleDateStep(nextDate: string) {
    setClientCache(userId, "ui:hourly-reports:date", nextDate);
    const cached = getClientCache<HourlyReportsResponse>(
      userId,
      `hourly-reports:${nextDate}`
    );
      if (cached) {
        setTodayIst(cached.todayIst);
        setReports(cached.reports ?? []);
        if (cached.activeWindow?.sunrise12h && cached.activeWindow?.sunset12h) {
          setActiveWindowLabel(
            `Active Window: Sunrise–Sunset (${cached.activeWindow.sunrise12h} – ${cached.activeWindow.sunset12h})`
          );
        }
        setLoading(false);
      } else {
      setLoading(true);
    }
    setStatusMessage(null);
    setSelectedDate(nextDate);
  }

  async function handleManualRun() {
    setRunningManual(true);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/hourly-reports", {
        method: "POST",
        cache: "no-store",
      });
      const json = (await res.json()) as {
        result?: {
          executed?: boolean;
          reason?: string;
          modelUsed?: string;
        };
        dateStr?: string;
        todayIst?: string;
        activeWindow?: HourlyReportsResponse["activeWindow"];
        reports?: HourlyAiReportDto[];
        error?: string;
      };
      if (!res.ok) {
        setStatusMessage(json.error ?? "റിപ്പോർട്ട് തയ്യാറാക്കാൻ കഴിഞ്ഞില്ല.");
        return;
      }
      if (json.dateStr && json.todayIst && Array.isArray(json.reports)) {
        setClientCache(userId, `hourly-reports:${json.dateStr}`, {
          dateStr: json.dateStr,
          todayIst: json.todayIst,
          isToday: json.dateStr === json.todayIst,
          activeWindow: json.activeWindow,
          reports: json.reports,
        });
        setClientCache(userId, "ui:hourly-reports:date", json.dateStr);
      }
      if (json.activeWindow?.sunrise12h && json.activeWindow?.sunset12h) {
        setActiveWindowLabel(
          `Active Window: Sunrise–Sunset (${json.activeWindow.sunrise12h} – ${json.activeWindow.sunset12h})`
        );
      }
      if (json.dateStr) setSelectedDate(json.dateStr);
      if (json.todayIst) setTodayIst(json.todayIst);
      if (Array.isArray(json.reports)) setReports(json.reports);
      if (json.result?.executed) {
        setStatusMessage(`റിപ്പോർട്ട് തയ്യാറായി (${json.result.modelUsed ?? "Auto"})`);
      } else if (json.result?.reason) {
        setStatusMessage(json.result.reason);
      }
    } catch {
      setStatusMessage("സെർവറുമായി ബന്ധപ്പെടാൻ കഴിഞ്ഞില്ല.");
    } finally {
      setRunningManual(false);
    }
  }

  const isToday = selectedDate >= todayIst;
  const formattedDate = formatIstDateFull(selectedDate);
  const dateDisplayLabel = isToday ? `Today, ${formattedDate}` : formattedDate;

  return (
    <section
      aria-label="Autonomous Hourly AI Analysis Reports"
      className="rounded-2xl liquid-card p-3.5 sm:p-5 space-y-3 min-w-0"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-50 truncate">
            Hourly AI Report
          </h2>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span
            title={activeWindowLabel}
            className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="hidden sm:inline">{activeWindowLabel}</span>
            <span className="sm:hidden">Sunrise–Sunset</span>
          </span>

          <button
            type="button"
            onClick={handleManualRun}
            disabled={runningManual}
            className="liquid-press inline-flex items-center gap-1 rounded-xl liquid-subcard px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-zinc-200 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3 w-3 text-emerald-600 dark:text-emerald-400 ${
                runningManual ? "animate-spin" : ""
              }`}
            />
            <span>{runningManual ? "..." : "Run"}</span>
          </button>
        </div>
      </div>

      {/* Previous / Selected Date / Next Day Navigation Bar */}
      <div className="flex items-center justify-between gap-2 rounded-xl liquid-subcard px-2.5 py-2">
        <button
          type="button"
          onClick={() => handleDateStep(shiftIstDate(selectedDate, -1))}
          className="liquid-press inline-flex items-center gap-1 rounded-lg liquid-subcard px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-zinc-200 shrink-0"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          <span>Previous</span>
        </button>

        <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-zinc-100 tabular-nums text-center truncate px-1">
          {dateDisplayLabel}
        </span>

        <button
          type="button"
          onClick={() => {
            const next = shiftIstDate(selectedDate, 1);
            handleDateStep(next > todayIst ? todayIst : next);
          }}
          disabled={isToday}
          className="liquid-press inline-flex items-center gap-1 rounded-lg liquid-subcard disabled:opacity-40 disabled:pointer-events-none px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-zinc-200 shrink-0"
        >
          <span>Next</span>
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {statusMessage && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-800 dark:text-emerald-300">
          {statusMessage}
        </div>
      )}

      {/* Hourly Report Note Cards */}
      {loading ? (
        <div className="rounded-xl liquid-subcard p-5 text-center text-xs text-slate-500 dark:text-zinc-400">
          Loading...
        </div>
      ) : reports.length === 0 ? (
        <div className="rounded-xl liquid-subcard p-5 text-center text-xs text-slate-500 dark:text-zinc-400">
          ഈ ദിവസത്തെ റിപ്പോർട്ടുകൾ ഇല്ല (സൂര്യോദയം മുതൽ സൂര്യാസ്തമയം വരെ സ്വയം പ്രവർത്തിക്കും).
        </div>
      ) : (
        <div className="space-y-2.5">
          {reports.map((rep) => {
            const isIssue = rep.status === "ISSUE";
            const isWarning = rep.status === "WARNING";

            const cardRing = isIssue
              ? "ring-1 ring-red-500/35"
              : isWarning
              ? "ring-1 ring-amber-500/35"
              : "";

            const statusBadgeClass = isIssue
              ? "bg-red-500/15 text-red-700 border-red-500/30 dark:bg-red-400/15 dark:text-red-300 dark:border-red-400/30"
              : isWarning
              ? "bg-amber-500/15 text-amber-700 border-amber-500/30 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/30"
              : "bg-emerald-500/15 text-emerald-700 border-emerald-500/30 dark:bg-emerald-400/15 dark:text-emerald-300 dark:border-emerald-400/30";

            const statusLabel = isIssue
              ? "പ്രശ്നം കണ്ടെത്തി"
              : isWarning
              ? "ശ്രദ്ധിക്കുക"
              : "സാധാരണ നില";

            const StatusIcon = isIssue
              ? ShieldAlert
              : isWarning
              ? AlertTriangle
              : CheckCircle2;

            const solutionClass = isIssue
              ? "border border-red-500/30 bg-red-500/10 text-red-950 dark:text-red-100"
              : isWarning
              ? "border border-amber-500/30 bg-amber-500/10 text-amber-950 dark:text-amber-100"
              : "liquid-card-highlight text-emerald-950 dark:text-emerald-100";

            return (
              <article
                key={rep.id}
                className={`rounded-2xl liquid-subcard ${cardRing} p-3.5 sm:p-4 space-y-2 min-w-0`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-black/5 dark:border-white/[0.07]">
                  <div className="flex items-center gap-2">
                    <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-zinc-50 tabular-nums">
                      {rep.timeLabel}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusBadgeClass}`}
                    >
                      <StatusIcon className="h-3 w-3 shrink-0" />
                      <span>{statusLabel}</span>
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap tabular-nums text-[10px] sm:text-[11px] text-slate-600 dark:text-zinc-300">
                    <span>
                      {rep.actualPowerW}W/{rep.predictedPowerW}W
                    </span>
                    <span>·</span>
                    <span
                      className={
                        rep.peakGridVoltage >= 264
                          ? "text-red-600 dark:text-red-400 font-semibold"
                          : rep.peakGridVoltage >= 258
                          ? "text-amber-600 dark:text-amber-400 font-semibold"
                          : ""
                      }
                    >
                      {rep.peakGridVoltage.toFixed(1)}V
                    </span>
                    <span>·</span>
                    <span>{rep.cloudCoverPct}%</span>
                  </div>
                </div>

                {/* Concise Malayalam Bullet Points */}
                <ul className="space-y-1.5 text-xs leading-relaxed text-slate-700 dark:text-zinc-200">
                  <li>
                    <strong className="text-slate-900 dark:text-zinc-50">സംഭവിച്ചത്: </strong>
                    {rep.whatHappenedMl}
                  </li>
                  <li>
                    <strong className="text-slate-900 dark:text-zinc-50">പ്രശ്നം: </strong>
                    {rep.problemsDetectedMl}
                  </li>
                </ul>

                <div className={`rounded-xl px-3 py-2 text-xs leading-relaxed flex items-start gap-1.5 ${solutionClass}`}>
                  <Wrench className="h-3.5 w-3.5 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                  <div>
                    <strong>പരിഹാരം: </strong>
                    {rep.solutionMl}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
