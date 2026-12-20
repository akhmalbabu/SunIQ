"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { LiveTelemetryPayload } from "@/lib/deye-service";

const POLL_INTERVAL_MS = 15_000;
const RESUME_MIN_GAP_MS = 10_000;

export interface LiveTelemetryContextValue {
  liveData: LiveTelemetryPayload | null;
  secondsAgo: number | null;
  justUpdated: boolean;
  isVisible: boolean;
  isSyncing: boolean;
  refreshLive: () => Promise<void>;
}

const LiveTelemetryContext = createContext<LiveTelemetryContextValue>({
  liveData: null,
  secondsAgo: null,
  justUpdated: false,
  isVisible: true,
  isSyncing: false,
  refreshLive: async () => {},
});

export function LiveTelemetryProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [liveData, setLiveData] = useState<LiveTelemetryPayload | null>(null);
  const [secondsAgo, setSecondsAgo] = useState<number | null>(null);
  const [justUpdated, setJustUpdated] = useState(false);
  const [isVisible, setIsVisible] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);

  const lastFetchedMsRef = useRef<number>(0);
  const inFlightRef = useRef<boolean>(false);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerFlash = useCallback(() => {
    setJustUpdated(true);
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = setTimeout(() => {
      setJustUpdated(false);
    }, 800);
  }, []);

  const refreshLive = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setIsSyncing(true);
    try {
      const res = await fetch("/api/telemetry/live", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as LiveTelemetryPayload;
      if (!json.ok) return;
      lastFetchedMsRef.current = Date.now();
      setLiveData(json);
      setSecondsAgo(0);
      triggerFlash();
    } catch {
      // Keep last valid telemetry visible on transient glitches
    } finally {
      inFlightRef.current = false;
      setIsSyncing(false);
    }
  }, [triggerFlash]);

  useEffect(() => {
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let tickTimer: ReturnType<typeof setInterval> | null = null;

    const clearTimers = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (tickTimer) {
        clearInterval(tickTimer);
        tickTimer = null;
      }
    };

    const startActiveTimers = () => {
      clearTimers();
      pollTimer = setInterval(() => {
        if (document.visibilityState === "visible") {
          void refreshLive();
        }
      }, POLL_INTERVAL_MS);

      tickTimer = setInterval(() => {
        if (lastFetchedMsRef.current > 0) {
          setSecondsAgo(
            Math.max(0, Math.floor((Date.now() - lastFetchedMsRef.current) / 1000))
          );
        }
      }, 1000);
    };

    const handleVisibility = () => {
      const visible = document.visibilityState === "visible";
      setIsVisible(visible);
      if (visible) {
        if (lastFetchedMsRef.current > 0) {
          setSecondsAgo(
            Math.max(0, Math.floor((Date.now() - lastFetchedMsRef.current) / 1000))
          );
        }
        if (Date.now() - lastFetchedMsRef.current >= RESUME_MIN_GAP_MS) {
          void refreshLive();
        }
        startActiveTimers();
      } else {
        clearTimers();
      }
    };

    const initTimer = setTimeout(() => {
      const visible = document.visibilityState === "visible";
      setIsVisible(visible);
      if (visible) {
        void refreshLive();
        startActiveTimers();
      }
    }, 50);

    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      clearTimeout(initTimer);
      clearTimers();
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [refreshLive]);

  return (
    <LiveTelemetryContext.Provider
      value={{ liveData, secondsAgo, justUpdated, isVisible, isSyncing, refreshLive }}
    >
      {children}
    </LiveTelemetryContext.Provider>
  );
}

export function useLiveTelemetry(): LiveTelemetryContextValue {
  return useContext(LiveTelemetryContext);
}

export function LiveStatusBadge({
  compact = false,
  fallbackConnected = false,
}: {
  compact?: boolean;
  fallbackConnected?: boolean;
}) {
  const { liveData, secondsAgo, justUpdated } = useLiveTelemetry();

  const connected = liveData ? liveData.deyeConnected : fallbackConnected;
  const isStale = Boolean(liveData?.stale);
  const isAlert = liveData?.metrics.voltageStatus.level === "overvoltage";
  const isGenerating = Boolean(liveData?.metrics.isGenerating);

  const ageLabel =
    secondsAgo === null
      ? connected
        ? "Syncing"
        : "Standby"
      : secondsAgo >= 60
      ? `${Math.floor(secondsAgo / 60)}m ago`
      : `${secondsAgo}s ago`;

  let label = "Live";
  let toneClass =
    "border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/10 dark:text-emerald-300";
  let dotClass = "bg-emerald-500";
  let pulse = true;

  if (!connected && secondsAgo === null) {
    label = "Awaiting Sync";
    toneClass =
      "border-slate-400/25 bg-slate-500/10 text-slate-600 dark:border-slate-500/25 dark:bg-slate-400/10 dark:text-slate-300";
    dotClass = "bg-slate-400";
    pulse = false;
  } else if (isAlert) {
    label = "Alert";
    toneClass =
      "border-red-500/35 bg-red-500/15 text-red-700 dark:border-red-400/30 dark:bg-red-400/15 dark:text-red-300";
    dotClass = "bg-red-500";
  } else if (isStale) {
    label = "Stale";
    toneClass =
      "border-amber-500/30 bg-amber-500/12 text-amber-700 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-300";
    dotClass = "bg-amber-500";
    pulse = false;
  } else if (!isGenerating && liveData) {
    label = "Grid Standby";
    toneClass =
      "border-slate-400/25 bg-slate-500/10 text-slate-600 dark:border-slate-500/25 dark:bg-slate-400/10 dark:text-slate-300";
    dotClass = "bg-slate-400";
    pulse = false;
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] sm:text-[11px] font-semibold tabular-nums whitespace-nowrap transition-colors duration-200 ${toneClass} ${
        justUpdated && !isAlert && !isStale ? "ring-1 ring-emerald-400/45" : ""
      }`}
      title={secondsAgo !== null ? `Last updated ${ageLabel}` : undefined}
    >
      <span className="relative flex h-2 w-2 shrink-0">
        {pulse && (
          <span
            className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-60 ${dotClass}`}
          />
        )}
        <span className={`relative inline-flex rounded-full h-2 w-2 ${dotClass}`} />
      </span>
      {compact ? (
        <span>{label}</span>
      ) : (
        <span>
          {label}
          {secondsAgo !== null ? ` · ${ageLabel}` : ""}
        </span>
      )}
    </span>
  );
}
