"use client";

import React, { useState } from "react";
import { KeyRound, LogOut, Moon, Sparkles, Sun, Zap } from "lucide-react";
import { BrandLogo } from "./BrandLogo";
import { PlainAlertCard } from "./PlainAlertCard";
import { useTheme } from "./ThemeProvider";

interface PlantOnboardingScreenProps {
  userName: string;
  userEmail: string;
  onConfigured: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function PlantOnboardingScreen({
  userName,
  userEmail,
  onConfigured,
  onSignOut,
}: PlantOnboardingScreenProps) {
  const { theme, toggleTheme } = useTheme();
  const firstWord = userName.trim().split(/\s+/)[0] || "My";

  const [plantName, setPlantName] = useState(`${firstWord} Solar`);
  const [capacityKw, setCapacityKw] = useState("5.5");
  const [deyeAppId, setDeyeAppId] = useState("");
  const [deyeAppSecret, setDeyeAppSecret] = useState("");
  const [deyeAccount, setDeyeAccount] = useState("");
  const [deyePassword, setDeyePassword] = useState("");
  const [geminiApiKey, setGeminiApiKey] = useState("");

  const [busy, setBusy] = useState(false);
  const [stageLabel, setStageLabel] = useState("Save & Sync Plant");
  const [errorInfo, setErrorInfo] = useState<{
    title: string;
    explanation?: string;
    tip?: string;
    rawCode?: string;
    rawDetails?: string;
  } | null>(null);

  const handleSaveAndSync = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorInfo(null);

    if (!deyeAppId.trim() || !deyeAppSecret.trim()) {
      setErrorInfo({
        title: "Missing Deye Developer API Credentials",
        explanation: "Enter both your Deye Developer App ID and App Secret.",
        tip: "You can find App ID and App Secret in your Deye Developer portal application settings.",
      });
      return;
    }

    setBusy(true);
    try {
      setStageLabel("Saving Plant Profile...");
      const settingsRes = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plantName: plantName.trim() || `${firstWord} Solar`,
          capacityKw: Number(capacityKw) || 5.0,
          plantTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
          deyeBaseUrl: "https://india-developer.deyecloud.com/v1.0",
          deyeAppId: deyeAppId.trim(),
          deyeAppSecret: deyeAppSecret.trim(),
          ...(geminiApiKey.trim() ? { geminiApiKey: geminiApiKey.trim() } : {}),
        }),
      });

      if (!settingsRes.ok) {
        const sJson = (await settingsRes.json().catch(() => ({}))) as { error?: string };
        setErrorInfo({
          title: sJson.error || "Unable to save plant configuration",
          explanation: "Please check your entered capacity and credentials.",
          tip: "Retry once verified.",
        });
        return;
      }

      setStageLabel("Connecting & Syncing Deye History...");
      const loginRes = await fetch("/api/deye/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseUrl: "https://india-developer.deyecloud.com/v1.0",
          appId: deyeAppId.trim(),
          appSecret: deyeAppSecret.trim(),
          account: deyeAccount.trim(),
          password: deyePassword,
        }),
      });

      const loginJson = (await loginRes.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        translatedError?: {
          title: string;
          explanation: string;
          tip: string;
          rawCode?: string;
          rawDetails?: string;
        };
      };

      if (!loginRes.ok || !loginJson.success) {
        setErrorInfo(
          loginJson.translatedError ?? {
            title: loginJson.message || "Deye Cloud sign-in failed",
            explanation: "Could not verify your Deye Cloud account or developer keys.",
            tip: "Verify your App ID, App Secret, Email/Mobile (+91), and Deye password.",
          }
        );
        return;
      }

      await onConfigured();
    } catch {
      setErrorInfo({
        title: "Network Error",
        explanation: "Could not connect to SunIQ server while syncing Deye Cloud.",
        tip: "Check your internet connection and retry.",
      });
    } finally {
      setBusy(false);
      setStageLabel("Save & Sync Plant");
    }
  };

  return (
    <div className="min-h-[100dvh] w-full flex flex-col px-3 sm:px-6 py-4 sm:py-6">
      {/* Top Bar */}
      <header className="mx-auto w-full max-w-2xl flex items-center justify-between gap-2 pb-4">
        <BrandLogo variant="full" size="sm" subtitle={userEmail} />
        <div className="flex items-center gap-2 shrink-0">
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
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="liquid-press inline-flex items-center gap-1.5 rounded-xl liquid-subcard px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-zinc-200"
          >
            <LogOut className="h-3.5 w-3.5 text-red-500" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      {/* Onboarding Card */}
      <div className="mx-auto w-full max-w-lg my-auto space-y-4">
        <section className="rounded-2xl liquid-card p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2 text-emerald-600 dark:text-emerald-400 shrink-0">
              <Zap className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-semibold tracking-tight text-slate-900 dark:text-zinc-50">
                Connect Your Solar Plant
              </h1>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Welcome, {userName}. Link your Deye Cloud India inverter to launch your dashboard.
              </p>
            </div>
          </div>

          {errorInfo && (
            <PlainAlertCard
              title={errorInfo.title}
              explanation={errorInfo.explanation || "Check Deye API credentials and retry."}
              tip={errorInfo.tip || "Ensure App ID, App Secret, Email/Mobile, and password match Deye Cloud."}
              severity="warning"
              rawCode={errorInfo.rawCode}
              rawDetails={errorInfo.rawDetails}
            />
          )}

          <form onSubmit={handleSaveAndSync} className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                  Plant Name
                </label>
                <input
                  type="text"
                  required
                  value={plantName}
                  onChange={(e) => setPlantName(e.target.value)}
                  placeholder="My Solar Plant"
                  className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                  Capacity (kW)
                </label>
                <input
                  type="number"
                  required
                  step="0.1"
                  min="0.5"
                  max="100"
                  value={capacityKw}
                  onChange={(e) => setCapacityKw(e.target.value)}
                  placeholder="5.5"
                  className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                  Deye Developer App ID
                </label>
                <input
                  type="text"
                  required
                  value={deyeAppId}
                  onChange={(e) => setDeyeAppId(e.target.value)}
                  placeholder="2026..."
                  className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                  Deye Developer App Secret
                </label>
                <input
                  type="password"
                  required
                  autoComplete="off"
                  value={deyeAppSecret}
                  onChange={(e) => setDeyeAppSecret(e.target.value)}
                  placeholder="Enter App Secret"
                  className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                  Deye Email or Mobile (+91)
                </label>
                <input
                  type="text"
                  required
                  value={deyeAccount}
                  onChange={(e) => setDeyeAccount(e.target.value)}
                  placeholder="email@example.com"
                  className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                  Deye Password
                </label>
                <input
                  type="password"
                  required
                  value={deyePassword}
                  onChange={(e) => setDeyePassword(e.target.value)}
                  placeholder="Deye Cloud password"
                  className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                <KeyRound className="h-3.5 w-3.5 text-emerald-600" />
                Gemini API Key <span className="text-[11px] font-normal text-slate-400">(Optional)</span>
              </label>
              <input
                type="password"
                autoComplete="off"
                value={geminiApiKey}
                onChange={(e) => setGeminiApiKey(e.target.value)}
                placeholder="AIzaSy... (for AI chat & Malayalam diagnostics)"
                className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs font-mono"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="liquid-press w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold py-2.5 px-4 shadow-[0_6px_20px_rgba(5,150,105,0.3)]"
            >
              <Sparkles className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} />
              <span>{stageLabel}</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
