"use client";

import React from "react";
import { Activity, AlertTriangle, Home, Sun, UtilityPole, Zap } from "lucide-react";

export interface PowerFlowFallbackData {
  hasExternalCt: boolean;
  pvDcW: number;
  inverterAcW: number;
  homeLoadW: number | null;
  exportW: number;
  importW: number;
  gridVoltageV: number;
  voltageThresholdV: number;
  dayEnergyKwh: number;
  efficiencyPct: number;
  layoutSummary: string;
  seasonLabel: string;
  elevationDeg: number;
  azimuthDeg: number;
  compassLabel: string;
}

export function PowerFlow2DFallback({
  data,
  reason,
}: {
  data: PowerFlowFallbackData;
  reason?: string;
}) {
  const isExporting = data.exportW > 0;
  const isImporting = data.hasExternalCt && data.importW > 0 && !isExporting;
  const fmtPower = (w: number) =>
    w >= 1000 ? `${(w / 1000).toFixed(2)} kW` : `${Math.round(w)} W`;

  return (
    <div className="rounded-2xl liquid-card p-3.5 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sun className="h-4 w-4 text-amber-500" />
          <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-zinc-50">
            Solar Circulation (2D Fallback)
          </span>
        </div>
        <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 tabular-nums">
          {data.seasonLabel} · Elev {data.elevationDeg.toFixed(1)}° · Az{" "}
          {data.azimuthDeg.toFixed(1)}° ({data.compassLabel})
        </span>
      </div>

      {reason && (
        <div className="flex items-center gap-2 rounded-xl liquid-subcard px-3 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{reason}</span>
        </div>
      )}

      <div
        className={`grid gap-2.5 ${
          data.hasExternalCt
            ? "grid-cols-2 lg:grid-cols-4"
            : "grid-cols-1 sm:grid-cols-3"
        }`}
      >
        <div className="rounded-xl liquid-subcard p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-zinc-400">
            <Sun className="h-3.5 w-3.5 text-amber-500" />
            <span>Solar Array ({data.layoutSummary})</span>
          </div>
          <div className="mt-1 text-base font-bold tabular-nums text-slate-900 dark:text-zinc-50">
            {fmtPower(data.pvDcW)}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-zinc-400 tabular-nums">
            {data.dayEnergyKwh.toFixed(2)} kWh today
          </div>
        </div>

        <div className="rounded-xl liquid-subcard p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-zinc-400">
            <Zap className="h-3.5 w-3.5 text-emerald-600" />
            <span>Deye Inverter</span>
          </div>
          <div className="mt-1 text-base font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
            {fmtPower(data.inverterAcW)}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-zinc-400 tabular-nums">
            {data.efficiencyPct > 0 ? `${data.efficiencyPct.toFixed(1)}% eff` : "Standby"}
          </div>
        </div>

        {data.hasExternalCt && data.homeLoadW !== null && (
          <div className="rounded-xl liquid-subcard p-3">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-zinc-400">
              <Home className="h-3.5 w-3.5 text-orange-500" />
              <span>Home Load</span>
            </div>
            <div className="mt-1 text-base font-bold tabular-nums text-slate-900 dark:text-zinc-50">
              {fmtPower(data.homeLoadW)}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-zinc-400">
              CT Measured
            </div>
          </div>
        )}

        <div className="rounded-xl liquid-subcard p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-zinc-400">
            <UtilityPole className="h-3.5 w-3.5 text-emerald-600" />
            <span>
              {isExporting
                ? "KSEB Grid / Export"
                : isImporting
                ? "Importing KSEB"
                : "KSEB Grid (Idle)"}
            </span>
          </div>
          <div
            className={`mt-1 text-base font-bold tabular-nums ${
              isExporting
                ? "text-emerald-600 dark:text-emerald-400"
                : isImporting
                ? "text-amber-600 dark:text-amber-400"
                : "text-slate-900 dark:text-zinc-50"
            }`}
          >
            {isExporting
              ? fmtPower(data.exportW)
              : isImporting
              ? fmtPower(data.importW)
              : "0 W"}
          </div>
          <div className="flex items-center gap-1 text-[10px] text-slate-500 dark:text-zinc-400 tabular-nums">
            <Activity className="h-3 w-3" />
            <span>
              L1 {data.gridVoltageV > 0 ? `${data.gridVoltageV.toFixed(1)}V` : "--"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

interface BoundaryProps {
  fallbackData: PowerFlowFallbackData;
  children: React.ReactNode;
}

interface BoundaryState {
  hasError: boolean;
}

export class Solar3DErrorBoundary extends React.Component<
  BoundaryProps,
  BoundaryState
> {
  constructor(props: BoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    console.error("Solar3DScene runtime fallback triggered:", error.message);
  }

  render() {
    if (this.state.hasError) {
      return (
        <PowerFlow2DFallback
          data={this.props.fallbackData}
          reason="3D WebGL unavailable on this browser — showing 2D telemetry."
        />
      );
    }
    return this.props.children;
  }
}
