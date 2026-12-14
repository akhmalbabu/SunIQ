"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { BrandLogo } from "./BrandLogo";
import { AuthScreen } from "./AuthScreen";
import { PlantOnboardingScreen } from "./PlantOnboardingScreen";
import { LiveTelemetryProvider } from "./LiveTelemetryProvider";
import { AppShell } from "./AppShell";
import { clearAllClientCache } from "@/lib/client-cache";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
}

export type AuthStatus = "loading" | "unauthenticated" | "authenticated";

interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  isConfigured: boolean;
  plantName: string;
  refreshAuth: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  status: "loading",
  user: null,
  isConfigured: false,
  plantName: "My Solar Plant",
  refreshAuth: async () => {},
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isConfigured, setIsConfigured] = useState(false);
  const [plantName, setPlantName] = useState("My Solar Plant");

  const refreshAuth = useCallback(async () => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, 5000);

    try {
      const res = await fetch("/api/auth/me", {
        cache: "no-store",
        credentials: "same-origin",
        signal: controller.signal,
      });
      if (!res.ok) {
        setStatus("unauthenticated");
        setUser(null);
        setIsConfigured(false);
        return;
      }
      const json = (await res.json()) as {
        authenticated: boolean;
        user: AuthUser;
        isConfigured: boolean;
        plantName?: string;
      };
      if (!json.authenticated || !json.user) {
        setStatus("unauthenticated");
        setUser(null);
        setIsConfigured(false);
        return;
      }
      setUser(json.user);
      setIsConfigured(Boolean(json.isConfigured));
      if (json.plantName) setPlantName(json.plantName);
      setStatus("authenticated");
    } catch {
      // Graceful fallback on timeout or network error so UI never stalls on "Verifying session..."
      setStatus("unauthenticated");
      setUser(null);
      setIsConfigured(false);
    } finally {
      clearTimeout(timeoutId);
    }
  }, []);

  const signOut = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
      });
    } finally {
      clearAllClientCache();
      setStatus("unauthenticated");
      setUser(null);
      setIsConfigured(false);
      setPlantName("My Solar Plant");
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void refreshAuth();
    }, 0);
    const watchdog = setTimeout(() => {
      setStatus((prev) => (prev === "loading" ? "unauthenticated" : prev));
    }, 5500);
    return () => {
      clearTimeout(timer);
      clearTimeout(watchdog);
    };
  }, [refreshAuth]);

  let content: React.ReactNode;
  if (status === "loading") {
    content = (
      <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center gap-3 p-6">
        <BrandLogo variant="full" size="lg" />
        <span className="text-xs font-medium text-slate-500 dark:text-zinc-400">
          Verifying session...
        </span>
      </div>
    );
  } else if (status === "unauthenticated" || !user) {
    content = <AuthScreen onSuccess={refreshAuth} />;
  } else if (!isConfigured) {
    content = (
      <PlantOnboardingScreen
        userName={user.name}
        userEmail={user.email}
        onConfigured={refreshAuth}
        onSignOut={signOut}
      />
    );
  } else {
    content = (
      <LiveTelemetryProvider key={user.id}>
        <AppShell>{children}</AppShell>
      </LiveTelemetryProvider>
    );
  }

  return (
    <AuthContext.Provider
      value={{ status, user, isConfigured, plantName, refreshAuth, signOut }}
    >
      {content}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
