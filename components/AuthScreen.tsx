"use client";

import React, { useState } from "react";
import { Eye, EyeOff, Lock, Mail, Moon, Sun, User, ArrowRight } from "lucide-react";
import { BrandLogo } from "./BrandLogo";
import { useTheme } from "./ThemeProvider";

interface AuthScreenProps {
  onSuccess: () => Promise<void>;
}

export function AuthScreen({ onSuccess }: AuthScreenProps) {
  const { theme, toggleTheme } = useTheme();
  const [tab, setTab] = useState<"login" | "register">("login");

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const switchTab = (next: "login" | "register") => {
    setTab(next);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (tab === "register") {
      if (name.trim().length < 2) {
        setError("Enter your name (at least 2 characters).");
        return;
      }
      if (password.length < 6) {
        setError("Password must be at least 6 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
    }

    setBusy(true);
    try {
      const endpoint =
        tab === "login" ? "/api/auth/login" : "/api/auth/register";
      const payload =
        tab === "login"
          ? { email: email.trim(), password }
          : { name: name.trim(), email: email.trim(), password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || "Authentication failed. Check details and retry.");
        return;
      }

      await onSuccess();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-[100dvh] w-full flex flex-col justify-between px-4 py-6 sm:p-8 relative">
      {/* Top Right Theme Switch */}
      <div className="flex justify-end">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Toggle Theme"
          className="liquid-press inline-flex items-center justify-center rounded-xl liquid-subcard h-9 w-9 text-slate-700 dark:text-zinc-200"
        >
          {theme === "dark" ? (
            <Sun className="h-4 w-4 text-amber-400" />
          ) : (
            <Moon className="h-4 w-4 text-slate-600" />
          )}
        </button>
      </div>

      {/* Centered Apple Liquid Glass Card */}
      <div className="mx-auto w-full max-w-md my-auto space-y-5">
        <div className="flex flex-col items-center text-center gap-2">
          <BrandLogo variant="full" size="lg" />
          <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">
            Smart Solar Monitoring, Grid Protection &amp; AI Diagnostics
          </p>
        </div>

        <section className="rounded-2xl liquid-card p-5 sm:p-6 space-y-4">
          {/* Segmented Pill Tabs */}
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="grid grid-cols-2 gap-1 rounded-xl liquid-subcard p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "login"}
              onClick={() => switchTab("login")}
              className={`liquid-press rounded-lg py-2 text-xs font-semibold transition-all ${
                tab === "login"
                  ? "bg-emerald-600/95 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "register"}
              onClick={() => switchTab("register")}
              className={`liquid-press rounded-lg py-2 text-xs font-semibold transition-all ${
                tab === "register"
                  ? "bg-emerald-600/95 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              Create Account
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3">
            {tab === "register" && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                  Full Name
                </label>
                <div className="relative">
                  <User className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                    className="w-full rounded-xl liquid-subcard pl-9 pr-3 py-2.5 text-xs sm:text-sm"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                {tab === "login" ? "Email or Username" : "Email Address"}
              </label>
              <div className="relative">
                <Mail className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type={tab === "login" ? "text" : "email"}
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl liquid-subcard pl-9 pr-3 py-2.5 text-xs sm:text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                Password
              </label>
              <div className="relative">
                <Lock className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete={tab === "login" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={tab === "register" ? "Min 6 characters" : "Enter password"}
                  className="w-full rounded-xl liquid-subcard pl-9 pr-9 py-2.5 text-xs sm:text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 p-1"
                >
                  {showPassword ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            {tab === "register" && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                  Confirm Password
                </label>
                <div className="relative">
                  <Lock className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full rounded-xl liquid-subcard pl-9 pr-3 py-2.5 text-xs sm:text-sm"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="liquid-press w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold py-2.5 px-4 shadow-[0_6px_20px_rgba(5,150,105,0.3)]"
            >
              <span>
                {busy
                  ? tab === "login"
                    ? "Signing In..."
                    : "Creating Account..."
                  : tab === "login"
                  ? "Sign In"
                  : "Create Account"}
              </span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </section>
      </div>

      <div className="text-center text-[11px] text-slate-500 dark:text-zinc-500">
        Encrypted session · Private per-plant data isolation
      </div>
    </div>
  );
}
