"use client";

import { LiveStatusBadge, useLiveTelemetry } from "./LiveTelemetryProvider";
import {
  computeDcToAcEfficiencyPct,
  resolveStoredHomeLoadW,
} from "@/lib/power-balance";

interface PowerFlowCardProps {
  externalCtInstalled?: boolean;
  generationPowerW: number;
  dcInputW?: number;
  efficiencyPct?: number;
  consumptionPowerW: number | null;
  exportPowerW: number;
  importPowerW: number;
  lastUpdated12h?: string;
  deyeConnected?: boolean;
}

function formatWatts(w: number): string {
  const safe = Math.max(0, Math.round(w));
  if (safe >= 1000) {
    return `${(safe / 1000).toFixed(2)} kW`;
  }
  return `${safe.toLocaleString("en-IN")} W`;
}

export function PowerFlowCard({
  externalCtInstalled = false,
  generationPowerW,
  dcInputW = 0,
  efficiencyPct,
  consumptionPowerW,
  exportPowerW,
  importPowerW,
  lastUpdated12h,
  deyeConnected = true,
}: PowerFlowCardProps) {
  const { justUpdated } = useLiveTelemetry();
  const hasExternalCt = Boolean(externalCtInstalled);
  const safeAcOutW = Math.max(0, Math.round(generationPowerW || 0));
  const safeDcInW = Math.max(0, Math.round(dcInputW || 0));
  const resolvedEffPct =
    efficiencyPct !== undefined && efficiencyPct > 0
      ? efficiencyPct
      : computeDcToAcEfficiencyPct(safeAcOutW, safeDcInW);

  const balancedConsumptionW = resolveStoredHomeLoadW({
    generationPowerW: safeAcOutW,
    exportPowerW,
    importPowerW,
    consumptionPowerW: consumptionPowerW ?? 0,
    externalCtInstalled: hasExternalCt,
  });

  const isGenerating = safeAcOutW > 0;
  const activeGridOutW = hasExternalCt
    ? Math.max(0, Math.round(exportPowerW))
    : isGenerating
    ? exportPowerW > 0
      ? Math.round(exportPowerW)
      : safeAcOutW
    : 0;
  const isExporting = activeGridOutW > 0;
  const isImporting = hasExternalCt && importPowerW > 0 && !isExporting;
  const solarToCenterActive = hasExternalCt
    ? isGenerating && (balancedConsumptionW ?? 0) > 0
    : safeDcInW > 0 || isGenerating;

  const gridStateLabel = !hasExternalCt
    ? isGenerating
      ? "Main DB / KSEB"
      : "KSEB Grid (Idle)"
    : isExporting
    ? "Exporting to KSEB"
    : isImporting
    ? "Importing from KSEB"
    : "KSEB Grid (Idle)";

  const statusPill = !hasExternalCt
    ? isGenerating
      ? {
          text:
            resolvedEffPct > 0
              ? `${resolvedEffPct.toFixed(1)}% DC→AC Eff`
              : `AC Output ${formatWatts(safeAcOutW)}`,
          cls: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300",
        }
      : {
          text: "Idle (0 W)",
          cls: "border-slate-200 bg-slate-100 text-slate-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300",
        }
    : isExporting
    ? {
        text: `Exporting ${formatWatts(activeGridOutW)}`,
        cls: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300",
      }
    : isImporting
    ? {
        text: `Importing ${formatWatts(importPowerW)}`,
        cls: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/80 dark:bg-amber-950/60 dark:text-amber-300",
      }
    : isGenerating
    ? {
        text: "Self-Consuming",
        cls: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300",
      }
    : {
        text: "Idle (0 W)",
        cls: "border-slate-200 bg-slate-100 text-slate-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300",
      };

  return (
    <section
      aria-label="Live On-Grid Power Flow"
      className={`rounded-2xl liquid-card p-3.5 sm:p-5 w-full min-w-0 overflow-hidden transition-all duration-300 ${
        justUpdated ? "ring-1 ring-emerald-500/35" : ""
      }`}
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 sm:mb-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <h2 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-zinc-50">
            Live Power Flow
          </h2>
          <LiveStatusBadge fallbackConnected={deyeConnected} />
        </div>

        <div className="flex items-center gap-2">
          {lastUpdated12h && (
            <span className="hidden sm:inline text-[10px] sm:text-[11px] font-medium text-slate-500 dark:text-zinc-400 tabular-nums">
              {lastUpdated12h}
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] sm:text-[11px] font-semibold tabular-nums transition-all duration-300 ${statusPill.cls}`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isExporting || isGenerating
                  ? "bg-emerald-600 animate-pulse"
                  : isImporting
                  ? "bg-amber-500 animate-pulse"
                  : "bg-slate-400"
              }`}
            />
            {statusPill.text}
          </span>
        </div>
      </div>

      {/* Responsive Animated SVG Topology (Solar -> Home <-> KSEB Grid) */}
      <div className="w-full min-w-0 overflow-hidden">
        <svg
          viewBox="0 0 420 198"
          role="img"
          aria-label="Solar to Home and KSEB Grid live energy flow diagram"
          className="w-full h-auto max-w-full block select-none"
        >
          <defs>
            <filter id="pf-glow-emerald" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="2.4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id="pf-glow-amber" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="2.4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <linearGradient id="pf-solar-grad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#10B981" />
              <stop offset="100%" stopColor="#F59E0B" />
            </linearGradient>

            {/* Motion Paths */}
            <path id="pf-path-solar-home" d="M 96 76 Q 130 130 176 138" />
            <path id="pf-path-solar-grid" d="M 110 46 Q 210 20 310 46" />
            <path id="pf-path-grid-home" d="M 324 76 Q 290 130 244 138" />
            <path id="pf-path-inverter-grid" d="M 244 138 Q 290 130 324 76" />
          </defs>

          {/* 1. Path: Solar -> Center Node (Inverter AC or Home Load) */}
          <use
            href="#pf-path-solar-home"
            fill="none"
            stroke={solarToCenterActive ? "#10B981" : "rgba(148,163,184,0.38)"}
            strokeWidth={solarToCenterActive ? 2.5 : 1.75}
            strokeDasharray={solarToCenterActive ? undefined : "5 5"}
            strokeLinecap="round"
            opacity={solarToCenterActive ? 0.85 : 1}
          />
          {solarToCenterActive && (
            <>
              <circle r="4" fill="#FBBF24" filter="url(#pf-glow-emerald)">
                <animateMotion dur="1.7s" repeatCount="indefinite">
                  <mpath href="#pf-path-solar-home" />
                </animateMotion>
              </circle>
              <circle r="3.5" fill="#10B981" filter="url(#pf-glow-emerald)">
                <animateMotion dur="1.7s" begin="0.85s" repeatCount="indefinite">
                  <mpath href="#pf-path-solar-home" />
                </animateMotion>
              </circle>
            </>
          )}

          {/* 2. Path: Solar -> KSEB Grid (CT Mode Direct Export) */}
          <use
            href="#pf-path-solar-grid"
            fill="none"
            stroke={hasExternalCt && isExporting ? "#059669" : "rgba(148,163,184,0.38)"}
            strokeWidth={hasExternalCt && isExporting ? 2.6 : 1.75}
            strokeDasharray={hasExternalCt && isExporting ? undefined : "5 5"}
            strokeLinecap="round"
          />
          {hasExternalCt && isExporting && (
            <>
              <circle r="4.2" fill="#10B981" filter="url(#pf-glow-emerald)">
                <animateMotion dur="1.6s" repeatCount="indefinite">
                  <mpath href="#pf-path-solar-grid" />
                </animateMotion>
              </circle>
              <circle r="3.6" fill="#34D399" filter="url(#pf-glow-emerald)">
                <animateMotion dur="1.6s" begin="0.8s" repeatCount="indefinite">
                  <mpath href="#pf-path-solar-grid" />
                </animateMotion>
              </circle>
            </>
          )}

          {/* 3. Path: Inverter <-> Main DB / KSEB Grid */}
          <use
            href={hasExternalCt ? "#pf-path-grid-home" : "#pf-path-inverter-grid"}
            fill="none"
            stroke={
              isImporting
                ? "#F59E0B"
                : !hasExternalCt && isGenerating
                ? "#059669"
                : "rgba(148,163,184,0.38)"
            }
            strokeWidth={
              isImporting || (!hasExternalCt && isGenerating) ? 2.5 : 1.75
            }
            strokeDasharray={
              isImporting || (!hasExternalCt && isGenerating)
                ? undefined
                : "5 5"
            }
            strokeLinecap="round"
          />
          {!hasExternalCt && isGenerating && (
            <>
              <circle r="4.2" fill="#10B981" filter="url(#pf-glow-emerald)">
                <animateMotion dur="1.6s" repeatCount="indefinite">
                  <mpath href="#pf-path-inverter-grid" />
                </animateMotion>
              </circle>
              <circle r="3.6" fill="#34D399" filter="url(#pf-glow-emerald)">
                <animateMotion dur="1.6s" begin="0.8s" repeatCount="indefinite">
                  <mpath href="#pf-path-inverter-grid" />
                </animateMotion>
              </circle>
            </>
          )}
          {isImporting && (
            <>
              <circle r="4" fill="#F59E0B" filter="url(#pf-glow-amber)">
                <animateMotion dur="1.7s" repeatCount="indefinite">
                  <mpath href="#pf-path-grid-home" />
                </animateMotion>
              </circle>
              <circle r="3.4" fill="#FBBF24" filter="url(#pf-glow-amber)">
                <animateMotion dur="1.7s" begin="0.85s" repeatCount="indefinite">
                  <mpath href="#pf-path-grid-home" />
                </animateMotion>
              </circle>
            </>
          )}

          {/* NODE 1: SOLAR PANELS / SOLAR DC INPUT (Top-Left) */}
          <g transform="translate(76, 52)">
            <circle
              r="28"
              className="fill-white/75 dark:fill-white/[0.08]"
              stroke={
                (hasExternalCt ? isGenerating : safeDcInW > 0 || isGenerating)
                  ? "#059669"
                  : "rgba(148,163,184,0.45)"
              }
              strokeWidth="2"
            />
            {/* Solar panel + sun vector */}
            <g transform="translate(-12, -12)">
              <circle cx="19" cy="5" r="3" fill="#F59E0B" />
              <polygon
                points="3,20 7,10 18,10 21,20"
                fill="none"
                stroke="#059669"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
              <line x1="5" y1="15" x2="19.5" y2="15" stroke="#059669" strokeWidth="1.4" />
              <line x1="12.5" y1="10" x2="12.5" y2="20" stroke="#059669" strokeWidth="1.4" />
            </g>
            <text
              y="43"
              textAnchor="middle"
              className="fill-slate-500 dark:fill-zinc-400 text-[10px] font-medium"
            >
              {hasExternalCt ? "Solar Panels" : "Solar DC Input"}
            </text>
            <text
              y="58"
              textAnchor="middle"
              className={`text-[13px] font-bold tabular-nums transition-all duration-300 ${
                (hasExternalCt ? isGenerating : safeDcInW > 0)
                  ? "fill-emerald-600 dark:fill-emerald-400"
                  : "fill-slate-800 dark:fill-zinc-100"
              }`}
            >
              {formatWatts(hasExternalCt ? safeAcOutW : safeDcInW)}
            </text>
          </g>

          {/* NODE 2: KSEB GRID / MAIN DB (Top-Right) */}
          <g transform="translate(344, 52)">
            <circle
              r="28"
              className={
                isExporting
                  ? "fill-emerald-50 dark:fill-emerald-950/60"
                  : isImporting
                  ? "fill-amber-50 dark:fill-amber-950/60"
                  : "fill-slate-50 dark:fill-zinc-900"
              }
              stroke={
                isExporting
                  ? "#059669"
                  : isImporting
                  ? "#F59E0B"
                  : "rgba(148,163,184,0.45)"
              }
              strokeWidth="2"
            />
            {/* Utility Pylon / Grid tower vector */}
            <g
              transform="translate(-11, -12)"
              fill="none"
              stroke={isExporting ? "#059669" : isImporting ? "#D97706" : "#64748B"}
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M11 2 L7 22 M11 2 L15 22" />
              <path d="M4 8 H18 M6 14 H16 M4 22 H18" />
              <path d="M8 14 L14 20 M14 14 L8 20" />
            </g>
            <text
              y="43"
              textAnchor="middle"
              className="fill-slate-500 dark:fill-zinc-400 text-[10px] font-medium"
            >
              {gridStateLabel}
            </text>
            <text
              y="58"
              textAnchor="middle"
              className={`text-[13px] font-bold tabular-nums transition-all duration-300 ${
                isExporting
                  ? "fill-emerald-600 dark:fill-emerald-400"
                  : isImporting
                  ? "fill-amber-600 dark:fill-amber-400"
                  : "fill-slate-800 dark:fill-zinc-100"
              }`}
            >
              {isExporting
                ? formatWatts(activeGridOutW)
                : isImporting
                ? formatWatts(importPowerW)
                : "0 W"}
            </text>
          </g>

          {/* NODE 3: INVERTER AC OUTPUT (Default) OR HOME LOAD (CT Installed) */}
          <g transform="translate(210, 134)">
            <circle
              r="28"
              className="fill-white/75 dark:fill-white/[0.08]"
              stroke={
                hasExternalCt
                  ? (balancedConsumptionW ?? 0) > 0
                    ? "#0EA5E9"
                    : "rgba(148,163,184,0.45)"
                  : isGenerating
                  ? "#10B981"
                  : "rgba(148,163,184,0.45)"
              }
              strokeWidth="2"
            />
            {hasExternalCt ? (
              <g
                transform="translate(-11, -12)"
                fill="none"
                stroke="#0EA5E9"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M2 11 L11 3 L20 11" />
                <path d="M5 9.5 V20 H17 V9.5" />
                <path d="M9.5 20 V14.5 H12.5 V20" />
              </g>
            ) : (
              <g
                transform="translate(-11, -12)"
                fill="none"
                stroke={isGenerating ? "#10B981" : "#64748B"}
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="3" y="3" width="16" height="16" rx="3" />
                <path d="M12 6.5 L8.5 11.5 H12 L10 15.5 L14 10.5 H10.5 Z" />
              </g>
            )}
            <text
              y="41"
              textAnchor="middle"
              className="fill-slate-500 dark:fill-zinc-400 text-[10px] font-medium"
            >
              {hasExternalCt ? "Home Load" : "Inverter AC Output"}
            </text>
            <text
              y="54"
              textAnchor="middle"
              className="fill-slate-900 dark:fill-zinc-50 text-[13px] font-bold tabular-nums transition-all duration-300"
            >
              {hasExternalCt
                ? formatWatts(balancedConsumptionW ?? 0)
                : formatWatts(safeAcOutW)}
            </text>
          </g>
        </svg>
      </div>
    </section>
  );
}
