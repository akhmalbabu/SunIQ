"use client";

import React, { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  IndianRupee,
  PiggyBank,
  SlidersHorizontal,
  TrendingUp,
  Wallet,
  X,
} from "lucide-react";
import { MetricCard } from "@/components/MetricCard";
import { PageLoader } from "@/components/PageLoader";
import { MonthlyPdfReportTrigger } from "@/components/MonthlyPdfReportTrigger";
import { useAuth } from "@/components/AuthProvider";
import {
  fetchWithClientCache,
  getClientCache,
  invalidateClientCache,
  setClientCache,
} from "@/lib/client-cache";
import { useIsMounted } from "@/lib/use-mounted";

interface BillingApiResponse {
  billing: {
    cycleStart: string;
    cycleEnd: string;
    cycleOffset: number;
    isCurrentCycle: boolean;
    daysElapsed: number;
    totalDays: number;
    daysRemaining: number;
    cycleGenerationKwh: number;
    cycleExportKwh: number;
    cycleImportKwh: number;
    carriedForwardKwh: number;
    totalSolarCreditsKwh: number;
    netBalanceKwh: number;
    energyChargeInr: number;
    fixedChargeInr: number;
    estimatedPayableBillInr: number;
    bankedSurplusCarriedForwardKwh: number;
    exportCreditValueInr: number;
    estimatedBillOrCreditInr: number;
    isCreditBalance: boolean;
    cycleMoneySavedInr: number;
    isMeterCalibrated?: boolean;
    directSelfConsumptionKwh?: number | null;
    actualTotalHomeConsumptionKwh?: number | null;
    dailyAvgHomeConsumptionKwh?: number | null;
    calibrationNote?: string | null;
    calibratedAtIso?: string | null;
    projectedEndNetBalanceKwh: number;
    projectedEndSurplusLabel: string;
    roi: {
      installationCostInr: number;
      cumulativeSavingsInr: number;
      remainingToRecoverInr: number;
      paybackProgressPct: number;
      estimatedMonthlySavingsInr: number;
      estimatedMonthsRemaining: number;
      estimatedYearsRemaining: number;
    };
  };
  tariffs: {
    importTariffInr: number;
    exportTariffInr: number;
    fixedMonthlyChargeInr: number;
    carriedForwardUnits: number;
    billingResetDay: number;
  };
  calibration: {
    ksebImportKwh: number;
    ksebExportKwh: number;
    carriedForwardKwh: number;
    note: string;
    calibratedAtLabel: string;
  } | null;
  cycleDays: Array<{
    date: string;
    generationKwh: number;
    exportKwh: number;
    importKwh: number;
    savingsInr: number;
  }>;
}

function formatOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

function formatDateNice(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  if (!y || !m || !d) return ymd;
  const names = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  return `${names[m - 1]} ${d}, ${y}`;
}

export default function BillingAndRoiPage() {
  const { user } = useAuth();
  const userId = user?.id;

  const initialOffset = getClientCache<number>(userId, "ui:billing:offset") ?? 0;
  const initialCached = getClientCache<BillingApiResponse>(
    userId,
    `billing:offset:${initialOffset}`
  );

  const [data, setData] = useState<BillingApiResponse | null>(initialCached);
  const [cycleOffset, setCycleOffset] = useState(initialOffset);
  const [loading, setLoading] = useState(!initialCached);
  const [switchingCycle, setSwitchingCycle] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const mounted = useIsMounted();

  const [exportVal, setExportVal] = useState("");
  const [importVal, setImportVal] = useState("");
  const [carriedVal, setCarriedVal] = useState("");
  const [noteVal, setNoteVal] = useState("");
  const [savingCal, setSavingCal] = useState(false);

  const loadBilling = useCallback(
    async (offset: number) => {
      const cacheKey = `billing:offset:${offset}`;
      try {
        const json = await fetchWithClientCache<BillingApiResponse | null>(
          userId,
          cacheKey,
          async () => {
            const res = await fetch(`/api/billing?offset=${offset}`, {
              cache: "no-store",
            });
            if (!res.ok) return null;
            return (await res.json()) as BillingApiResponse;
          }
        );
        if (json) {
          setData(json);
        }
      } finally {
        setLoading(false);
        setSwitchingCycle(false);
      }
    },
    [userId]
  );

  useEffect(() => {
    void loadBilling(cycleOffset);
  }, [cycleOffset, loadBilling]);

  const openModal = () => {
    if (!data) return;
    setExportVal(String(data.billing.cycleExportKwh));
    setImportVal(String(data.billing.cycleImportKwh));
    setCarriedVal(String(data.billing.carriedForwardKwh));
    setNoteVal(data.calibration?.note ?? "");
    setModalOpen(true);
  };

  const handleSaveCalibration = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCal(true);
    try {
      const res = await fetch("/api/billing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cycleOffset,
          ksebExportKwh: Number(exportVal || 0),
          ksebImportKwh: Number(importVal || 0),
          carriedForwardKwh: Number(carriedVal || 0),
          note: noteVal,
        }),
      });
      if (res.ok) {
        invalidateClientCache(userId, "billing:");
        invalidateClientCache(userId, "dashboard:");
        setModalOpen(false);
        setSwitchingCycle(true);
        await loadBilling(cycleOffset);
      }
    } finally {
      setSavingCal(false);
    }
  };

  if (loading || !data) {
    return <PageLoader cards={6} />;
  }

  const { billing, tariffs, calibration, cycleDays } = data;
  const netSign = billing.netBalanceKwh >= 0 ? "+" : "-";
  const projSign = billing.projectedEndNetBalanceKwh >= 0 ? "+" : "-";
  const isSurplus = billing.netBalanceKwh >= 0;

  return (
    <div className="space-y-4">
      {/* Header & Cycle Switcher */}
      <div className="rounded-2xl liquid-card p-3.5 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-emerald-600 shrink-0" />
              <h1 className="text-base sm:text-lg font-semibold tracking-tight text-slate-900 dark:text-zinc-50 truncate">
                KSEB Bill · {formatOrdinal(tariffs.billingResetDay)} Cycle
              </h1>
            </div>
            <p className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 mt-0.5 tabular-nums truncate">
              {billing.isCurrentCycle ? `${billing.daysRemaining}d left` : "Closed"} · {billing.daysElapsed}/{billing.totalDays}d
              {calibration ? ` · Calibrated ${calibration.calibratedAtLabel}` : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <MonthlyPdfReportTrigger compact />
            <button
              type="button"
              onClick={openModal}
              className="liquid-press inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium px-3 py-2 shrink-0"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Calibrate</span>
            </button>
          </div>
        </div>

        {/* Previous Cycle | Cycle Range | Next Cycle */}
        <div className="flex items-center justify-between gap-2 rounded-xl liquid-subcard px-2.5 py-2">
          <button
            type="button"
            onClick={() => {
              const nextOffset = cycleOffset - 1;
              setClientCache(userId, "ui:billing:offset", nextOffset);
              const cached = getClientCache<BillingApiResponse>(
                userId,
                `billing:offset:${nextOffset}`
              );
              if (cached) setData(cached);
              else setSwitchingCycle(true);
              setCycleOffset(nextOffset);
            }}
            disabled={switchingCycle || cycleOffset <= -36}
            className="liquid-press inline-flex items-center gap-1 rounded-lg liquid-subcard disabled:opacity-40 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-zinc-200 shrink-0"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Previous Cycle</span>
            <span className="sm:hidden">Prev</span>
          </button>

          <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-zinc-100 tabular-nums text-center truncate px-1">
            {formatDateNice(billing.cycleStart)} – {formatDateNice(billing.cycleEnd)}
            {switchingCycle ? " · ..." : ""}
          </span>

          <button
            type="button"
            onClick={() => {
              const nextOffset = Math.min(0, cycleOffset + 1);
              setClientCache(userId, "ui:billing:offset", nextOffset);
              const cached = getClientCache<BillingApiResponse>(
                userId,
                `billing:offset:${nextOffset}`
              );
              if (cached) setData(cached);
              else setSwitchingCycle(true);
              setCycleOffset(nextOffset);
            }}
            disabled={switchingCycle || cycleOffset >= 0}
            className="liquid-press inline-flex items-center gap-1 rounded-lg liquid-subcard disabled:opacity-40 disabled:pointer-events-none px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-zinc-200 shrink-0"
          >
            <span className="hidden sm:inline">Next Cycle</span>
            <span className="sm:hidden">Next</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 6 Net-Metering Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4 items-stretch">
        <MetricCard
          label="Cycle Export"
          value={`${billing.cycleExportKwh.toFixed(1)} kWh`}
          statusLine={`${billing.cycleGenerationKwh.toFixed(1)} kWh gen`}
          valueToneClass="text-emerald-600 dark:text-emerald-400"
          icon={<ArrowUpRight className="h-3.5 w-3.5 text-emerald-600" />}
        />

        <MetricCard
          label="Cycle Import"
          value={`${billing.cycleImportKwh.toFixed(1)} kWh`}
          statusLine={`₹${tariffs.importTariffInr.toFixed(2)}/kWh`}
          icon={<ArrowDownLeft className="h-3.5 w-3.5 text-slate-500" />}
        />

        <MetricCard
          label="Banked Units"
          value={`${billing.carriedForwardKwh.toFixed(1)} kWh`}
          statusLine={`Credits ${billing.totalSolarCreditsKwh.toFixed(1)} kWh`}
          icon={<PiggyBank className="h-3.5 w-3.5 text-emerald-600" />}
        />

        <MetricCard
          label="Net Balance"
          value={`${netSign}${Math.abs(billing.netBalanceKwh).toFixed(1)} kWh`}
          badgeText={isSurplus ? "Surplus" : "Import"}
          badgeTone={isSurplus ? "emerald" : "amber"}
          valueToneClass={
            isSurplus
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-amber-600 dark:text-amber-400"
          }
          statusLine="Credits - Import"
          icon={<TrendingUp className="h-3.5 w-3.5 text-emerald-600" />}
        />

        <MetricCard
          label="Est. Payable"
          value={`₹${billing.estimatedPayableBillInr.toLocaleString("en-IN")}`}
          badgeText={isSurplus ? "Energy ₹0" : "Bill"}
          badgeTone={isSurplus ? "emerald" : "amber"}
          valueToneClass={
            isSurplus
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-slate-900 dark:text-zinc-50"
          }
          statusLine={
            isSurplus
              ? `Banked +${billing.bankedSurplusCarriedForwardKwh.toFixed(1)} kWh · Fixed ₹${billing.fixedChargeInr}`
              : `Energy ₹${billing.energyChargeInr} + Fixed ₹${billing.fixedChargeInr}`
          }
          icon={<IndianRupee className="h-3.5 w-3.5 text-emerald-600" />}
        />

        <MetricCard
          label={billing.isCurrentCycle ? "Cycle Forecast" : "Closing Net"}
          value={
            billing.isCurrentCycle && !billing.isMeterCalibrated
              ? "Needs Cal"
              : `${projSign}${Math.abs(billing.projectedEndNetBalanceKwh).toFixed(1)} kWh`
          }
          valueToneClass={
            billing.isCurrentCycle && !billing.isMeterCalibrated
              ? "text-slate-700 dark:text-zinc-300"
              : billing.projectedEndNetBalanceKwh >= 0
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-amber-600 dark:text-amber-400"
          }
          statusLine={
            billing.isCurrentCycle && !billing.isMeterCalibrated
              ? "Calibrate KSEB meter"
              : billing.projectedEndNetBalanceKwh >= 0
              ? "Banked surplus"
              : "Net import"
          }
          icon={<CalendarClock className="h-3.5 w-3.5 text-emerald-600" />}
        />
      </div>

      {/* Exact Calibrated Energy Math (Zero Guessing) */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4 items-stretch">
        <MetricCard
          label="Direct Self-Use"
          value={
            billing.isMeterCalibrated &&
            billing.directSelfConsumptionKwh !== null &&
            billing.directSelfConsumptionKwh !== undefined
              ? `${billing.directSelfConsumptionKwh.toFixed(1)} kWh`
              : "--"
          }
          badgeText={billing.isMeterCalibrated ? "Exact" : "Uncalibrated"}
          badgeTone={billing.isMeterCalibrated ? "emerald" : "neutral"}
          valueToneClass={
            billing.isMeterCalibrated
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-slate-500 dark:text-zinc-400"
          }
          statusLine={
            billing.isMeterCalibrated
              ? "Deye Gen − KSEB Export"
              : "Calibrate KSEB meter"
          }
        />

        <MetricCard
          label="Total Home Load"
          value={
            billing.isMeterCalibrated &&
            billing.actualTotalHomeConsumptionKwh !== null &&
            billing.actualTotalHomeConsumptionKwh !== undefined
              ? `${billing.actualTotalHomeConsumptionKwh.toFixed(1)} kWh`
              : "--"
          }
          badgeText={billing.isMeterCalibrated ? "Exact" : "Uncalibrated"}
          badgeTone={billing.isMeterCalibrated ? "emerald" : "neutral"}
          statusLine={
            billing.isMeterCalibrated
              ? "Gen + Import − Export"
              : "Needs Export & Import"
          }
        />

        <MetricCard
          label="Daily Avg Load"
          value={
            billing.isMeterCalibrated &&
            billing.dailyAvgHomeConsumptionKwh !== null &&
            billing.dailyAvgHomeConsumptionKwh !== undefined
              ? `${billing.dailyAvgHomeConsumptionKwh.toFixed(1)} kWh/d`
              : "--"
          }
          statusLine={
            billing.isMeterCalibrated
              ? `${billing.daysElapsed}d elapsed average`
              : "Tap Calibrate above"
          }
          className="col-span-2 lg:col-span-1"
        />
      </div>

      {/* ROI Payback Tracker */}
      <section className="rounded-2xl liquid-card p-3.5 sm:p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-emerald-600" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-50">
              ROI &amp; Payback
            </h2>
          </div>

          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
            {billing.roi.paybackProgressPct.toFixed(1)}%
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="h-2.5 w-full rounded-full liquid-subcard overflow-hidden">
            <div
              className="h-full rounded-full bg-emerald-600 transition-all duration-500"
              style={{ width: `${Math.max(2, billing.roi.paybackProgressPct)}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-zinc-400 tabular-nums">
            <span>₹0</span>
            <span>
              {billing.roi.estimatedMonthsRemaining > 0
                ? `~${billing.roi.estimatedYearsRemaining} yrs left`
                : "Recovered"}
            </span>
            <span>₹{billing.roi.installationCostInr.toLocaleString("en-IN")}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4 items-stretch pt-0.5">
          <MetricCard
            label="Install Cost"
            value={`₹${billing.roi.installationCostInr.toLocaleString("en-IN")}`}
            statusLine="Total CAPEX"
          />
          <MetricCard
            label="Total Saved"
            value={`₹${billing.roi.cumulativeSavingsInr.toLocaleString("en-IN")}`}
            valueToneClass="text-emerald-600 dark:text-emerald-400"
            statusLine={`~₹${billing.roi.estimatedMonthlySavingsInr.toLocaleString("en-IN")}/mo`}
          />
          <MetricCard
            label="Remaining ROI"
            value={`₹${billing.roi.remainingToRecoverInr.toLocaleString("en-IN")}`}
            statusLine={`${billing.roi.estimatedMonthsRemaining} months left`}
            className="col-span-2 lg:col-span-1"
          />
        </div>
      </section>

      {/* Cycle Daily Ledger */}
      <section className="rounded-2xl liquid-card p-3.5 sm:p-5">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-50 mb-3">
          Daily Ledger
        </h2>
        {cycleDays.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500 dark:text-zinc-400">
            No records in this cycle.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-black/10 dark:border-white/10 text-slate-500 dark:text-zinc-400">
                  <th className="py-2 pr-3 font-medium">Date</th>
                  <th className="py-2 px-3 font-medium">Gen</th>
                  <th className="py-2 px-3 font-medium">Exp</th>
                  <th className="py-2 px-3 font-medium">Imp</th>
                  <th className="py-2 pl-3 font-medium text-right">Saved</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 dark:divide-white/[0.06]">
                {cycleDays.map((row) => (
                  <tr key={row.date}>
                    <td className="py-2 pr-3 font-medium text-slate-800 dark:text-zinc-200 whitespace-nowrap">
                      {formatDateNice(row.date)}
                    </td>
                    <td className="py-2 px-3">{row.generationKwh.toFixed(1)}</td>
                    <td className="py-2 px-3 text-emerald-600 dark:text-emerald-400">
                      {row.exportKwh.toFixed(1)}
                    </td>
                    <td className="py-2 px-3">{row.importKwh.toFixed(1)}</td>
                    <td className="py-2 pl-3 text-right font-medium">
                      ₹{Math.round(row.savingsInr).toLocaleString("en-IN")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Manual KSEB Meter Calibration Modal */}
      {mounted &&
        modalOpen &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="KSEB Meter Calibration"
            className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-md flex items-end sm:items-center justify-center p-4"
            onClick={() => setModalOpen(false)}
          >
            <div
              className="w-full max-w-md rounded-2xl liquid-card p-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-black/10 dark:border-white/10">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-50">
                    KSEB Meter Calibration
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    {formatDateNice(billing.cycleStart)} – {formatDateNice(billing.cycleEnd)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="liquid-press rounded-xl p-1 text-slate-500 hover:bg-black/5 dark:hover:bg-white/10"
                  aria-label="Close calibration modal"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleSaveCalibration} className="mt-4 space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                    Cycle Export (kWh)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={exportVal}
                    onChange={(e) => setExportVal(e.target.value)}
                    className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                    Cycle Import (kWh)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={importVal}
                    onChange={(e) => setImportVal(e.target.value)}
                    className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                    Banked Units (kWh)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={carriedVal}
                    onChange={(e) => setCarriedVal(e.target.value)}
                    className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs tabular-nums"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                    Note
                  </label>
                  <input
                    type="text"
                    value={noteVal}
                    onChange={(e) => setNoteVal(e.target.value)}
                    placeholder="KSEB meter bill match"
                    className="w-full rounded-xl liquid-subcard px-3 py-2 text-xs"
                  />
                </div>

                <div className="pt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="liquid-press rounded-xl liquid-subcard px-3 py-2 text-xs font-medium text-slate-600 dark:text-zinc-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingCal}
                    className="liquid-press rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-xs font-medium disabled:opacity-60"
                  >
                    {savingCal ? "Saving..." : "Save"}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
