"use client";

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Download, FileText, Loader2, Printer, X } from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import {
  type MonthlyReportPayload,
  generateMonthlyReportPdfBlob,
} from "@/lib/pdf-builder";
import { useIsMounted } from "@/lib/use-mounted";
import { getIstParts } from "@/lib/time";

function getRecentMonths(currentMonth: string): Array<{ value: string; label: string }> {
  const [yr, mo] = currentMonth.split("-").map(Number);
  const shortNames = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const out: Array<{ value: string; label: string }> = [];
  for (let i = 0; i < 12; i++) {
    const dt = new Date(Date.UTC(yr || 2026, (mo || 1) - 1 - i, 1));
    const value = `${dt.getUTCFullYear()}-${String(
      dt.getUTCMonth() + 1
    ).padStart(2, "0")}`;
    out.push({
      value,
      label: `${shortNames[dt.getUTCMonth()]} ${dt.getUTCFullYear()}`,
    });
  }
  return out;
}

export function MonthlyPdfReportTrigger({
  compact = false,
}: {
  compact?: boolean;
}) {
  const currentMonth = useMemo(() => getIstParts().dateStr.slice(0, 7), []);
  const fallbackMonths = useMemo(
    () => getRecentMonths(currentMonth),
    [currentMonth]
  );

  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<MonthlyReportPayload | null>(null);
  const mounted = useIsMounted();

  const monthOptions = report?.availableMonths?.length
    ? report.availableMonths
    : fallbackMonths;

  const handleOpenReport = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/reports/monthly?month=${encodeURIComponent(selectedMonth)}`,
        { cache: "no-store" }
      );
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = (await res.json()) as MonthlyReportPayload;
      setReport(json);
    } catch {
      setErrorMsg("Unable to load report data.");
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPdfBinary = () => {
    if (!report) return;
    const blob = generateMonthlyReportPdfBlob(report);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `SunIQ-Solar-KSEB-Report-${report.monthPrefix}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <>
      <div className="inline-flex flex-wrap items-center gap-1.5">
        <select
          value={selectedMonth}
          onChange={(e) => setSelectedMonth(e.target.value)}
          aria-label="Select report month and year"
          className="rounded-xl liquid-subcard px-2.5 py-1.5 text-[11px] font-medium text-slate-800 dark:text-zinc-200 tabular-nums"
        >
          {monthOptions.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={handleOpenReport}
          disabled={busy}
          className={`liquid-press inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/15 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-semibold disabled:opacity-60 ${
            compact ? "px-2.5 py-1.5 text-[11px]" : "px-3 py-1.5 text-xs"
          }`}
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <FileText className="h-3.5 w-3.5" />
          )}
          <span>Download Monthly PDF Report</span>
        </button>

        {errorMsg && (
          <span className="text-[10px] text-red-600 dark:text-red-400">
            {errorMsg}
          </span>
        )}
      </div>

      {mounted &&
        report &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="SunIQ Monthly Solar and KSEB PDF Report"
            className="fixed inset-0 z-[110] bg-black/60 backdrop-blur-md overflow-y-auto p-3 sm:p-6 print:static print:p-0 print:bg-white print:overflow-visible"
            onClick={() => setReport(null)}
          >
            <div
              id="suniq-print-report"
              className="mx-auto w-full max-w-3xl rounded-2xl bg-white text-slate-900 shadow-2xl border border-slate-200 overflow-hidden print:shadow-none print:border-0 print:rounded-none print:max-w-none"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Action Bar (hidden when printing to PDF) */}
              <div className="print:hidden flex flex-wrap items-center justify-between gap-2 bg-slate-100 px-4 py-3 border-b border-slate-200">
                <div className="text-xs font-semibold text-slate-700">
                  Monthly Report Preview · {report.monthLabel}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="liquid-press inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-xs font-semibold"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    <span>Print / Save as PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadPdfBinary}
                    className="liquid-press inline-flex items-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white px-3 py-1.5 text-xs font-semibold"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download .PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setReport(null)}
                    aria-label="Close report preview"
                    className="rounded-xl p-1.5 text-slate-500 hover:bg-slate-200"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Printable A4 Report Content */}
              <div className="p-5 sm:p-8 space-y-6 text-slate-900">
                {/* Report Masthead */}
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b-2 border-emerald-600">
                  <div className="flex items-center gap-3">
                    <BrandLogo variant="icon" size="md" />
                    <div>
                      <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900">
                        SunIQ Monthly Solar &amp; KSEB Report
                      </h1>
                      <p className="text-xs font-medium text-emerald-700 tabular-nums">
                        {report.monthLabel} · {report.plant.plantName} ({report.plant.capacityKw.toFixed(1)} kWp)
                      </p>
                    </div>
                  </div>
                  <div className="text-right text-[11px] text-slate-500 tabular-nums">
                    <div>Generated {report.generatedAtLabel} IST</div>
                    <div>{report.plant.coordinatesLabel}</div>
                  </div>
                </div>

                {/* 1. Plant Details */}
                <section className="space-y-2">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                    1. Plant Details
                  </h2>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                      <div className="text-[10px] text-slate-500">Plant &amp; Rating</div>
                      <div className="font-semibold mt-0.5 tabular-nums">
                        {report.plant.plantName} · {report.plant.capacityKw.toFixed(1)} kWp
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                      <div className="text-[10px] text-slate-500">Inverter Topology</div>
                      <div className="font-semibold mt-0.5">
                        {report.plant.systemType}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 col-span-2">
                      <div className="text-[10px] text-slate-500">Custom Array &amp; Orientation</div>
                      <div className="font-semibold mt-0.5 tabular-nums">
                        {report.plant.arraySummary} · Tilt {report.plant.panelTilt}° · Az {report.plant.panelAzimuth}°
                      </div>
                    </div>
                  </div>
                </section>

                {/* 2. Solar Generation Summary */}
                <section className="space-y-2">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                    2. Solar Generation Summary ({report.monthLabel})
                  </h2>
                  <div className="grid grid-cols-3 gap-2.5 text-xs tabular-nums">
                    <div className="rounded-lg bg-emerald-50/70 border border-emerald-200 p-3">
                      <div className="text-[10px] text-emerald-800">Total Solar Yield</div>
                      <div className="text-base font-bold text-emerald-700 mt-0.5">
                        {report.generation.totalKwh.toFixed(2)} kWh
                      </div>
                      <div className="text-[10px] text-emerald-700/80">
                        {report.generation.activeDaysCount} active days
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                      <div className="text-[10px] text-slate-500">Daily Average</div>
                      <div className="text-base font-bold mt-0.5">
                        {report.generation.dailyAvgKwh.toFixed(2)} kWh/d
                      </div>
                      <div className="text-[10px] text-slate-500">Measured avg</div>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                      <div className="text-[10px] text-slate-500">Best Generation Day</div>
                      <div className="text-base font-bold mt-0.5">
                        {report.generation.bestDay
                          ? `${report.generation.bestDay.generationKwh.toFixed(1)} kWh`
                          : "--"}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {report.generation.bestDay?.dateLabel ?? "No data"}
                      </div>
                    </div>
                  </div>
                </section>

                {/* 3. KSEB Net-Metering, Savings & ROI */}
                <section className="space-y-2">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                    3. KSEB Net-Metering, Savings &amp; ROI ({report.billing.cycleRangeLabel})
                  </h2>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular-nums">
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                      <div className="text-[10px] text-slate-500">Exported to KSEB</div>
                      <div className="font-bold text-emerald-700 mt-0.5">
                        {report.billing.exportedKwh.toFixed(1)} kWh
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                      <div className="text-[10px] text-slate-500">Imported from KSEB</div>
                      <div className="font-bold mt-0.5">
                        {report.billing.importedKwh.toFixed(1)} kWh
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                      <div className="text-[10px] text-slate-500">Net Credit / Est. Bill</div>
                      <div className="font-bold mt-0.5">
                        {report.billing.netBalanceKwh >= 0 ? "+" : "-"}
                        {Math.abs(report.billing.netBalanceKwh).toFixed(1)} kWh · ₹
                        {report.billing.estimatedBillInr.toLocaleString("en-IN")}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                      <div className="text-[10px] text-slate-500">Cumulative ROI Progress</div>
                      <div className="font-bold text-emerald-700 mt-0.5">
                        {report.billing.roiProgressPct.toFixed(1)}% (₹
                        {report.billing.cumulativeSavingsInr.toLocaleString("en-IN")})
                      </div>
                    </div>
                  </div>
                </section>

                {/* 4. Grid Loss, Efficiency Health & Cleaning */}
                <section className="space-y-2">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                    4. Grid Reliability, Panel Health &amp; Cleaning Status
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs tabular-nums">
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                      <div className="text-[10px] text-slate-500">
                        KSEB Outage &amp; Over-Volt Loss
                      </div>
                      <div className="font-bold text-red-700 mt-0.5">
                        -{report.reliability.gridLossKwh.toFixed(2)} kWh (~₹
                        {report.reliability.gridLossInr.toLocaleString("en-IN")})
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {report.reliability.gridLossEventsCount} daytime event(s)
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                      <div className="text-[10px] text-slate-500">
                        Panel Efficiency Health &amp; Shade
                      </div>
                      <div className="font-bold text-emerald-700 mt-0.5">
                        {report.reliability.panelHealthLabel}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {report.reliability.shadowStatusBadge}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                      <div className="text-[10px] text-slate-500">
                        Cleaning &amp; Rain Auto-Reset
                      </div>
                      <div className="font-semibold mt-0.5">
                        {report.reliability.cleaningStatusText}
                      </div>
                    </div>
                  </div>
                </section>

                {report.reliability.topGridEvents.length > 0 && (
                  <section className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-700">
                      Monthly Grid Interruption Breakdown
                    </div>
                    <table className="w-full text-left text-[11px] border-collapse tabular-nums">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-1.5 pr-2">Date</th>
                          <th className="py-1.5 px-2">Time Range</th>
                          <th className="py-1.5 px-2">Cause</th>
                          <th className="py-1.5 px-2 text-right">Lost kWh</th>
                          <th className="py-1.5 pl-2 text-right">Lost ₹</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.reliability.topGridEvents.map((ev, idx) => (
                          <tr key={`${ev.dateLabel}-${idx}`}>
                            <td className="py-1 pr-2 font-medium">{ev.dateLabel}</td>
                            <td className="py-1 px-2">{ev.timeRange}</td>
                            <td className="py-1 px-2">{ev.cause}</td>
                            <td className="py-1 px-2 text-right text-red-700">
                              -{ev.lostKwh.toFixed(2)}
                            </td>
                            <td className="py-1 pl-2 text-right font-medium">
                              ₹{ev.lostInr.toLocaleString("en-IN")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>
                )}

                <footer className="pt-3 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-400">
                  <span>SunIQ · On-Grid Single-Phase Solar PV Monitor</span>
                  <span>264.0V Surge Protection · KSEB Net-Metering</span>
                </footer>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
