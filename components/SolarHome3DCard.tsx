"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { Compass, Sunrise, Sunset } from "lucide-react";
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
import {
  computeSolarDayProgress,
  roundTo,
  wattsToKw,
} from "@/lib/solarCalculations";
import type { IstParts } from "@/lib/time";
import type { ShadowProfilerResult } from "@/lib/shadow-profiler";

const Solar3DScene = dynamic(
  () => import("@/components/Solar3DScene").then((m) => m.Solar3DScene),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-full flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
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
  pvVoltageV: number;
  pvCurrentA: number;
  acCurrentA: number;
  gridStatusLabel: string;
  latitude?: number | null;
  longitude?: number | null;
  plantTimezone?: string | null;
  timezoneLabel: string;
  capacityKw: number;
  dayEnergyKwh: number;
  gridVoltageV: number;
  voltageNominalV: number;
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
  pvVoltageV,
  pvCurrentA,
  acCurrentA,
  gridStatusLabel,
  latitude,
  longitude,
  plantTimezone,
  timezoneLabel,
  capacityKw,
  dayEnergyKwh,
  gridVoltageV,
  voltageNominalV,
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
  const [simPvKw, setSimPvKw] = useState<number | null>(null);
  const [simPvVoltageV, setSimPvVoltageV] = useState<number | null>(null);
  const [simGridVoltageV, setSimGridVoltageV] = useState<number | null>(null);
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

  // Derive display values strictly from Live Telemetry by default, or Simulation Preview when toggled
  const displayGridV =
    simMode && simGridVoltageV !== null ? simGridVoltageV : gridVoltageV;
  const displayIsVoltageAlert =
    simMode && simGridVoltageV !== null
      ? displayGridV >= voltageThresholdV
      : isVoltageAlert;

  const rawSimPvW =
    simPvKw !== null ? Math.round(simPvKw * 1000) : simPowers.pvDcW;
  const displayPvDcW = simMode ? rawSimPvW : Math.max(0, Math.round(dcInputW));

  const displayAcOutW = simMode
    ? displayIsVoltageAlert
      ? 0
      : simPvKw !== null
      ? Math.round(rawSimPvW * 0.968)
      : simPowers.acOutputW
    : Math.max(0, Math.round(generationPowerW));

  const displayHomeLoadW = simMode
    ? simPowers.homeLoadW
    : externalCtInstalled && consumptionPowerW !== null
    ? Math.max(0, Math.round(consumptionPowerW))
    : null;

  const displayExportW = simMode
    ? displayIsVoltageAlert
      ? 0
      : externalCtInstalled
      ? Math.max(0, displayAcOutW - (simPowers.homeLoadW ?? 0))
      : displayAcOutW
    : Math.max(0, Math.round(exportPowerW));

  const displayImportW = simMode
    ? externalCtInstalled
      ? Math.max(0, (simPowers.homeLoadW ?? 0) - displayAcOutW)
      : 0
    : externalCtInstalled
    ? Math.max(0, Math.round(importPowerW))
    : 0;

  const displayPvVoltageV = simMode
    ? simPvVoltageV !== null
      ? simPvVoltageV
      : displayPvDcW > 15
      ? 350
      : 0
    : pvVoltageV;

  const displayPvCurrentA = simMode
    ? displayPvDcW > 15 && displayPvVoltageV > 10
      ? roundTo(displayPvDcW / displayPvVoltageV, 2)
      : 0
    : pvCurrentA;

  const displayAcCurrentA = simMode
    ? displayAcOutW > 15 && displayGridV > 100
      ? roundTo(displayAcOutW / displayGridV, 2)
      : 0
    : acCurrentA;

  const displayEffPct = simMode
    ? displayPvDcW > 20 && displayAcOutW > 0
      ? roundTo(Math.min(99.9, (displayAcOutW / displayPvDcW) * 100), 1)
      : 0
    : efficiencyPct;

  const displaySolarKw = wattsToKw(displayPvDcW);
  const displayGridStatus = displayIsVoltageAlert
    ? "Over-Voltage Alert"
    : displayExportW > 15
    ? "Export"
    : externalCtInstalled && displayImportW > 15
    ? "Import"
    : displayAcOutW >= 25
    ? "Generating"
    : simMode
    ? "Grid Standby"
    : gridStatusLabel;

  const headroomV =
    displayGridV > 0 ? roundTo(voltageThresholdV - displayGridV, 1) : null;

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
    setSimPvKw(null);
    setSimPvVoltageV(null);
    setSimGridVoltageV(null);
    setSimMode(false);
  };

  const handleSimModeChange = (nextSim: boolean) => {
    setSimMode(nextSim);
    if (!nextSim) {
      setSimPvKw(null);
      setSimPvVoltageV(null);
      setSimGridVoltageV(null);
    }
  };

  const fallbackData: PowerFlowFallbackData = {
    hasExternalCt: externalCtInstalled,
    pvDcW: displayPvDcW,
    inverterAcW: displayAcOutW,
    homeLoadW: displayHomeLoadW,
    exportW: displayExportW,
    importW: displayImportW,
    gridVoltageV: displayGridV,
    voltageThresholdV,
    dayEnergyKwh,
    efficiencyPct: displayEffPct,
    layoutSummary: `${layout.totalPanels} Panels (${layout.breakdownLabel})`,
    seasonLabel: solarPos.season,
    elevationDeg: solarPos.elevationDeg,
    azimuthDeg: solarPos.azimuthDeg,
    compassLabel: solarPos.compassLabel,
  };

  return (
    <div className="space-y-4">
      {/* COMPLETELY BOX-FREE & BLENDED 3D Solar Simulation Stage */}
      <Solar3DErrorBoundary fallbackData={fallbackData}>
        <section
          aria-label="3D Home Solar Simulation and Sun Path"
          className="relative w-full min-w-0 overflow-visible space-y-2.5"
        >
          {/* Whisper-quiet floating astronomical status strip (no box wrapping canvas) */}
          <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                  displayIsVoltageAlert
                    ? "bg-red-500 animate-pulse"
                    : simMode
                    ? "bg-amber-500"
                    : displayAcOutW >= 25
                    ? "bg-emerald-500 animate-pulse"
                    : "bg-slate-400"
                }`}
              />
              <Compass className="h-3.5 w-3.5 text-amber-500 shrink-0" />
              <span>
                {solarPos.season} · {solarPos.shortDateLabel} · {solarPos.time12h}{" "}
                {timezoneLabel} · Elev {solarPos.elevationDeg.toFixed(1)}° · Az{" "}
                {solarPos.azimuthDeg.toFixed(0)}° ({solarPos.compassLabel})
              </span>
            </span>

            {simMode && (
              <span className="inline-flex items-center rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                Simulation Preview
              </span>
            )}
          </div>

          {/* Transparent, Borderless, Unclipped WebGL Canvas Stage */}
          {webglError ? (
            <PowerFlow2DFallback data={fallbackData} reason={webglError} />
          ) : (
            <div className="relative w-full h-[290px] sm:h-[380px] lg:h-[450px] overflow-visible">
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
                gridVoltageV={displayGridV}
                voltageNominalV={voltageNominalV}
                voltageThresholdV={voltageThresholdV}
                isVoltageAlert={displayIsVoltageAlert}
                pvVoltageV={displayPvVoltageV}
                pvCurrentA={displayPvCurrentA}
                acCurrentA={displayAcCurrentA}
                efficiencyPct={displayEffPct}
                gridStatusLabel={displayGridStatus}
                panelLayout={panelPrefs}
                shadowWindows={shadowProfile?.windows}
                showShadowProfile={showShadowProfile}
                onWebGLFailure={(msg) => setWebglError(msg)}
              />
            </div>
          )}

          {/* Borderless Inline Voltage & Energy Flow Readout Strip */}
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-1.5 px-2 text-xs tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  displayPvDcW > 15 ? "bg-amber-500" : "bg-slate-400"
                }`}
              />
              <span className="text-slate-500 dark:text-slate-400">PV DC:</span>
              <strong
                className={
                  displayPvDcW > 15
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-slate-700 dark:text-slate-200"
                }
              >
                {displaySolarKw.toFixed(2)} kW
              </strong>
              <span className="text-slate-500 dark:text-slate-400">
                ({displayPvVoltageV.toFixed(1)} V · {displayPvCurrentA.toFixed(2)} A)
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  displayIsVoltageAlert
                    ? "bg-red-500 animate-pulse"
                    : displayExportW > 15
                    ? "bg-emerald-500"
                    : "bg-slate-400"
                }`}
              />
              <span className="text-slate-500 dark:text-slate-400">AC Grid:</span>
              <strong
                className={
                  displayIsVoltageAlert
                    ? "text-red-600 dark:text-red-400"
                    : displayExportW > 15
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-slate-700 dark:text-slate-200"
                }
              >
                {displayGridV > 0 ? `${displayGridV.toFixed(1)} V` : "--"} /{" "}
                {voltageThresholdV.toFixed(0)} V limit
              </strong>
              <span className="text-slate-500 dark:text-slate-400">
                ({displayAcCurrentA.toFixed(2)} A ·{" "}
                {displayIsVoltageAlert
                  ? `+${Math.abs(headroomV ?? 0).toFixed(1)} V OVER`
                  : headroomV !== null
                  ? `${headroomV.toFixed(1)} V headroom`
                  : displayGridStatus}
                )
              </span>
            </span>
          </div>

          {/* Minimal Borderless Sunrise → Sunset Progress Bar */}
          <div className="mx-auto max-w-2xl px-2 space-y-1">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Sunrise className="h-3.5 w-3.5 text-amber-500" />
                {activeSunWindow.sunrise12h}
              </span>
              <span className="text-slate-600 dark:text-slate-300">
                {solarProgressPct}% daylight · {layout.totalPanels} panels (
                {layout.compactLabel}) · Drag to orbit
              </span>
              <span className="inline-flex items-center gap-1">
                {activeSunWindow.sunset12h}
                <Sunset className="h-3.5 w-3.5 text-slate-400" />
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-slate-200/80 dark:bg-slate-800/80 overflow-hidden">
              <div
                className="h-full rounded-full bg-amber-500 dark:bg-amber-400 transition-all duration-500"
                style={{ width: `${solarProgressPct}%` }}
              />
            </div>
          </div>
        </section>
      </Solar3DErrorBoundary>

      {/* Collapsible 3D Simulation & Panel Layout Settings */}
      <Solar3DSettingsSection
        simMode={simMode}
        onSimModeChange={handleSimModeChange}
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
        capacityKw={capacityKw}
        pvVoltageV={displayPvVoltageV}
        pvCurrentA={displayPvCurrentA}
        solarKw={displaySolarKw}
        simPvKw={simPvKw}
        onSimPvKwChange={setSimPvKw}
        simPvVoltageV={simPvVoltageV}
        onSimPvVoltageChange={setSimPvVoltageV}
        simGridVoltageV={simGridVoltageV}
        onSimGridVoltageChange={setSimGridVoltageV}
        gridVoltageV={displayGridV}
        voltageNominalV={voltageNominalV}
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
