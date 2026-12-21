"use client";

import React, { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Bell,
  CheckCheck,
  Clock,
  CloudSun,
  FileText,
  LayoutDashboard,
  Moon,
  ReceiptIndianRupee,
  RefreshCw,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { BrandLogo } from "./BrandLogo";
import { LiveStatusBadge, useLiveTelemetry } from "./LiveTelemetryProvider";
import { useAuth } from "./AuthProvider";
import { useTheme } from "./ThemeProvider";
import { PlainAlertCard } from "./PlainAlertCard";
import { useIsMounted } from "@/lib/use-mounted";
import { getPlantDateParts, resolvePlantTimezone } from "@/lib/timezone";
import {
  fetchWithClientCache,
  getClientCache,
  getClientCacheAgeMs,
  setClientCache,
} from "@/lib/client-cache";

interface AlertItem {
  id: string;
  timeLabel12h: string;
  severity: "info" | "warning" | "critical";
  category: string;
  title: string;
  explanation: string;
  tip: string;
  rawCode?: string | null;
  rawDetails?: string | null;
  isRead: boolean;
}

interface AlertsPayload {
  alerts: AlertItem[];
  unreadCount: number;
}

interface HeaderSettingsMeta {
  deyeConnected?: boolean;
  plantName?: string;
  plantTimezone?: string;
}

const NAV_ITEMS = [
  { href: "/", label: "Overview", mobileLabel: "Overview", icon: LayoutDashboard },
  { href: "/grid-voltage", label: "Grid Voltage", mobileLabel: "Grid", icon: Activity },
  { href: "/reports", label: "Reports", mobileLabel: "Reports", icon: FileText },
  { href: "/weather", label: "Weather", mobileLabel: "Weather", icon: CloudSun },
  { href: "/billing", label: "Billing", mobileLabel: "Billing", icon: ReceiptIndianRupee },
  { href: "/settings", label: "Settings", mobileLabel: "Settings", icon: Settings },
] as const;

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { theme, toggleTheme } = useTheme();
  const { user, plantName: authPlantName } = useAuth();
  const { liveData, isSyncing, refreshLive } = useLiveTelemetry();
  const userId = user?.id;

  const cachedAlerts = getClientCache<AlertsPayload>(userId, "alerts");
  const cachedSettings = getClientCache<HeaderSettingsMeta>(userId, "settings");

  const [alertsOpen, setAlertsOpen] = useState(false);
  const [alerts, setAlerts] = useState<AlertItem[]>(cachedAlerts?.alerts ?? []);
  const [unreadCount, setUnreadCount] = useState(cachedAlerts?.unreadCount ?? 0);
  const [deyeConnected, setDeyeConnected] = useState(
    Boolean(cachedSettings?.deyeConnected)
  );
  const [plantName, setPlantName] = useState(
    cachedSettings?.plantName || authPlantName || "My Solar Plant"
  );
  const [plantTimezone, setPlantTimezone] = useState<string>(
    cachedSettings?.plantTimezone || resolvePlantTimezone()
  );
  const [clockLabel, setClockLabel] = useState<string>("");
  const mounted = useIsMounted();

  const activeTimezone = resolvePlantTimezone(
    liveData?.timezone ?? plantTimezone
  );

  useEffect(() => {
    if (!mounted) return;
    const tick = () => {
      const p = getPlantDateParts(new Date(), activeTimezone);
      setClockLabel(`${p.time12h} ${p.tzAbbr}`);
    };
    tick();
    const id = window.setInterval(tick, 15_000);
    return () => window.clearInterval(id);
  }, [mounted, activeTimezone]);

  const loadHeaderState = useCallback(
    async (opts?: { forceAlerts?: boolean }) => {
      try {
        const shouldFetchAlerts =
          Boolean(opts?.forceAlerts) ||
          getClientCacheAgeMs(userId, "alerts") > 30_000;
        const shouldFetchSettings =
          getClientCacheAgeMs(userId, "settings") > 30_000;

        if (!shouldFetchAlerts && !shouldFetchSettings) return;

        const [alJson, stJson] = await Promise.all([
          shouldFetchAlerts
            ? fetchWithClientCache<AlertsPayload | null>(
                userId,
                "alerts",
                async () => {
                  const res = await fetch("/api/alerts", { cache: "no-store" });
                  if (!res.ok) return null;
                  return (await res.json()) as AlertsPayload;
                }
              )
            : Promise.resolve(null),
          shouldFetchSettings
            ? fetchWithClientCache<HeaderSettingsMeta | null>(
                userId,
                "settings",
                async () => {
                  const res = await fetch("/api/settings", { cache: "no-store" });
                  if (!res.ok) return null;
                  return (await res.json()) as HeaderSettingsMeta;
                }
              )
            : Promise.resolve(null),
        ]);

        if (alJson) {
          setAlerts(alJson.alerts ?? []);
          setUnreadCount(alJson.unreadCount ?? 0);
        }
        if (stJson) {
          setDeyeConnected(Boolean(stJson.deyeConnected));
          if (stJson.plantName) setPlantName(stJson.plantName);
          if (stJson.plantTimezone) setPlantTimezone(stJson.plantTimezone);
        }
      } catch {
        // Keep last header state on transient failure
      }
    },
    [userId]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadHeaderState();
    }, 0);
    const id = setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadHeaderState();
      }
    }, 60_000);
    return () => {
      clearTimeout(timer);
      clearInterval(id);
    };
  }, [pathname, loadHeaderState]);

  const markAllRead = async () => {
    const res = await fetch("/api/alerts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAllRead: true }),
    });
    if (res.ok) {
      const nextAlerts = alerts.map((a) => ({ ...a, isRead: true }));
      setAlerts(nextAlerts);
      setUnreadCount(0);
      setClientCache(userId, "alerts", { alerts: nextAlerts, unreadCount: 0 });
    }
  };

  const markOneRead = async (id: string) => {
    const res = await fetch("/api/alerts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, isRead: true }),
    });
    if (res.ok) {
      const nextAlerts = alerts.map((a) =>
        a.id === id ? { ...a, isRead: true } : a
      );
      const nextUnread = Math.max(0, unreadCount - 1);
      setAlerts(nextAlerts);
      setUnreadCount(nextUnread);
      setClientCache(userId, "alerts", {
        alerts: nextAlerts,
        unreadCount: nextUnread,
      });
    }
  };

  return (
    <div className="print:hidden min-h-[100dvh] max-w-full flex flex-col text-slate-900 dark:text-slate-100 overflow-x-hidden">
      {/* Classic Sticky Header paired with macOS #090d16 titlebar */}
      <header className="sticky top-0 z-30 pt-[env(safe-area-inset-top)] border-b border-[var(--suniq-border)] bg-[var(--suniq-header)] backdrop-blur-xl">
        <div className="mx-auto max-w-7xl px-3 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-4 min-w-0">
          <Link href="/" className="min-w-0 shrink-0 liquid-press">
            <BrandLogo variant="full" size="sm" subtitle={plantName} />
          </Link>

          {/* Desktop Tab Navigation */}
          <nav
            aria-label="Primary Navigation"
            className="hidden md:flex items-center gap-1 rounded-xl liquid-subcard p-1"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active =
                pathname === item.href ||
                (item.href === "/grid-voltage" && pathname === "/over-voltage");
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`liquid-press inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                    active
                      ? "bg-emerald-600 text-white"
                      : "text-slate-600 hover:text-slate-900 hover:bg-black/[0.04] dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-white/[0.06]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  {item.label}
                </Link>
              );
            })}
          </nav>

          {/* Right Status & Action Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {mounted && clockLabel && (
              <span
                className="hidden lg:inline-flex items-center gap-1 rounded-lg liquid-subcard px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap"
                title={`Plant timezone: ${activeTimezone}`}
              >
                <Clock className="h-3 w-3 text-slate-400 shrink-0" />
                {clockLabel}
              </span>
            )}

            <span className="hidden sm:inline-flex">
              <LiveStatusBadge fallbackConnected={deyeConnected} />
            </span>
            <span className="sm:hidden">
              <LiveStatusBadge compact fallbackConnected={deyeConnected} />
            </span>

            <button
              type="button"
              onClick={() => void refreshLive()}
              disabled={isSyncing}
              aria-label="Sync now"
              title="Sync live inverter data"
              className="liquid-press inline-flex items-center justify-center rounded-lg liquid-subcard h-8 w-8 text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin text-emerald-500" : ""}`}
              />
            </button>

            <button
              type="button"
              onClick={() => {
                void loadHeaderState({ forceAlerts: true });
                setAlertsOpen(true);
              }}
              aria-label="Notifications"
              title="System alerts"
              className="liquid-press relative inline-flex items-center justify-center rounded-lg liquid-subcard h-8 w-8 text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
            >
              <Bell className="h-3.5 w-3.5" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white tabular-nums">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle Theme"
              title="Toggle light/dark theme"
              className="liquid-press inline-flex items-center justify-center rounded-lg liquid-subcard h-8 w-8 text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
            >
              {theme === "dark" ? (
                <Sun className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <Moon className="h-3.5 w-3.5 text-slate-600" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 mx-auto w-full min-w-0 max-w-7xl px-3 sm:px-6 pt-4 sm:pt-6 pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-8">
        {children}
      </main>

      {/* Mobile / Narrow Window Bottom Navigation */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 pointer-events-none px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))]"
      >
        <div className="liquid-floating-nav pointer-events-auto mx-auto max-w-md rounded-xl grid grid-cols-6 p-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              pathname === item.href ||
              (item.href === "/grid-voltage" && pathname === "/over-voltage");
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`liquid-press flex flex-col items-center justify-center gap-0.5 rounded-lg py-2 px-0.5 text-[10px] font-medium tracking-tight truncate min-w-0 ${
                  active
                    ? "bg-emerald-600 text-white"
                    : "text-slate-600 dark:text-slate-400"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate max-w-full">{item.mobileLabel}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      {/* Alerts Drawer */}
      {mounted &&
        alertsOpen &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="System Alerts"
            className="fixed inset-0 z-[100] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
            onClick={() => setAlertsOpen(false)}
          >
            <div
              className="w-full max-w-lg max-h-[85vh] flex flex-col rounded-xl liquid-card overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 border-b border-[var(--suniq-border)] px-4 py-3.5">
                <div className="flex items-center gap-2">
                  <Bell className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                    System Alerts
                  </h2>
                  {unreadCount > 0 && (
                    <span className="rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white tabular-nums">
                      {unreadCount}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={markAllRead}
                      className="liquid-press inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10"
                    >
                      <CheckCheck className="h-3.5 w-3.5" />
                      Mark all read
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setAlertsOpen(false)}
                    className="liquid-press rounded-lg p-1.5 text-slate-500 hover:bg-black/5 dark:text-slate-400 dark:hover:bg-white/10"
                    aria-label="Close alerts"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="overflow-y-auto p-3.5 space-y-2.5">
                {alerts.length === 0 ? (
                  <div className="rounded-lg liquid-subcard p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    No active alerts. Your solar system is running normally.
                  </div>
                ) : (
                  alerts.map((al) => (
                    <PlainAlertCard
                      key={al.id}
                      title={al.title}
                      explanation={al.explanation}
                      tip={al.tip}
                      severity={al.severity}
                      timestampLabel={al.timeLabel12h}
                      rawCode={al.rawCode}
                      rawDetails={al.rawDetails}
                      isUnread={!al.isRead}
                      onMarkRead={() => markOneRead(al.id)}
                    />
                  ))
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
