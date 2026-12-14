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
  refreshLive: () => Promise<void>;
}

const LiveTelemetryContext = createContext<LiveTelemetryContextValue>({
  liveData: null,
  secondsAgo: null,
  justUpdated: false,
  isVisible: true,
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

  const lastFetchedMsRef = useRef<number>(0);
  const inFlightRef = useRef<boolean>(false);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerFlash = useCallback(() => {
    setJustUpdated(true);
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = setTimeout(() => {
      setJustUpdated(false);
    }, 850);
  }, []);

  const refreshLive = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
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
      // ignore transient network glitches during background polling
    } finally {
      inFlightRef.current = false;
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

    // Initial deferred fetch when visible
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
      value={{ liveData, secondsAgo, justUpdated, isVisible, refreshLive }}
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
  const ageLabel =
    secondsAgo === null
      ? connected
        ? "Syncing"
        : "Awaiting Sync"
      : secondsAgo >= 60
      ? `${Math.floor(secondsAgo / 60)}m ago`
      : `${secondsAgo}s ago`;

  if (!connected && secondsAgo === null) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-400/25 bg-white/50 dark:border-white/10 dark:bg-white/[0.05] px-2.5 py-1 text-[10px] sm:text-[11px] font-medium text-slate-600 dark:text-zinc-300 whitespace-nowrap">
        <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
        Awaiting Sync
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] sm:text-[11px] font-semibold tabular-nums whitespace-nowrap transition-all duration-300 backdrop-blur-md ${
        justUpdated
          ? "border-emerald-400 bg-emerald-500/22 text-emerald-700 dark:text-emerald-200 ring-2 ring-emerald-400/45 scale-[1.03]"
          : "border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/10 dark:text-emerald-300"
      }`}
    >
      <span className="relative flex h-2 w-2 shrink-0">
        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
        <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
      </span>
      {compact ? (
        <span>
          LIVE · {secondsAgo !== null ? `${secondsAgo}s` : "..."}
        </span>
      ) : (
        <span>LIVE • Updated {ageLabel}</span>
      )}
    </span>
  );
}
