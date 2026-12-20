"use client";

import { FileText } from "lucide-react";
import { AutonomousHourlyReportSection } from "@/components/AutonomousHourlyReportSection";
import { AnalysisSection } from "@/components/AnalysisSection";
import { MonthlyPdfReportTrigger } from "@/components/MonthlyPdfReportTrigger";

export default function ReportsClient() {
  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-50 flex items-center gap-2">
            <FileText className="h-4 w-4 text-amber-500" />
            Reports &amp; Energy History
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Automated hourly diagnostics, multi-period generation history, and downloadable monthly PDF reports.
          </p>
        </div>

        <MonthlyPdfReportTrigger compact />
      </div>

      {/* 1. Autonomous Hourly Report */}
      <AutonomousHourlyReportSection />

      {/* 2. Multi-Period Generation & Grid History */}
      <AnalysisSection />
    </div>
  );
}
