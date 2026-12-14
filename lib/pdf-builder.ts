export interface MonthlyReportPayload {
  generatedAtIso: string;
  generatedAtLabel: string;
  monthPrefix: string;
  monthLabel: string;
  availableMonths: Array<{ value: string; label: string }>;
  plant: {
    plantName: string;
    capacityKw: number;
    systemType: string;
    arraySummary: string;
    panelTilt: number;
    panelAzimuth: number;
    coordinatesLabel: string;
  };
  generation: {
    totalKwh: number;
    dailyAvgKwh: number;
    activeDaysCount: number;
    bestDay: {
      date: string;
      dateLabel: string;
      generationKwh: number;
    } | null;
    dailyLedger: Array<{
      date: string;
      dateLabel: string;
      generationKwh: number;
      exportKwh: number;
      importKwh: number;
      savingsInr: number;
    }>;
  };
  billing: {
    cycleRangeLabel: string;
    exportedKwh: number;
    importedKwh: number;
    carriedForwardKwh: number;
    netBalanceKwh: number;
    estimatedBillInr: number;
    isSurplus: boolean;
    monthlySavingsInr: number;
    isCalibrated: boolean;
    roiProgressPct: number;
    cumulativeSavingsInr: number;
    installationCostInr: number;
    remainingToRecoverInr: number;
  };
  reliability: {
    gridLossKwh: number;
    gridLossInr: number;
    gridLossEventsCount: number;
    gridLossBanner: string;
    topGridEvents: Array<{
      dateLabel: string;
      timeRange: string;
      cause: string;
      lostKwh: number;
      lostInr: number;
    }>;
    panelHealthPct: number | null;
    panelHealthLabel: string;
    shadowStatusBadge: string;
    cleaningStatusText: string;
    dryDays: number;
    cleaningRecommended: boolean;
  };
}

function escapePdfText(raw: string): string {
  // Replace Indian Rupee symbol and non-ASCII punctuation cleanly for Helvetica Type1 WinAnsi encoding
  const normalized = raw
    .replace(/₹/g, "Rs. ")
    .replace(/•/g, "-")
    .replace(/–|—/g, "-")
    .replace(/°/g, " deg")
    .replace(/[^\x20-\x7E]/g, " ");
  return normalized
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

/**
 * Builds a standards-compliant single/multi-section A4 PDF-1.4 document binary
 * without requiring runtime external PDF dependencies.
 */
export function generateMonthlyReportPdfBlob(report: MonthlyReportPayload): Blob {
  const cmds: string[] = [];
  const pageW = 595.28;
  const left = 44;
  const right = pageW - 44;
  const contentW = right - left;

  const drawText = (
    text: string,
    x: number,
    y: number,
    size = 10,
    bold = false,
    rgb: [number, number, number] = [0.06, 0.09, 0.16]
  ) => {
    const font = bold ? "/F2" : "/F1";
    cmds.push(
      `BT ${font} ${size} Tf ${rgb[0].toFixed(3)} ${rgb[1].toFixed(
        3
      )} ${rgb[2].toFixed(3)} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(
        2
      )} Tm (${escapePdfText(text)}) Tj ET`
    );
  };

  const drawRect = (
    x: number,
    y: number,
    w: number,
    h: number,
    fillRgb: [number, number, number],
    strokeRgb?: [number, number, number]
  ) => {
    cmds.push(
      `${fillRgb[0].toFixed(3)} ${fillRgb[1].toFixed(3)} ${fillRgb[2].toFixed(
        3
      )} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(
        2
      )} re ${strokeRgb ? "B" : "f"}`
    );
  };

  const drawSectionHeader = (title: string, yTop: number) => {
    drawRect(left, yTop - 18, contentW, 20, [0.02, 0.59, 0.41]);
    drawText(title, left + 10, yTop - 12.5, 10.5, true, [1, 1, 1]);
  };

  const drawKvRow = (
    label: string,
    val: string,
    y: number,
    shaded = false
  ) => {
    if (shaded) {
      drawRect(left, y - 4, contentW, 17, [0.95, 0.97, 0.98]);
    }
    drawText(label, left + 10, y + 1, 9.5, false, [0.32, 0.39, 0.48]);
    drawText(val, left + 220, y + 1, 9.5, true, [0.06, 0.09, 0.16]);
  };

  // Top Banner
  drawRect(0, 762, pageW, 80, [0.03, 0.06, 0.12]);
  drawText("SunIQ Monthly Solar & KSEB Report", left, 804, 17, true, [1, 1, 1]);
  drawText(
    `${report.monthLabel} | ${report.plant.plantName} (${report.plant.capacityKw} kWp)`,
    left,
    784,
    10.5,
    false,
    [0.64, 0.93, 0.8]
  );
  drawText(
    `Generated ${report.generatedAtLabel}`,
    right - 170,
    784,
    8.5,
    false,
    [0.75, 0.8, 0.88]
  );

  // 1. Plant Details
  let y = 740;
  drawSectionHeader("1. PLANT DETAILS & SYSTEM CONFIGURATION", y);
  y -= 34;
  drawKvRow("Plant Name & Capacity", `${report.plant.plantName} (${report.plant.capacityKw.toFixed(1)} kWp)`, y, true);
  y -= 18;
  drawKvRow("System Topology", report.plant.systemType, y, false);
  y -= 18;
  drawKvRow("Single-Roof Panel Array", report.plant.arraySummary, y, true);
  y -= 18;
  drawKvRow(
    "GPS & Orientation",
    `${report.plant.coordinatesLabel} | Tilt ${report.plant.panelTilt} deg | Azimuth ${report.plant.panelAzimuth} deg`,
    y,
    false
  );

  // 2. Solar Generation Summary
  y -= 28;
  drawSectionHeader(`2. SOLAR GENERATION SUMMARY (${report.monthLabel.toUpperCase()})`, y);
  y -= 34;
  drawKvRow("Total Solar Generation", `${report.generation.totalKwh.toFixed(2)} kWh (${report.generation.activeDaysCount} active days)`, y, true);
  y -= 18;
  drawKvRow("Daily Average Generation", `${report.generation.dailyAvgKwh.toFixed(2)} kWh / day`, y, false);
  y -= 18;
  drawKvRow(
    "Best Generation Day",
    report.generation.bestDay
      ? `${report.generation.bestDay.dateLabel} (${report.generation.bestDay.generationKwh.toFixed(2)} kWh)`
      : "No completed generation day logged",
    y,
    true
  );

  // 3. KSEB Net-Metering & Savings + ROI
  y -= 28;
  drawSectionHeader("3. KSEB NET-METERING, SAVINGS & ROI PAYBACK", y);
  y -= 34;
  drawKvRow("Billing Cycle / Period", report.billing.cycleRangeLabel, y, true);
  y -= 18;
  drawKvRow(
    "Exported / Imported Energy",
    `Export ${report.billing.exportedKwh.toFixed(1)} kWh | Import ${report.billing.importedKwh.toFixed(1)} kWh | Banked ${report.billing.carriedForwardKwh.toFixed(1)} kWh`,
    y,
    false
  );
  y -= 18;
  const netSign = report.billing.netBalanceKwh >= 0 ? "+" : "-";
  drawKvRow(
    "Net Unit Balance & Bill",
    `${netSign}${Math.abs(report.billing.netBalanceKwh).toFixed(1)} kWh | Est. Payable Rs. ${report.billing.estimatedBillInr.toLocaleString("en-IN")} (${report.billing.isSurplus ? "Surplus Credit" : "Net Import"})`,
    y,
    true
  );
  y -= 18;
  drawKvRow(
    "Period Value & Cumulative ROI",
    `Period Saved Rs. ${report.billing.monthlySavingsInr.toLocaleString("en-IN")} | ROI ${report.billing.roiProgressPct.toFixed(1)}% (Rs. ${report.billing.cumulativeSavingsInr.toLocaleString("en-IN")} / Rs. ${report.billing.installationCostInr.toLocaleString("en-IN")})`,
    y,
    false
  );

  // 4. Grid Reliability, Health & Cleaning
  y -= 28;
  drawSectionHeader("4. KSEB GRID LOSS, PANEL HEALTH & CLEANING STATUS", y);
  y -= 34;
  drawKvRow(
    "Grid Outage & >253V Losses",
    `${report.reliability.gridLossKwh.toFixed(2)} kWh (~Rs. ${report.reliability.gridLossInr.toLocaleString("en-IN")}) across ${report.reliability.gridLossEventsCount} event(s)`,
    y,
    true
  );
  y -= 18;
  drawKvRow("Panel Efficiency Health", report.reliability.panelHealthLabel, y, false);
  y -= 18;
  drawKvRow("3D Shadow Profiler", report.reliability.shadowStatusBadge, y, true);
  y -= 18;
  drawKvRow("Panel Cleaning Status", report.reliability.cleaningStatusText, y, false);

  // Compact Grid Loss Event Log if present
  if (report.reliability.topGridEvents.length > 0 && y > 140) {
    y -= 24;
    drawText("Recent Daytime Grid Interruptions:", left, y, 9.5, true, [0.15, 0.2, 0.28]);
    y -= 14;
    for (const ev of report.reliability.topGridEvents.slice(0, 5)) {
      if (y < 60) break;
      drawText(
        `${ev.dateLabel} | ${ev.timeRange} | ${ev.cause} | -${ev.lostKwh.toFixed(2)} kWh (Rs. ${ev.lostInr})`,
        left + 8,
        y,
        8.5,
        false,
        [0.3, 0.35, 0.42]
      );
      y -= 13;
    }
  }

  // Footer
  drawRect(left, 36, contentW, 0.7, [0.82, 0.85, 0.9]);
  drawText(
    "SunIQ Smart Solar PV Monitoring - On-Grid Single-Phase Diagnostic Report",
    left,
    22,
    8,
    false,
    [0.45, 0.5, 0.58]
  );

  const streamContent = cmds.join("\n");
  const encoder = new TextEncoder();
  const streamBytes = encoder.encode(streamContent);

  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n",
    `6 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
  ];

  const header = "%PDF-1.4\n";
  let currentOffset = encoder.encode(header).length;
  const offsets: number[] = [];

  for (const obj of objects) {
    offsets.push(currentOffset);
    currentOffset += encoder.encode(obj).length;
  }

  const xrefStart = currentOffset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    xref += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  const fullPdf = header + objects.join("") + xref + trailer;
  return new Blob([encoder.encode(fullPdf)], { type: "application/pdf" });
}
