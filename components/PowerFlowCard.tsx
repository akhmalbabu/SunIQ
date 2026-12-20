"use client";

import { useMemo, useState } from "react";
import { Compass, Home, Sun, UtilityPole, Zap } from "lucide-react";
import {
  PowerFlow2DFallback,
  PowerFlowFallbackData,
  Solar3DErrorBoundary,
} from "./Solar3DErrorBoundary";
import { Solar3DScene } from "./Solar3DScene";
import {
  DEFAULT_PANEL_LAYOUT_PREFS,
  PanelLayoutPreferences,
  summarizePanelLayout,
} from "@/lib/solar-3d-config";
import {
  calculateSolarPosition,
  dayOfYearToDateStr,
  resolvePlantCoordinates,
  resolveSunWindow,
  simulateSolarPowerAtTime,
} from "@/lib/sun-astronomy";
import type { IstParts } from "@/lib/time";
import type { ShadowProfilerResult } from "@/lib/shadow-profiler";

export interface PowerFlowCardProps {
  externalCtInstalled?: boolean;
  generationPowerW: number;
  dcInputW?: number;
  efficiencyPct?: number;
  consumptionPowerW: number | null;
  exportPowerW: number;
  importPowerW: number;
  deyeConnected?: boolean;
  latitude?: number | null;
  longitude?: number | null;
  plantTimezone?: string | null;
  capacityKw?: number;
  dayEnergyKwh?: number;
  gridVoltageV?: number;
  voltageThresholdV?: number;
  voltageWarningV?: number;
  inverterTempC?: number;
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
  liveIst: IstParts;
  simMode?: boolean;
  simMinute?: number;
  simDoy?: number;
  panelPrefs?: PanelLayoutPreferences;
  shadowProfile?: ShadowProfilerResult | null;
  showShadowProfile?: boolean;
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
  deyeConnected = true,
  latitude,
  longitude,
  plantTimezone,
  capacityKw = 5.0,
  dayEnergyKwh = 0,
  gridVoltageV = 0,
  voltageThresholdV = 264,
  voltageWarningV = 258,
  inverterTempC = 32,
  cloudCoverPct = 20,
  sunriseIso,
  sunsetIso,
  hourlyWeather,
  liveIst,
  simMode = false,
  simMinute = 720,
  simDoy = 1,
  panelPrefs = DEFAULT_PANEL_LAYOUT_PREFS,
  shadowProfile = null,
  showShadowProfile = false,
}: PowerFlowCardProps) {
  const [webglError, setWebglError] = useState<string | null>(null);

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
        plantTimezone,
      }),
    [simMode, sunriseIso, sunsetIso, coords.latitude, coords.longitude, activeDateStr, plantTimezone]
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
        plantTimezone,
      }),
    [coords.latitude, coords.longitude, activeDateStr, activeMinute, plantTimezone]
  );

  const hasExternalCt = Boolean(externalCtInstalled);
  const liveAcOutW = Math.max(0, Math.round(generationPowerW || 0));
  const livePvDcW = Math.max(0, Math.round(dcInputW || 0));
  const liveHomeLoadW =
    hasExternalCt && consumptionPowerW !== null
      ? Math.max(0, Math.round(consumptionPowerW))
      : null;
  const liveExportW = hasExternalCt
    ? Math.max(0, Math.round(exportPowerW))
    : liveAcOutW > 0
    ? exportPowerW > 0
      ? Math.round(exportPowerW)
      : liveAcOutW
    : 0;
  const liveImportW = hasExternalCt ? Math.max(0, Math.round(importPowerW)) : 0;

  const simPowers = useMemo(
    () =>
      simulateSolarPowerAtTime({
        elevationDeg: solarPos.elevationDeg,
        capacityKw,
        cloudCoverPct: effectiveCloudCoverPct,
        hasExternalCt,
        baseLoadW: liveHomeLoadW ?? 0,
      }),
    [
      solarPos.elevationDeg,
      capacityKw,
      effectiveCloudCoverPct,
      hasExternalCt,
      liveHomeLoadW,
    ]
  );

  const displayPvDcW = simMode ? simPowers.pvDcW : livePvDcW;
  const displayAcOutW = simMode ? simPowers.acOutputW : liveAcOutW;
  const displayHomeLoadW = simMode ? simPowers.homeLoadW : liveHomeLoadW;
  const displayExportW = simMode ? simPowers.exportW : liveExportW;
  const displayImportW = simMode ? simPowers.importW : liveImportW;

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
  const isImporting = hasExternalCt && displayImportW > 0 && !isExporting;
  const layout = summarizePanelLayout(panelPrefs);

  const voltLevel =
    gridVoltageV >= voltageThresholdV
      ? "overvoltage"
      : gridVoltageV >= voltageWarningV
      ? "warning"
      : "normal";

  const surgeSummary =
    voltLevel === "overvoltage"
      ? `Alert (${gridVoltageV.toFixed(0)}V)`
      : voltLevel === "warning"
      ? `High (${voltageThresholdV}V)`
      : `Surge OK (<${voltageThresholdV}V)`;

  const fallbackData: PowerFlowFallbackData = {
    hasExternalCt,
    pvDcW: displayPvDcW,
    inverterAcW: displayAcOutW,
    homeLoadW: displayHomeLoadW,
    exportW: displayExportW,
    importW: displayImportW,
    gridVoltageV,
    voltageThresholdV,
    dayEnergyKwh,
    efficiencyPct: displayEffPct,
    layoutSummary: `${layout.totalPanels} Panels (${layout.breakdownLabel})`,
    seasonLabel: solarPos.season,
    elevationDeg: solarPos.elevationDeg,
    azimuthDeg: solarPos.azimuthDeg,
    compassLabel: solarPos.compassLabel,
  };

  if (webglError) {
    return <PowerFlow2DFallback data={fallbackData} reason={webglError} />;
  }

  const glassMiniCardClass =
    "rounded-xl bg-white/60 dark:bg-white/[0.03] backdrop-blur-md border border-white/65 dark:border-white/[0.08] px-3 py-2.5";

  const gridValueClass = isExporting
    ? "text-emerald-600 dark:text-emerald-400"
    : isImporting
    ? "text-amber-600 dark:text-amber-400"
    : "text-slate-900 dark:text-zinc-50";

  const gridValueText = isExporting
    ? fmtKw(displayExportW)
    : isImporting
    ? fmtKw(displayImportW)
    : "0.00 kW";

  const gridTitleText = isExporting
    ? "KSEB Grid"
    : isImporting
    ? "KSEB Import"
    : "KSEB Grid";

  const astroSummary = `${solarPos.season} • ${solarPos.shortDateLabel} • ${
    coords.isDeyeGps ? "Deye GPS" : "Kerala GPS"
  } • Sun Elev: ${solarPos.elevationDeg.toFixed(1)}° • Az: ${solarPos.azimuthDeg.toFixed(1)}° (${solarPos.compassLabel})`;

  return (
    <Solar3DErrorBoundary fallbackData={fallbackData}>
      <section
        aria-label="3D Solar Energy Circulation & Sun-Path Visualizer"
        className="relative w-full min-w-0 overflow-visible"
      >
        {/* Whisper-quiet top-center astronomical + health/shadow status strip */}
        <div className="flex flex-wrap items-center justify-center gap-1.5 mb-1">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white/60 dark:bg-white/[0.03] backdrop-blur-md border border-white/65 dark:border-white/[0.08] px-3 py-1 text-[10px] sm:text-[11px] font-medium text-slate-700 dark:text-zinc-200 tabular-nums max-w-full">
            <span
              className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                simMode
                  ? "bg-amber-500"
                  : deyeConnected
                  ? "bg-emerald-500 animate-pulse"
                  : "bg-slate-400"
              }`}
            />
            <Compass className="h-3 w-3 text-amber-500 shrink-0" />
            <span className="truncate">{astroSummary}</span>
            {simMode && (
              <span className="text-[9px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                Sim
              </span>
            )}
          </div>

          {shadowProfile && (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white/60 dark:bg-white/[0.03] backdrop-blur-md border border-white/65 dark:border-white/[0.08] px-2.5 py-1 text-[10px] sm:text-[11px] font-medium tabular-nums">
              {shadowProfile.panelHealthPct !== null && (
                <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                  {shadowProfile.panelHealthLabel}
                </span>
              )}
              {shadowProfile.panelHealthPct !== null && (
                <span className="opacity-40">•</span>
              )}
              <span
                className={
                  shadowProfile.hasRecurringShading
                    ? "text-amber-700 dark:text-amber-300 font-medium"
                    : "text-slate-600 dark:text-zinc-300"
                }
              >
                {shadowProfile.statusBadge}
              </span>
            </div>
          )}
        </div>

        {/* Seamless Alpha-Transparent 3D Stage (Zero overflow clipping) */}
        <div className="relative w-full h-[270px] sm:h-[360px] lg:h-[440px] overflow-visible">
          <Solar3DScene
            latitude={coords.latitude}
            longitude={coords.longitude}
            dateStr={activeDateStr}
            plantTimezone={plantTimezone}
            sunriseMinute={activeSunWindow.sunriseMinute}
            sunsetMinute={activeSunWindow.sunsetMinute}
            activeMinute={activeMinute}
            elevationDeg={solarPos.elevationDeg}
            azimuthDeg={solarPos.azimuthDeg}
            isDaylight={solarPos.isDaylight}
            cloudCoverPct={effectiveCloudCoverPct}
            hasExternalCt={hasExternalCt}
            pvDcW={displayPvDcW}
            inverterAcW={displayAcOutW}
            homeLoadW={displayHomeLoadW}
            exportW={displayExportW}
            importW={displayImportW}
            gridVoltageV={gridVoltageV}
            voltageThresholdV={voltageThresholdV}
            panelLayout={panelPrefs}
            shadowWindows={shadowProfile?.windows}
            showShadowProfile={showShadowProfile}
            onWebGLFailure={(msg) => setWebglError(msg)}
          />

          {/* DESKTOP (md+): Minimalist Floating Liquid Glass Mini-Cards */}
          {/* Top-Left: Solar Array */}
          <div className="hidden md:block pointer-events-none absolute top-2 left-1 lg:left-2 w-48 lg:w-52 z-10">
            <div className={`pointer-events-auto ${glassMiniCardClass} space-y-0.5`}>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-semibold tracking-wider uppercase text-slate-500 dark:text-zinc-400">
                  Solar Array
                </span>
                <Sun className="h-3.5 w-3.5 text-amber-500 shrink-0" />
              </div>
              <div className="text-base lg:text-lg font-bold tabular-nums text-slate-900 dark:text-zinc-50 leading-tight">
                {fmtKw(displayPvDcW)}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-zinc-400 tabular-nums truncate">
                {dayEnergyKwh.toFixed(2)} kWh • {layout.compactLabel}
              </div>
            </div>
          </div>

          {/* Top-Right: Deye Inverter */}
          <div className="hidden md:block pointer-events-none absolute top-2 right-1 lg:right-2 w-48 lg:w-52 z-10">
            <div className={`pointer-events-auto ${glassMiniCardClass} space-y-0.5`}>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-semibold tracking-wider uppercase text-slate-500 dark:text-zinc-400">
                  Deye Inverter
                </span>
                <Zap className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              </div>
              <div className="text-base lg:text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400 leading-tight">
                {fmtKw(displayAcOutW)}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-zinc-400 tabular-nums truncate">
                {displayEffPct > 0 ? `${displayEffPct.toFixed(1)}% Eff` : "Standby"} •{" "}
                {inverterTempC.toFixed(1)}°C
              </div>
            </div>
          </div>

          {/* Bottom-Left: Optional Home Load (CT) ONLY when External CT is enabled */}
          {hasExternalCt && displayHomeLoadW !== null && (
            <div className="hidden md:block pointer-events-none absolute bottom-2 left-1 lg:left-2 w-48 lg:w-52 z-10">
              <div className={`pointer-events-auto ${glassMiniCardClass} space-y-0.5`}>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-semibold tracking-wider uppercase text-slate-500 dark:text-zinc-400">
                    Home Load (CT)
                  </span>
                  <Home className="h-3.5 w-3.5 text-orange-500 shrink-0" />
                </div>
                <div className="text-base lg:text-lg font-bold tabular-nums text-slate-900 dark:text-zinc-50 leading-tight">
                  {fmtCompactKw(displayHomeLoadW)}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-zinc-400 truncate">
                  External CT Measured
                </div>
              </div>
            </div>
          )}

          {/* Bottom-Right: KSEB Grid */}
          <div className="hidden md:block pointer-events-none absolute bottom-2 right-1 lg:right-2 w-48 lg:w-52 z-10">
            <div className={`pointer-events-auto ${glassMiniCardClass} space-y-0.5`}>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-semibold tracking-wider uppercase text-slate-500 dark:text-zinc-400">
                  {gridTitleText}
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
              <div className={`text-base lg:text-lg font-bold tabular-nums leading-tight ${gridValueClass}`}>
                {gridValueText}
              </div>
              <div
                className={`text-[10px] tabular-nums truncate ${
                  voltLevel === "overvoltage"
                    ? "text-red-600 dark:text-red-400 font-medium"
                    : voltLevel === "warning"
                    ? "text-amber-600 dark:text-amber-400 font-medium"
                    : "text-slate-500 dark:text-zinc-400"
                }`}
              >
                {gridVoltageV > 0 ? `${gridVoltageV.toFixed(1)}V` : "--"} • {surgeSummary}
              </div>
            </div>
          </div>
        </div>

        {/* MOBILE (< md): Compact Liquid Glass Stat Strip Directly Beneath 3D Scene */}
        <div
          className={`md:hidden mt-2 grid gap-2 ${
            hasExternalCt ? "grid-cols-2" : "grid-cols-3"
          }`}
        >
          <div className={`${glassMiniCardClass} min-w-0 space-y-0.5`}>
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-medium text-slate-500 dark:text-zinc-400 truncate">
                Solar Array
              </span>
              <Sun className="h-3 w-3 text-amber-500 shrink-0" />
            </div>
            <div className="text-sm font-bold tabular-nums text-slate-900 dark:text-zinc-50 truncate">
              {fmtKw(displayPvDcW)}
            </div>
            <div className="text-[9px] text-slate-500 dark:text-zinc-400 tabular-nums truncate">
              {dayEnergyKwh.toFixed(1)} kWh • {layout.compactLabel}
            </div>
          </div>

          <div className={`${glassMiniCardClass} min-w-0 space-y-0.5`}>
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-medium text-slate-500 dark:text-zinc-400 truncate">
                Inverter
              </span>
              <Zap className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
            </div>
            <div className="text-sm font-bold tabular-nums text-emerald-600 dark:text-emerald-400 truncate">
              {fmtKw(displayAcOutW)}
            </div>
            <div className="text-[9px] text-slate-500 dark:text-zinc-400 tabular-nums truncate">
              {displayEffPct > 0 ? `${displayEffPct.toFixed(1)}%` : "--"} •{" "}
              {inverterTempC.toFixed(0)}°C
            </div>
          </div>

          {hasExternalCt && displayHomeLoadW !== null && (
            <div className={`${glassMiniCardClass} min-w-0 space-y-0.5`}>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-medium text-slate-500 dark:text-zinc-400 truncate">
                  Home (CT)
                </span>
                <Home className="h-3 w-3 text-orange-500 shrink-0" />
              </div>
              <div className="text-sm font-bold tabular-nums text-slate-900 dark:text-zinc-50 truncate">
                {fmtCompactKw(displayHomeLoadW)}
              </div>
              <div className="text-[9px] text-slate-500 dark:text-zinc-400 truncate">
                CT Measured
              </div>
            </div>
          )}

          <div className={`${glassMiniCardClass} min-w-0 space-y-0.5`}>
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-medium text-slate-500 dark:text-zinc-400 truncate">
                {gridTitleText}
              </span>
              <UtilityPole className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
            </div>
            <div className={`text-sm font-bold tabular-nums truncate ${gridValueClass}`}>
              {gridValueText}
            </div>
            <div className="text-[9px] text-slate-500 dark:text-zinc-400 tabular-nums truncate">
              {gridVoltageV > 0 ? `${gridVoltageV.toFixed(1)}V` : "--"}
            </div>
          </div>
        </div>
      </section>
    </Solar3DErrorBoundary>
  );
}
