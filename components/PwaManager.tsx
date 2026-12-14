"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { Check, Download, PlusSquare, Share, Smartphone, X } from "lucide-react";
import { BrandLogo } from "./BrandLogo";
import { useIsMounted } from "@/lib/use-mounted";

const PWA_INSTALLED_STORAGE_KEY = "suniq_pwa_installed";
const PWA_INSTALLED_EVENT = "suniq:pwa-installed";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

interface PwaContextValue {
  isStandalone: boolean;
  isInstalled: boolean;
  canPromptInstall: boolean;
  isIosSafari: boolean;
  openInstallModal: () => void;
  markInstalled: () => void;
}

const PwaContext = createContext<PwaContextValue>({
  isStandalone: false,
  isInstalled: false,
  canPromptInstall: false,
  isIosSafari: false,
  openInstallModal: () => undefined,
  markInstalled: () => undefined,
});

function persistPwaInstalled() {
  try {
    window.localStorage.setItem(PWA_INSTALLED_STORAGE_KEY, "true");
    window.dispatchEvent(new Event(PWA_INSTALLED_EVENT));
  } catch {
    // ignore storage restriction
  }
}

function subscribePwaState(callback: () => void) {
  const mql = window.matchMedia("(display-mode: standalone)");
  mql.addEventListener("change", callback);
  window.addEventListener("appinstalled", callback);
  window.addEventListener("storage", callback);
  window.addEventListener(PWA_INSTALLED_EVENT, callback);
  return () => {
    mql.removeEventListener("change", callback);
    window.removeEventListener("appinstalled", callback);
    window.removeEventListener("storage", callback);
    window.removeEventListener(PWA_INSTALLED_EVENT, callback);
  };
}

function getStandaloneSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function getInstalledSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  if (getStandaloneSnapshot()) return true;
  try {
    return window.localStorage.getItem(PWA_INSTALLED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function getIosSafariSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  const ua = window.navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua) && !("MSStream" in window);
  const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
  return isIos && isSafari;
}

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const mounted = useIsMounted();
  const isStandalone = useSyncExternalStore(
    subscribePwaState,
    getStandaloneSnapshot,
    () => false
  );
  const isInstalledFlag = useSyncExternalStore(
    subscribePwaState,
    getInstalledSnapshot,
    () => false
  );
  const isIosSafari = useSyncExternalStore(
    () => () => {},
    getIosSafariSnapshot,
    () => false
  );

  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [appInstalledEventFired, setAppInstalledEventFired] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  const isInstalled = isStandalone || isInstalledFlag || appInstalledEventFired;

  const markInstalled = useCallback(() => {
    persistPwaInstalled();
    setAppInstalledEventFired(true);
    setDeferredPrompt(null);
    setModalOpen(false);
  }, []);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      persistPwaInstalled();
      setAppInstalledEventFired(true);
      setDeferredPrompt(null);
      setModalOpen(false);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  const handleNativeInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const result = await deferredPrompt.userChoice;
    if (result.outcome === "accepted") {
      markInstalled();
    }
  };

  return (
    <PwaContext.Provider
      value={{
        isStandalone,
        isInstalled,
        canPromptInstall: Boolean(deferredPrompt),
        isIosSafari,
        openInstallModal: () => setModalOpen(true),
        markInstalled,
      }}
    >
      {children}

      {mounted &&
        modalOpen &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Install SunIQ App"
            className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-md flex items-end sm:items-center justify-center p-4"
            onClick={() => setModalOpen(false)}
          >
            <div
              className="w-full max-w-md rounded-2xl liquid-card p-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <BrandLogo variant="full" size="md" subtitle="PWA App" />
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="liquid-press rounded-xl p-1.5 text-slate-500 hover:bg-black/5 dark:text-zinc-400 dark:hover:bg-white/10"
                  aria-label="Close install dialog"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 space-y-3">
                <h2 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
                  Install SunIQ
                </h2>

                {isStandalone ? (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                    Running in standalone mode.
                  </div>
                ) : (
                  <>
                    {deferredPrompt ? (
                      <button
                        type="button"
                        onClick={handleNativeInstall}
                        className="liquid-press w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium px-4 py-2.5"
                      >
                        <Download className="h-4 w-4" />
                        Add to Home Screen
                      </button>
                    ) : isIosSafari ? (
                      <div className="space-y-2 rounded-xl liquid-subcard p-3.5 text-xs text-slate-700 dark:text-zinc-200">
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-[10px] font-semibold text-white">
                            1
                          </span>
                          <span className="flex items-center gap-1">
                            Tap <Share className="h-3.5 w-3.5 text-emerald-600 inline" />{" "}
                            <strong>Share</strong>
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-[10px] font-semibold text-white">
                            2
                          </span>
                          <span className="flex items-center gap-1">
                            Tap <PlusSquare className="h-3.5 w-3.5 text-emerald-600 inline" />{" "}
                            <strong>Add to Home Screen</strong>
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-xl liquid-subcard p-3.5 text-xs text-slate-600 dark:text-zinc-300 flex items-center gap-2.5">
                        <Smartphone className="h-4 w-4 text-emerald-600 shrink-0" />
                        <span>Open browser menu (⋮) → Install App / Add to Home Screen.</span>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={markInstalled}
                      className="liquid-press w-full inline-flex items-center justify-center gap-1.5 rounded-xl liquid-subcard px-4 py-2 text-xs font-medium text-slate-700 dark:text-zinc-200"
                    >
                      <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      I&apos;ve Added It — Hide Icon
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </PwaContext.Provider>
  );
}

export function usePwa() {
  return useContext(PwaContext);
}
