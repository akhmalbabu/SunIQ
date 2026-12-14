import {
  getBillingCycleWindowByOffset,
  type OffsetBillingCycleWindow,
} from "./time";

export interface BillingCalculationInput {
  cycleGenerationKwh: number;
  cycleExportKwh: number;
  cycleImportKwh: number;
  carriedForwardKwh: number;
  importTariffInr: number;
  exportTariffInr: number;
  fixedMonthlyChargeInr: number;
  installationCostInr: number;
  lifetimeGenerationKwh: number;
  lifetimeSavingsInr: number;
  forecastRemainingGenerationKwh: number;
  avgDailyConsumptionKwh: number;
  billingResetDay: number;
  cycleWindow?: OffsetBillingCycleWindow;
  calibrationNote?: string | null;
  calibratedAt?: Date | null;
}

export interface BillingSummaryResult {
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
  netBalanceKwh: number; // positive = banked surplus, negative = net payable units
  energyChargeInr: number;
  fixedChargeInr: number;
  estimatedPayableBillInr: number;
  bankedSurplusCarriedForwardKwh: number;
  exportCreditValueInr: number;
  estimatedBillOrCreditInr: number;
  isCreditBalance: boolean;
  cycleMoneySavedInr: number;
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
}

export function calculateKsebBillingAndRoi(
  input: BillingCalculationInput
): BillingSummaryResult {
  const window =
    input.cycleWindow ?? getBillingCycleWindowByOffset(input.billingResetDay, 0);

  // KSEB Net-Metering Formula:
  // Total Solar Credits (kWh) = Cycle Export (kWh) + Carried-Forward Banked Units (kWh)
  // Net Unit Balance (kWh) = Total Solar Credits (kWh) - Cycle Import (kWh)
  const totalSolarCreditsKwh = Number(
    (input.cycleExportKwh + input.carriedForwardKwh).toFixed(2)
  );
  const netBalanceKwh = Number(
    (totalSolarCreditsKwh - input.cycleImportKwh).toFixed(2)
  );

  const fixedChargeInr = Number(Math.max(0, input.fixedMonthlyChargeInr).toFixed(0));
  let energyChargeInr = 0;
  let estimatedPayableBillInr = fixedChargeInr;
  let bankedSurplusCarriedForwardKwh = 0;
  let exportCreditValueInr = 0;

  if (netBalanceKwh >= 0) {
    energyChargeInr = 0;
    estimatedPayableBillInr = fixedChargeInr;
    bankedSurplusCarriedForwardKwh = netBalanceKwh;
    exportCreditValueInr = Number((netBalanceKwh * input.exportTariffInr).toFixed(0));
  } else {
    const netImportUnits = Math.abs(netBalanceKwh);
    energyChargeInr = Number((netImportUnits * input.importTariffInr).toFixed(0));
    estimatedPayableBillInr = Number((energyChargeInr + fixedChargeInr).toFixed(0));
    bankedSurplusCarriedForwardKwh = 0;
    exportCreditValueInr = 0;
  }

  // Self-consumed solar avoids import tariff; exported solar offsets imported units at import tariff + export APPC credit
  const selfConsumedKwh = Math.max(0, input.cycleGenerationKwh - input.cycleExportKwh);
  const cycleMoneySavedInr = Number(
    (
      selfConsumedKwh * input.importTariffInr +
      Math.min(input.cycleExportKwh, input.cycleImportKwh) * input.importTariffInr +
      Math.max(0, input.cycleExportKwh - input.cycleImportKwh) * input.exportTariffInr
    ).toFixed(0)
  );

  // End-of-cycle forecaster
  const avgSelfConsumptionRatio =
    input.cycleGenerationKwh > 0
      ? Math.min(0.65, Math.max(0.25, selfConsumedKwh / input.cycleGenerationKwh))
      : 0.38;
  const projectedRemainingExport =
    input.forecastRemainingGenerationKwh * (1 - avgSelfConsumptionRatio);
  const projectedRemainingDirectSolar =
    input.forecastRemainingGenerationKwh * avgSelfConsumptionRatio;
  const projectedRemainingLoad = input.avgDailyConsumptionKwh * window.daysRemaining;
  const projectedRemainingImport = Math.max(
    0,
    projectedRemainingLoad - projectedRemainingDirectSolar
  );

  const projectedEndNetBalanceKwh = window.isCurrentCycle
    ? Number(
        (netBalanceKwh + projectedRemainingExport - projectedRemainingImport).toFixed(1)
      )
    : Number(netBalanceKwh.toFixed(1));

  const projectedEndSurplusLabel = window.isCurrentCycle
    ? projectedEndNetBalanceKwh >= 0
      ? `Projected +${projectedEndNetBalanceKwh.toFixed(1)} kWh banked surplus by cycle end`
      : `Projected ${Math.abs(projectedEndNetBalanceKwh).toFixed(1)} kWh net import by cycle end`
    : netBalanceKwh >= 0
    ? `Closed with +${netBalanceKwh.toFixed(1)} kWh banked surplus`
    : `Closed with ${Math.abs(netBalanceKwh).toFixed(1)} kWh net import`;

  // ROI payback
  const cumulativeSavingsInr = Math.max(0, Math.round(input.lifetimeSavingsInr));
  const remainingToRecoverInr = Math.max(
    0,
    Math.round(input.installationCostInr - cumulativeSavingsInr)
  );
  const paybackProgressPct =
    input.installationCostInr > 0
      ? Math.min(100, Number(((cumulativeSavingsInr / input.installationCostInr) * 100).toFixed(1)))
      : 0;

  const avgDailySavings =
    window.daysElapsed > 0 ? cycleMoneySavedInr / window.daysElapsed : 140;
  const estimatedMonthlySavingsInr = Math.max(2500, Math.round(avgDailySavings * 30));
  const estimatedMonthsRemaining =
    remainingToRecoverInr > 0 && estimatedMonthlySavingsInr > 0
      ? Math.ceil(remainingToRecoverInr / estimatedMonthlySavingsInr)
      : 0;
  const estimatedYearsRemaining = Number((estimatedMonthsRemaining / 12).toFixed(1));

  return {
    cycleStart: window.cycleStart,
    cycleEnd: window.cycleEnd,
    cycleOffset: window.cycleOffset,
    isCurrentCycle: window.isCurrentCycle,
    daysElapsed: window.daysElapsed,
    totalDays: window.totalDays,
    daysRemaining: window.daysRemaining,
    cycleGenerationKwh: Number(input.cycleGenerationKwh.toFixed(2)),
    cycleExportKwh: Number(input.cycleExportKwh.toFixed(2)),
    cycleImportKwh: Number(input.cycleImportKwh.toFixed(2)),
    carriedForwardKwh: Number(input.carriedForwardKwh.toFixed(2)),
    totalSolarCreditsKwh,
    netBalanceKwh,
    energyChargeInr,
    fixedChargeInr,
    estimatedPayableBillInr,
    bankedSurplusCarriedForwardKwh,
    exportCreditValueInr,
    estimatedBillOrCreditInr: estimatedPayableBillInr,
    isCreditBalance: netBalanceKwh >= 0,
    cycleMoneySavedInr,
    projectedEndNetBalanceKwh,
    projectedEndSurplusLabel,
    roi: {
      installationCostInr: Math.round(input.installationCostInr),
      cumulativeSavingsInr,
      remainingToRecoverInr,
      paybackProgressPct,
      estimatedMonthlySavingsInr,
      estimatedMonthsRemaining,
      estimatedYearsRemaining,
    },
  };
}
