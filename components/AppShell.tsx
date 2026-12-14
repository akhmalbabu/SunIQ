"use client";

import React, { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Bell,
  CloudSun,
  Download,
  LayoutDashboard,
  Moon,
  ReceiptIndianRupee,
  Settings,
  Sun,
  X,
  CheckCheck,
} from "lucide-react";
import { BrandLogo } from "./BrandLogo";
import { LiveStatusBadge } from "./LiveTelemetryProvider";
import { useAuth } from "./AuthProvider";
import { useTheme } from "./ThemeProvider";
import { usePwa } from "./PwaManager";
import { PlainAlertCard } from "./PlainAlertCard";
import { useIsMounted } from "@/lib/use-mounted";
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
}

const NAV_ITEMS = [
  { href: "/", label: "Home", icon: LayoutDashboard },
  { href: "/weather", label: "Weather", icon: CloudSun },
  { href: "/over-voltage", label: "Grid", icon: Activity },
  { href: "/billing", label: "Bill", icon: ReceiptIndianRupee },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { theme, toggleTheme } = useTheme();
  const { user, plantName: authPlantName } = useAuth();
  const userId = user?.id;
  const { isInstalled, openInstallModal } = usePwa();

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
  const mounted = useIsMounted();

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
        }
      } catch {
        // ignore transient poll failures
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
    <div className="print:hidden min-h-[100dvh] max-w-full flex flex-col text-slate-900 dark:text-zinc-50 overflow-x-hidden">
      {/* Top Frosted Glass Sticky Header */}
      <header className="sticky top-0 z-30 pt-[env(safe-area-inset-top)] border-b border-white/60 dark:border-white/[0.08] bg-white/55 dark:bg-[#060A12]/65 backdrop-blur-2xl">
        <div className="mx-auto max-w-7xl px-3 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-3">
          <Link href="/" className="min-w-0 shrink-0 liquid-press">
            <BrandLogo variant="full" size="sm" subtitle={plantName} />
          </Link>

          {/* Desktop Liquid Glass Pill Navigation */}
          <nav
            aria-label="Primary Navigation"
            className="hidden md:flex items-center gap-1 rounded-2xl liquid-card p-1"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`liquid-press inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium ${
                    active
                      ? "bg-emerald-600/95 text-white shadow-[0_2px_10px_rgba(5,150,105,0.35),inset_0_1px_0_rgba(255,255,255,0.3)]"
                      : "text-slate-600 hover:text-slate-900 hover:bg-black/[0.04] dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </Link>
              );
            })}
          </nav>

          {/* Right Action Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <span className="hidden sm:inline-flex">
              <LiveStatusBadge fallbackConnected={deyeConnected} />
            </span>
            <span className="sm:hidden">
              <LiveStatusBadge compact fallbackConnected={deyeConnected} />
            </span>

            {!isInstalled && (
              <button
                type="button"
                onClick={openInstallModal}
                className="liquid-press inline-flex items-center gap-1.5 rounded-xl liquid-subcard px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-zinc-200"
                title="Install App"
              >
                <Download className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span className="hidden sm:inline">Install</span>
              </button>
            )}

            {/* In-App Notification Bell */}
            <button
              type="button"
              onClick={() => {
                void loadHeaderState({ forceAlerts: true });
                setAlertsOpen(true);
              }}
              aria-label="Notifications"
              className="liquid-press relative inline-flex items-center justify-center rounded-xl liquid-subcard h-8 w-8 text-slate-700 dark:text-zinc-200"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white tabular-nums">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </button>

            {/* Light / Dark Theme Toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle Theme"
              className="liquid-press inline-flex items-center justify-center rounded-xl liquid-subcard h-8 w-8 text-slate-700 dark:text-zinc-200"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-slate-600" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container with floating dock clearance */}
      <main className="flex-1 mx-auto w-full min-w-0 max-w-7xl px-3 sm:px-6 pt-3 sm:pt-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-8">
        {children}
      </main>

      {/* Mobile Floating Liquid Glass 1-Word Pill Bar (< 768px) */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 pointer-events-none px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))]"
      >
        <div className="liquid-floating-nav pointer-events-auto mx-auto max-w-md rounded-2xl backdrop-blur-2xl grid grid-cols-5 p-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`liquid-press flex flex-col items-center justify-center gap-0.5 rounded-xl py-2 px-1 text-[10px] font-medium tracking-tight truncate min-w-0 ${
                  active
                    ? "bg-emerald-600/95 text-white shadow-[0_2px_10px_rgba(5,150,105,0.35),inset_0_1px_0_rgba(255,255,255,0.3)]"
                    : "text-slate-600 dark:text-zinc-400"
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? "stroke-[2.25]" : ""}`} />
                <span className="truncate max-w-full">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      {/* In-App Alert Center Portal Drawer */}
      {mounted &&
        alertsOpen &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Alerts"
            className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-md flex items-end sm:items-center justify-center p-4"
            onClick={() => setAlertsOpen(false)}
          >
            <div
              className="w-full max-w-lg max-h-[85vh] flex flex-col rounded-2xl liquid-card overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 border-b border-white/40 dark:border-white/[0.08] px-4 py-3.5">
                <div className="flex items-center gap-2">
                  <Bell className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-50">
                    Alerts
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
                      className="liquid-press inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10"
                    >
                      <CheckCheck className="h-3.5 w-3.5" />
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setAlertsOpen(false)}
                    className="liquid-press rounded-xl p-1.5 text-slate-500 hover:bg-black/5 dark:text-zinc-400 dark:hover:bg-white/10"
                    aria-label="Close alerts"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="overflow-y-auto p-3.5 space-y-2.5">
                {alerts.length === 0 ? (
                  <div className="rounded-xl liquid-subcard p-6 text-center text-xs text-slate-500 dark:text-zinc-400">
                    No alerts logged.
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
