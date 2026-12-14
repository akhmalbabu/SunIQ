"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  CalendarDays,
  Clock,
  Compass,
  Home,
  RotateCcw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sun,
  UtilityPole,
  Zap,
} from "lucide-react";
import { LiveStatusBadge, useLiveTelemetry } from "./LiveTelemetryProvider";
import {
  PowerFlow2DFallback,
  PowerFlowFallbackData,
  Solar3DErrorBoundary,
} from "./Solar3DErrorBoundary";
import { Solar3DScene } from "./Solar3DScene";
import {
  calculateSolarPosition,
  dateStrToDayOfYear,
  dayOfYearToDateStr,
  resolvePlantCoordinates,
  resolveSunWindow,
  simulateSolarPowerAtTime,
} from "@/lib/sun-astronomy";
import { getIstParts } from "@/lib/time";

export interface PowerFlowCardProps {
  externalCtInstalled?: boolean;
  generationPowerW: number;
  dcInputW?: number;
  efficiencyPct?: number;
  consumptionPowerW: number | null;
  exportPowerW: number;
  importPowerW: number;
  lastUpdated12h?: string;
  deyeConnected?: boolean;
  latitude?: number | null;
  longitude?: number | null;
  capacityKw?: number;
  dayEnergyKwh?: number;
  gridVoltageV?: number;
  voltageThresholdV?: number;
  voltageWarningV?: number;
  inverterTempC?: number;
  gridFrequencyHz?: number;
  cloudCoverPct?: number;
  sunriseIso?: string | null;
  sunsetIso?: string | null;
  hourlyWeather?: Array<{
    hour: number;
    cloudCoverPct: number;
    irradianceWm2: number;
    predictedPowerW: number;
    tempC: number;
  }>;
}

interface ArrayPreferences {
  primaryPanels: number;
  secondaryPanels: number;
  estBaseLoadW: number;
}

const PREFS_STORAGE_KEY = "suniq_3d_array_prefs_v1";
const DEFAULT_PREFS: ArrayPreferences = {
  primaryPanels: 5,
  secondaryPanels: 4,
  estBaseLoadW: 280,
};

function readStoredPrefs(): ArrayPreferences {
  if (typeof window === "undefined") return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<ArrayPreferences>;
    return {
      primaryPanels: Math.min(
        10,
        Math.max(1, Number(parsed.primaryPanels ?? DEFAULT_PREFS.primaryPanels))
      ),
      secondaryPanels: Math.min(
        10,
        Math.max(1, Number(parsed.secondaryPanels ?? DEFAULT_PREFS.secondaryPanels))
      ),
      estBaseLoadW: Math.min(
        2500,
        Math.max(50, Number(parsed.estBaseLoadW ?? DEFAULT_PREFS.estBaseLoadW))
      ),
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function fmtKw(watts: number): string {
  const safe = Math.max(0, Math.round(watts));
  return `${(safe / 1000).toFixed(2)} kW`;
}

function fmtCompactKw(watts: number): string {
  const safe = Math.max(0, Math.round(watts));
  if (safe >= 1000) return `${(safe / 1000).toFixed(2)} kW`;
  return `${safe} W`;
}

export function PowerFlowCard({
  externalCtInstalled = false,
  generationPowerW,
  dcInputW = 0,
  efficiencyPct = 0,
  consumptionPowerW,
  exportPowerW,
  importPowerW,
  lastUpdated12h,
  deyeConnected = true,
  latitude,
  longitude,
  capacityKw = 5.0,
  dayEnergyKwh = 0,
  gridVoltageV = 0,
  voltageThresholdV = 264,
  voltageWarningV = 258,
  inverterTempC = 32,
  gridFrequencyHz = 50.0,
  cloudCoverPct = 20,
  sunriseIso,
  sunsetIso,
  hourlyWeather,
}: PowerFlowCardProps) {
  const { justUpdated } = useLiveTelemetry();
  const [liveIst, setLiveIst] = useState(() => getIstParts());
  const [simMode, setSimMode] = useState(false);
  const [simMinute, setSimMinute] = useState(() => {
    const p = getIstParts();
    return p.hour * 60 + p.minute;
  });
  const [simDoy, setSimDoy] = useState(() =>
    dateStrToDayOfYear(getIstParts().dateStr)
  );
  const [webglError, setWebglError] = useState<string | null>(null);
  const [gearOpen, setGearOpen] = useState(false);
  const [prefs, setPrefs] = useState<ArrayPreferences>(readStoredPrefs);

  useEffect(() => {
    if (simMode) return;
    const tick = () => setLiveIst(getIstParts());
    tick();
    const timer = window.setInterval(tick, 30_000);
    return () => window.clearInterval(timer);
  }, [simMode]);

  const updatePrefs = (patch: Partial<ArrayPreferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const coords = useMemo(
    () => resolvePlantCoordinates(latitude, longitude),
    [latitude, longitude]
  );

  const liveMinuteOfDay = liveIst.hour * 60 + liveIst.minute;
  const activeDateStr = simMode
    ? dayOfYearToDateStr(liveIst.year, simDoy)
    : liveIst.dateStr;

  const activeSunWindow = useMemo(
    () =>
      resolveSunWindow({
        sunriseIso: simMode ? null : sunriseIso,
        sunsetIso: simMode ? null : sunsetIso,
        latitude: coords.latitude,
        longitude: coords.longitude,
        dateStr: activeDateStr,
      }),
    [simMode, sunriseIso, sunsetIso, coords.latitude, coords.longitude, activeDateStr]
  );

  const minScrubMin = activeSunWindow.startHour * 60;
  const maxScrubMin = Math.min(1435, activeSunWindow.endHour * 60);
  const clampedSimMinute = Math.min(maxScrubMin, Math.max(minScrubMin, simMinute));
  const activeMinute = simMode ? clampedSimMinute : liveMinuteOfDay;
  const activeHour = Math.floor(activeMinute / 60);
  const activeWeatherHour = hourlyWeather?.find((h) => h.hour === activeHour);
  const effectiveCloudCoverPct = activeWeatherHour?.cloudCoverPct ?? cloudCoverPct;

  const solarPos = useMemo(
    () =>
      calculateSolarPosition({
        latitude: coords.latitude,
        longitude: coords.longitude,
        dateStr: activeDateStr,
        minuteOfDay: activeMinute,
      }),
    [coords.latitude, coords.longitude, activeDateStr, activeMinute]
  );

  // Accurate power calculation: never double-add generationPowerW + gridPowerW
  const liveAcOutW = Math.max(0, Math.round(generationPowerW || 0));
  const livePvDcW = Math.max(0, Math.round(dcInputW || 0));
  const liveHomeLoadW =
    externalCtInstalled && consumptionPowerW !== null
      ? Math.max(0, Math.round(consumptionPowerW))
      : prefs.estBaseLoadW;
  const liveExportW =
    externalCtInstalled && consumptionPowerW !== null
      ? Math.max(0, Math.round(exportPowerW))
      : Math.max(0, liveAcOutW - liveHomeLoadW);
  const liveImportW =
    externalCtInstalled && consumptionPowerW !== null
      ? Math.max(0, Math.round(importPowerW))
      : liveAcOutW < liveHomeLoadW
      ? Math.max(0, liveHomeLoadW - liveAcOutW)
      : 0;

  const simPowers = useMemo(
    () =>
      simulateSolarPowerAtTime({
        elevationDeg: solarPos.elevationDeg,
        capacityKw,
        cloudCoverPct: effectiveCloudCoverPct,
        baseLoadW: prefs.estBaseLoadW,
      }),
    [solarPos.elevationDeg, capacityKw, effectiveCloudCoverPct, prefs.estBaseLoadW]
  );

  const displayPvDcW = simMode ? simPowers.pvDcW : livePvDcW;
  const displayAcOutW = simMode ? simPowers.acOutputW : liveAcOutW;
  const displayHomeLoadW = simMode ? simPowers.homeLoadW : liveHomeLoadW;
  const displayExportW = simMode ? simPowers.exportW : liveExportW;
  const displayImportW = simMode ? simPowers.importW : liveImportW;
  const isEstimatedLoad = simMode || !externalCtInstalled || consumptionPowerW === null;

  const displayEffPct =
    simMode
      ? displayPvDcW > 20
        ? Number(((displayAcOutW / displayPvDcW) * 100).toFixed(1))
        : 0
      : efficiencyPct > 0
      ? efficiencyPct
      : displayPvDcW > 20 && displayAcOutW > 0
      ? Number(Math.min(99.9, (displayAcOutW / displayPvDcW) * 100).toFixed(1))
      : 0;

  const isExporting = displayExportW > 0;
  const isImporting = displayImportW > 0 && !isExporting;
  const totalPanels = prefs.primaryPanels + prefs.secondaryPanels;

  const voltLevel =
    gridVoltageV >= voltageThresholdV
      ? "overvoltage"
      : gridVoltageV >= voltageWarningV
      ? "warning"
      : "normal";

  const skyBackgroundClass = !solarPos.isDaylight
    ? "from-[#070d1c] via-[#0c1830] to-[#081020]"
    : effectiveCloudCoverPct >= 65
    ? "from-slate-300/80 via-slate-200/70 to-slate-300/60 dark:from-[#162235] dark:via-[#1c2c42] dark:to-[#111b2c]"
    : "from-sky-200/80 via-sky-100/55 to-emerald-50/40 dark:from-[#0b1f3a] dark:via-[#122e52] dark:to-[#0a182d]";

  const fallbackData: PowerFlowFallbackData = {
    pvDcW: displayPvDcW,
    inverterAcW: displayAcOutW,
    homeLoadW: displayHomeLoadW,
    isEstimatedLoad,
    exportW: displayExportW,
    importW: displayImportW,
    gridVoltageV,
    voltageThresholdV,
    dayEnergyKwh,
    efficiencyPct: displayEffPct,
    primaryPanels: prefs.primaryPanels,
    secondaryPanels: prefs.secondaryPanels,
    seasonLabel: solarPos.season,
    elevationDeg: solarPos.elevationDeg,
    azimuthDeg: solarPos.azimuthDeg,
    compassLabel: solarPos.compassLabel,
  };

  if (webglError) {
    return <PowerFlow2DFallback data={fallbackData} reason={webglError} />;
  }

  const handleResetLive = () => {
    const now = getIstParts();
    setLiveIst(now);
    setSimMinute(now.hour * 60 + now.minute);
    setSimDoy(dateStrToDayOfYear(now.dateStr));
    setSimMode(false);
  };

  const astroSummary = `${solarPos.season} • ${solarPos.shortDateLabel} • ${
    coords.isDeyeGps ? "Deye GPS" : "Kerala GPS"
  } • Sun Elev: ${solarPos.elevationDeg.toFixed(1)}° • Az: ${solarPos.azimuthDeg.toFixed(1)}° (${solarPos.compassLabel})`;

  return (
    <Solar3DErrorBoundary fallbackData={fallbackData}>
      <section
        aria-label="3D Solar Energy Circulation & Sun-Path Visualizer"
        className={`relative rounded-2xl liquid-card w-full min-w-0 overflow-hidden transition-all duration-300 ${
          justUpdated ? "ring-1 ring-emerald-500/35" : ""
        }`}
      >
        {/* Top Bar + Gear Customizer */}
        <div className="flex items-center justify-between gap-2 px-3 sm:px-4 pt-3 pb-2 border-b border-white/30 dark:border-white/[0.08]">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-zinc-50 truncate">
              3D Solar Flow
            </h2>
            <LiveStatusBadge fallbackConnected={deyeConnected} />
            {simMode && (
              <span className="inline-flex items-center rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                Sim
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {lastUpdated12h && !simMode && (
              <span className="hidden sm:inline text-[10px] font-medium text-slate-500 dark:text-zinc-400 tabular-nums">
                {lastUpdated12h}
              </span>
            )}
            <button
              type="button"
              onClick={() => setGearOpen((v) => !v)}
              title="Configure rooftop split & base load"
              className="liquid-press inline-flex items-center gap-1 rounded-xl liquid-subcard px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-zinc-200"
            >
              <Settings2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span className="hidden sm:inline">
                {prefs.primaryPanels}+{prefs.secondaryPanels}
              </span>
            </button>
          </div>
        </div>

        {/* Compact Array Split & Base Load Popover */}
        {gearOpen && (
          <div className="px-3 sm:px-4 py-2.5 border-b border-white/30 dark:border-white/[0.08] bg-white/45 dark:bg-white/[0.04] grid grid-cols-3 gap-2 text-xs">
            <label className="space-y-1">
              <span className="block text-[10px] font-medium text-slate-600 dark:text-zinc-400">
                Primary Slope
              </span>
              <input
                type="number"
                min={1}
                max={10}
                value={prefs.primaryPanels}
                onChange={(e) =>
                  updatePrefs({
                    primaryPanels: Math.min(10, Math.max(1, Number(e.target.value) || 5)),
                  })
                }
                className="w-full rounded-lg liquid-subcard px-2 py-1 text-xs tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[10px] font-medium text-slate-600 dark:text-zinc-400">
                Secondary Slope
              </span>
              <input
                type="number"
                min={1}
                max={10}
                value={prefs.secondaryPanels}
                onChange={(e) =>
                  updatePrefs({
                    secondaryPanels: Math.min(
                      10,
                      Math.max(1, Number(e.target.value) || 4)
                    ),
                  })
                }
                className="w-full rounded-lg liquid-subcard px-2 py-1 text-xs tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[10px] font-medium text-slate-600 dark:text-zinc-400">
                Base Load (W)
              </span>
              <input
                type="number"
                min={50}
                max={2500}
                step={20}
                value={prefs.estBaseLoadW}
                onChange={(e) =>
                  updatePrefs({
                    estBaseLoadW: Math.min(
                      2500,
                      Math.max(50, Number(e.target.value) || 280)
                    ),
                  })
                }
                className="w-full rounded-lg liquid-subcard px-2 py-1 text-xs tabular-nums"
              />
            </label>
          </div>
        )}

        {/* Slim Astronomical Status Pill (Mobile & Tablet clear above 3D viewport) */}
        <div className="lg:hidden px-3 py-1.5 border-b border-white/20 dark:border-white/[0.06] flex items-center justify-center gap-1.5 text-[10px] sm:text-[11px] font-medium text-slate-700 dark:text-zinc-200 tabular-nums text-center">
          <Compass className="h-3 w-3 text-amber-500 shrink-0" />
          <span className="truncate">{astroSummary}</span>
        </div>

        {/* 3D Viewport Stage + Docked 4-Corner HUD */}
        <div
          className={`relative w-full h-[300px] sm:h-[370px] lg:h-[450px] bg-gradient-to-b ${skyBackgroundClass} transition-colors duration-700 overflow-hidden`}
        >
          {/* Three.js Canvas */}
          <Solar3DScene
            latitude={coords.latitude}
            longitude={coords.longitude}
            dateStr={activeDateStr}
            sunriseMinute={activeSunWindow.sunriseMinute}
            sunsetMinute={activeSunWindow.sunsetMinute}
            elevationDeg={solarPos.elevationDeg}
            azimuthDeg={solarPos.azimuthDeg}
            isDaylight={solarPos.isDaylight}
            cloudCoverPct={effectiveCloudCoverPct}
            pvDcW={displayPvDcW}
            inverterAcW={displayAcOutW}
            homeLoadW={displayHomeLoadW}
            exportW={displayExportW}
            importW={displayImportW}
            gridVoltageV={gridVoltageV}
            voltageThresholdV={voltageThresholdV}
            primaryPanels={prefs.primaryPanels}
            secondaryPanels={prefs.secondaryPanels}
            onWebGLFailure={(msg) => setWebglError(msg)}
          />

          {/* Top-Center Floating Astronomical Pill (Desktop lg+) */}
          <div className="hidden lg:flex pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-10 max-w-[calc(100%-460px)]">
            <div className="inline-flex items-center gap-1.5 rounded-full liquid-card px-3 py-1 text-[11px] font-medium text-slate-800 dark:text-zinc-100 tabular-nums whitespace-nowrap shadow-sm">
              <Compass className="h-3.5 w-3.5 text-amber-500 shrink-0" />
              <span className="truncate">{astroSummary}</span>
            </div>
          </div>

          {/* DESKTOP (md+): 4-Corner Docked Apple Liquid Glass Cards */}
          {/* Top-Left: SOLAR ARRAY */}
          <div className="hidden md:block pointer-events-none absolute top-3 left-3 w-44 lg:w-52 z-10">
            <div className="pointer-events-auto rounded-2xl liquid-card p-3 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-semibold tracking-wider uppercase text-slate-500 dark:text-zinc-400">
                  Solar Array
                </span>
                <Sun className="h-3.5 w-3.5 text-amber-500 shrink-0" />
              </div>
              <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-zinc-50 leading-tight">
                {fmtKw(displayPvDcW)}
              </div>
              <div className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 tabular-nums">
                {dayEnergyKwh.toFixed(2)} kWh today
              </div>
              <div className="text-[10px] text-slate-500 dark:text-zinc-400 leading-snug tabular-nums">
                {totalPanels} Panels ({prefs.primaryPanels} + {prefs.secondaryPanels} Split)
                <br />
                {capacityKw.toFixed(1)} kWp • DC Input
              </div>
            </div>
          </div>

          {/* Top-Right: DEYE INVERTER */}
          <div className="hidden md:block pointer-events-none absolute top-3 right-3 w-44 lg:w-52 z-10">
            <div className="pointer-events-auto rounded-2xl liquid-card p-3 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-semibold tracking-wider uppercase text-slate-500 dark:text-zinc-400">
                  Deye Inverter
                </span>
                <Zap className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              </div>
              <div className="text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400 leading-tight">
                {fmtKw(displayAcOutW)} <span className="text-xs font-semibold">AC</span>
              </div>
              <div className="text-[11px] font-medium text-slate-700 dark:text-zinc-200 tabular-nums">
                {displayEffPct > 0 ? `${displayEffPct.toFixed(1)}% Eff` : "Standby"}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-zinc-400 tabular-nums">
                {inverterTempC.toFixed(1)}°C • {gridFrequencyHz.toFixed(2)} Hz
              </div>
            </div>
          </div>

          {/* Bottom-Left: HOME LOAD */}
          <div className="hidden md:block pointer-events-none absolute bottom-3 left-3 w-44 lg:w-52 z-10">
            <div className="pointer-events-auto rounded-2xl liquid-card p-3 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-semibold tracking-wider uppercase text-slate-500 dark:text-zinc-400 truncate">
                  Home Load {isEstimatedLoad ? "(Est.)" : ""}
                </span>
                <Home className="h-3.5 w-3.5 text-orange-500 shrink-0" />
              </div>
              <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-zinc-50 leading-tight">
                {fmtCompactKw(displayHomeLoadW)}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-zinc-400 leading-snug">
                {isEstimatedLoad
                  ? "Fridge & Base Appliances • Self-Consumed"
                  : "External CT Measured • Self-Consumed"}
              </div>
            </div>
          </div>

          {/* Bottom-Right: KSEB GRID */}
          <div className="hidden md:block pointer-events-none absolute bottom-3 right-3 w-48 lg:w-56 z-10">
            <div className="pointer-events-auto rounded-2xl liquid-card p-3 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <span
                  className={`text-[10px] font-semibold tracking-wider uppercase truncate ${
                    isExporting
                      ? "text-emerald-600 dark:text-emerald-400"
                      : isImporting
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-slate-500 dark:text-zinc-400"
                  }`}
                >
                  {isExporting
                    ? "Exporting to KSEB"
                    : isImporting
                    ? "Importing from KSEB"
                    : "KSEB Grid (Idle)"}
                </span>
                <UtilityPole
                  className={`h-3.5 w-3.5 shrink-0 ${
                    isExporting
                      ? "text-emerald-600 dark:text-emerald-400"
                      : isImporting
                      ? "text-amber-500"
                      : "text-slate-400"
                  }`}
                />
              </div>
              <div
                className={`text-lg font-bold tabular-nums leading-tight ${
                  isExporting
                    ? "text-emerald-600 dark:text-emerald-400"
                    : isImporting
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-slate-900 dark:text-zinc-50"
                }`}
              >
                {isExporting
                  ? fmtKw(displayExportW)
                  : isImporting
                  ? fmtKw(displayImportW)
                  : "0.00 kW"}
              </div>
              <div className="text-[11px] font-medium text-slate-700 dark:text-zinc-200 tabular-nums">
                L1 {gridVoltageV > 0 ? `${gridVoltageV.toFixed(1)} V` : "--"}
              </div>
              <div
                className={`flex items-center gap-1 text-[10px] font-medium ${
                  voltLevel === "overvoltage"
                    ? "text-red-600 dark:text-red-400"
                    : voltLevel === "warning"
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-emerald-600 dark:text-emerald-400"
                }`}
              >
                {voltLevel === "normal" ? (
                  <ShieldCheck className="h-3 w-3 shrink-0" />
                ) : (
                  <ShieldAlert className="h-3 w-3 shrink-0" />
                )}
                <span className="truncate">
                  Surge Guard:{" "}
                  {voltLevel === "overvoltage"
                    ? `Alert (${gridVoltageV.toFixed(0)}V)`
                    : voltLevel === "warning"
                    ? `High (near ${voltageThresholdV}V)`
                    : `Normal (under ${voltageThresholdV}V)`}
                </span>
              </div>
            </div>
          </div>

          {/* MOBILE (< md): Compact Corner Badges Leaving Center 3D House & Sun Path Clear */}
          <div className="md:hidden pointer-events-none absolute top-2 left-2 z-10 max-w-[46%]">
            <div className="rounded-xl liquid-card px-2 py-1 text-[10px] font-semibold text-slate-900 dark:text-zinc-50 tabular-nums truncate">
              Solar {fmtKw(displayPvDcW)} ({prefs.primaryPanels}+{prefs.secondaryPanels})
            </div>
          </div>
          <div className="md:hidden pointer-events-none absolute top-2 right-2 z-10 max-w-[46%]">
            <div className="rounded-xl liquid-card px-2 py-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums truncate">
              Inverter {fmtKw(displayAcOutW)}
            </div>
          </div>
          <div className="md:hidden pointer-events-none absolute bottom-2 left-2 z-10 max-w-[46%]">
            <div className="rounded-xl liquid-card px-2 py-1 text-[10px] font-semibold text-slate-900 dark:text-zinc-50 tabular-nums truncate">
              Home Load {fmtKw(displayHomeLoadW)}
              {isEstimatedLoad ? " Est." : ""}
            </div>
          </div>
          <div className="md:hidden pointer-events-none absolute bottom-2 right-2 z-10 max-w-[46%]">
            <div
              className={`rounded-xl liquid-card px-2 py-1 text-[10px] font-semibold tabular-nums truncate ${
                isExporting
                  ? "text-emerald-600 dark:text-emerald-400"
                  : isImporting
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-slate-700 dark:text-zinc-200"
              }`}
            >
              {isExporting
                ? `KSEB Export ${fmtKw(displayExportW)}`
                : isImporting
                ? `KSEB Import ${fmtKw(displayImportW)}`
                : "KSEB Idle 0.00 kW"}
            </div>
          </div>
        </div>

        {/* Bottom Compact Scrubber Bar */}
        <div className="px-3 sm:px-4 py-2.5 border-t border-white/30 dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-2.5 flex-1 min-w-0">
            {/* Time Slider */}
            <label className="flex items-center gap-2 min-w-0">
              <Clock className="h-3.5 w-3.5 text-amber-500 shrink-0" />
              <span className="text-[10px] sm:text-[11px] font-medium text-slate-600 dark:text-zinc-300 tabular-nums w-14 shrink-0">
                {solarPos.time12h}
              </span>
              <input
                type="range"
                min={minScrubMin}
                max={maxScrubMin}
                step={5}
                value={Math.min(maxScrubMin, Math.max(minScrubMin, activeMinute))}
                onChange={(e) => {
                  setSimMode(true);
                  setSimMinute(Number(e.target.value));
                }}
                aria-label="Simulate time of day"
                className="w-full h-1.5 accent-amber-500 cursor-pointer"
              />
            </label>

            {/* Date / Month Slider */}
            <label className="flex items-center gap-2 min-w-0">
              <CalendarDays className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="text-[10px] sm:text-[11px] font-medium text-slate-600 dark:text-zinc-300 tabular-nums w-12 shrink-0">
                {solarPos.shortDateLabel}
              </span>
              <input
                type="range"
                min={1}
                max={365}
                step={1}
                value={simMode ? simDoy : dateStrToDayOfYear(liveIst.dateStr)}
                onChange={(e) => {
                  setSimMode(true);
                  setSimDoy(Number(e.target.value));
                }}
                aria-label="Simulate date and season sun path"
                className="w-full h-1.5 accent-emerald-600 cursor-pointer"
              />
            </label>
          </div>

          {/* Right Action Pills: Live Reset + Grid Voltage */}
          <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={handleResetLive}
              className={`liquid-press inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] sm:text-[11px] font-semibold transition-colors ${
                simMode
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              }`}
            >
              {simMode ? (
                <>
                  <RotateCcw className="h-3 w-3" />
                  <span>Live</span>
                </>
              ) : (
                <>
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span>Live</span>
                </>
              )}
            </button>

            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] sm:text-[11px] font-semibold tabular-nums ${
                voltLevel === "overvoltage"
                  ? "border-red-500/40 bg-red-500/15 text-red-700 dark:text-red-300"
                  : voltLevel === "warning"
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  : "border-slate-300/60 dark:border-white/15 bg-white/40 dark:bg-white/[0.06] text-slate-700 dark:text-zinc-200"
              }`}
            >
              <Activity className="h-3 w-3 shrink-0" />
              <span>{gridVoltageV > 0 ? `${gridVoltageV.toFixed(1)} V` : "-- V"}</span>
            </span>
          </div>
        </div>
      </section>
    </Solar3DErrorBoundary>
  );
}
