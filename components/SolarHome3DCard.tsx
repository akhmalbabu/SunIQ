"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { Compass, Sun, Sunrise, Sunset } from "lucide-react";
import {
  PowerFlow2DFallback,
  PowerFlowFallbackData,
  Solar3DErrorBoundary,
} from "@/components/Solar3DErrorBoundary";
import {
  PanelLayoutSyncStatus,
  Solar3DSettingsSection,
} from "@/components/Solar3DSettingsSection";
import {
  DEFAULT_PANEL_LAYOUT_PREFS,
  PanelLayoutPreferences,
  summarizePanelLayout,
} from "@/lib/solar-3d-config";
import {
  calculateSolarPosition,
  dateStrToDayOfYear,
  dayOfYearToDateStr,
  resolvePlantCoordinates,
  resolveSunWindow,
  simulateSolarPowerAtTime,
} from "@/lib/sun-astronomy";
import { computeSolarDayProgress } from "@/lib/solarCalculations";
import type { IstParts } from "@/lib/time";
import type { ShadowProfilerResult } from "@/lib/shadow-profiler";

const Solar3DScene = dynamic(
  () => import("@/components/Solar3DScene").then((m) => m.Solar3DScene),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-full flex items-center justify-center rounded-lg liquid-subcard text-xs text-slate-500 dark:text-slate-400">
        Loading 3D solar model...
      </div>
    ),
  }
);

export interface SolarHome3DCardProps {
  externalCtInstalled: boolean;
  generationPowerW: number;
  dcInputW: number;
  efficiencyPct: number;
  consumptionPowerW: number | null;
  exportPowerW: number;
  importPowerW: number;
  latitude?: number | null;
  longitude?: number | null;
  plantTimezone?: string | null;
  timezoneLabel: string;
  capacityKw: number;
  dayEnergyKwh: number;
  gridVoltageV: number;
  voltageWarningV: number;
  voltageThresholdV: number;
  isVoltageAlert: boolean;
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
  liveParts: IstParts;
  panelPrefs: PanelLayoutPreferences;
  layoutSyncStatus: PanelLayoutSyncStatus;
  shadowProfile?: ShadowProfilerResult | null;
  onUpdatePanelLayout: (next: PanelLayoutPreferences) => void;
  onSavePanelLayoutNow: () => void;
}

export function SolarHome3DCard({
  externalCtInstalled,
  generationPowerW,
  dcInputW,
  efficiencyPct,
  consumptionPowerW,
  exportPowerW,
  importPowerW,
  latitude,
  longitude,
  plantTimezone,
  timezoneLabel,
  capacityKw,
  dayEnergyKwh,
  gridVoltageV,
  voltageWarningV,
  voltageThresholdV,
  isVoltageAlert,
  cloudCoverPct = 20,
  sunriseIso,
  sunsetIso,
  hourlyWeather,
  liveParts,
  panelPrefs = DEFAULT_PANEL_LAYOUT_PREFS,
  layoutSyncStatus,
  shadowProfile = null,
  onUpdatePanelLayout,
  onSavePanelLayoutNow,
}: SolarHome3DCardProps) {
  const [webglError, setWebglError] = useState<string | null>(null);
  const [simMode, setSimMode] = useState(false);
  const [simMinute, setSimMinute] = useState<number>(
    liveParts.hour * 60 + liveParts.minute
  );
  const [simDoy, setSimDoy] = useState<number>(
    dateStrToDayOfYear(liveParts.dateStr)
  );
  const [showShadowProfile, setShowShadowProfile] = useState(false);

  const coords = useMemo(
    () => resolvePlantCoordinates(latitude, longitude),
    [latitude, longitude]
  );

  const liveMinuteOfDay = liveParts.hour * 60 + liveParts.minute;
  const activeDateStr = simMode
    ? dayOfYearToDateStr(liveParts.year, simDoy)
    : liveParts.dateStr;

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
    [
      simMode,
      sunriseIso,
      sunsetIso,
      coords.latitude,
      coords.longitude,
      activeDateStr,
      plantTimezone,
    ]
  );

  const minScrubMin = activeSunWindow.startHour * 60;
  const maxScrubMin = Math.min(1435, activeSunWindow.endHour * 60);
  const activeMinute = simMode
    ? Math.min(maxScrubMin, Math.max(minScrubMin, simMinute))
    : liveMinuteOfDay;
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

  const simPowers = useMemo(
    () =>
      simulateSolarPowerAtTime({
        elevationDeg: solarPos.elevationDeg,
        capacityKw,
        cloudCoverPct: effectiveCloudCoverPct,
        hasExternalCt: externalCtInstalled,
        baseLoadW: consumptionPowerW ?? 0,
      }),
    [
      solarPos.elevationDeg,
      capacityKw,
      effectiveCloudCoverPct,
      externalCtInstalled,
      consumptionPowerW,
    ]
  );

  // Use real live telemetry in live mode (quiet 0 kW standby after midnight)
  const displayPvDcW = simMode ? simPowers.pvDcW : Math.max(0, Math.round(dcInputW));
  const displayAcOutW = simMode
    ? simPowers.acOutputW
    : Math.max(0, Math.round(generationPowerW));
  const displayHomeLoadW = simMode
    ? simPowers.homeLoadW
    : externalCtInstalled && consumptionPowerW !== null
    ? Math.max(0, Math.round(consumptionPowerW))
    : null;
  const displayExportW = simMode
    ? simPowers.exportW
    : Math.max(0, Math.round(exportPowerW));
  const displayImportW = simMode
    ? simPowers.importW
    : externalCtInstalled
    ? Math.max(0, Math.round(importPowerW))
    : 0;

  const layout = summarizePanelLayout(panelPrefs);

  const solarProgress = simMode
    ? Math.min(
        1,
        Math.max(
          0,
          (activeMinute - activeSunWindow.sunriseMinute) /
            Math.max(1, activeSunWindow.sunsetMinute - activeSunWindow.sunriseMinute)
        )
      )
    : computeSolarDayProgress({
        plantTimezone,
        sunriseMinute: activeSunWindow.sunriseMinute,
        sunsetMinute: activeSunWindow.sunsetMinute,
      });
  const solarProgressPct = Math.round(solarProgress * 100);

  const handleResetLive = () => {
    setSimMinute(liveParts.hour * 60 + liveParts.minute);
    setSimDoy(dateStrToDayOfYear(liveParts.dateStr));
    setSimMode(false);
  };

  const fallbackData: PowerFlowFallbackData = {
    hasExternalCt: externalCtInstalled,
    pvDcW: displayPvDcW,
    inverterAcW: displayAcOutW,
    homeLoadW: displayHomeLoadW,
    exportW: displayExportW,
    importW: displayImportW,
    gridVoltageV,
    voltageThresholdV,
    dayEnergyKwh,
    efficiencyPct,
    layoutSummary: `${layout.totalPanels} Panels (${layout.breakdownLabel})`,
    seasonLabel: solarPos.season,
    elevationDeg: solarPos.elevationDeg,
    azimuthDeg: solarPos.azimuthDeg,
    compassLabel: solarPos.compassLabel,
  };

  return (
    <div className="space-y-3">
      <Solar3DErrorBoundary fallbackData={fallbackData}>
        <section
          aria-label="3D Home Solar Simulation and Sun Path"
          className="rounded-xl liquid-card p-4 sm:p-5 space-y-3 min-w-0 overflow-hidden"
        >
          {/* Clean Header Strip (no overlaid clutter on canvas) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Sun className="h-4 w-4 text-amber-500 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50 truncate">
                3D Home Solar Simulation
              </h2>
              {simMode && (
                <span className="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/12 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  Simulation
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Compass className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                {solarPos.time12h} {timezoneLabel} · Elev{" "}
                {solarPos.elevationDeg.toFixed(1)}° · Az{" "}
                {solarPos.azimuthDeg.toFixed(0)}° {solarPos.compassLabel}
              </span>
            </div>
          </div>

          {/* 3D WebGL Canvas Stage */}
          {webglError ? (
            <PowerFlow2DFallback data={fallbackData} reason={webglError} />
          ) : (
            <div className="relative w-full h-[270px] sm:h-[360px] lg:h-[420px] rounded-lg bg-[#090d16]/5 dark:bg-[#090d16] border border-[var(--suniq-border)] overflow-hidden">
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
                hasExternalCt={externalCtInstalled}
                pvDcW={displayPvDcW}
                inverterAcW={displayAcOutW}
                homeLoadW={displayHomeLoadW}
                exportW={displayExportW}
                importW={displayImportW}
                gridVoltageV={gridVoltageV}
                voltageThresholdV={voltageThresholdV}
                isVoltageAlert={isVoltageAlert}
                panelLayout={panelPrefs}
                shadowWindows={shadowProfile?.windows}
                showShadowProfile={showShadowProfile}
                onWebGLFailure={(msg) => setWebglError(msg)}
              />
            </div>
          )}

          {/* Sunrise → Sunset Progress Bar */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Sunrise className="h-3.5 w-3.5 text-amber-500" />
                {activeSunWindow.sunrise12h}
              </span>
              <span className="text-slate-700 dark:text-slate-200 font-semibold">
                {solarProgressPct}% of daylight
              </span>
              <span className="inline-flex items-center gap-1">
                {activeSunWindow.sunset12h}
                <Sunset className="h-3.5 w-3.5 text-slate-400" />
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-amber-500 dark:bg-amber-400 transition-all duration-500"
                style={{ width: `${solarProgressPct}%` }}
              />
            </div>
          </div>

          {/* Minimal Semantic Legend Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-amber-500" />
                PV → Inverter
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                Grid Export
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-red-500" />
                Over-Voltage Alert
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-slate-400" />
                Standby / Night
              </span>
            </div>

            <span className="tabular-nums font-medium">
              {layout.totalPanels} panels · {layout.compactLabel} · Drag to orbit
            </span>
          </div>
        </section>
      </Solar3DErrorBoundary>

      {/* Collapsible 3D Sun-Path Scrubber & Roof Panel Planner */}
      <Solar3DSettingsSection
        simMode={simMode}
        onSimModeChange={setSimMode}
        activeMinute={activeMinute}
        minScrubMin={minScrubMin}
        maxScrubMin={maxScrubMin}
        onSimMinuteChange={setSimMinute}
        activeDoy={simMode ? simDoy : dateStrToDayOfYear(liveParts.dateStr)}
        onSimDoyChange={setSimDoy}
        onResetLive={handleResetLive}
        time12h={solarPos.time12h}
        shortDateLabel={solarPos.shortDateLabel}
        seasonLabel={solarPos.season}
        sunrise12h={activeSunWindow.sunrise12h}
        sunset12h={activeSunWindow.sunset12h}
        gridVoltageV={gridVoltageV}
        voltageWarningV={voltageWarningV}
        voltageThresholdV={voltageThresholdV}
        prefs={panelPrefs}
        syncStatus={layoutSyncStatus}
        showShadowProfile={showShadowProfile}
        shadowStatusBadge={shadowProfile?.statusBadge}
        onToggleShadowProfile={setShowShadowProfile}
        onUpdatePanelLayout={onUpdatePanelLayout}
        onSavePanelLayoutNow={onSavePanelLayoutNow}
      />
    </div>
  );
}
