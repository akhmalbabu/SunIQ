export interface GridLoadResolution {
  exportPowerW: number;
  importPowerW: number;
  consumptionPowerW: number;
  hasExternalCt: boolean;
}

/**
 * Resolves KSEB grid export/import and home load strictly from real inverter hardware signals.
 * When `externalCtInstalled` is false (default for on-grid inverters without a CT clamp),
 * home load is never guessed or fabricated (`consumptionPowerW = 0`) and active inverter AC
 * output flows directly to Main DB / KSEB Grid.
 */
export function resolveGridAndLoadBalance(input: {
  generationPowerW: number;
  rawGridPower?: number | null;
  rawPurchasePower?: number | null;
  rawWirePower?: number | null;
  rawConsumptionPower?: number | null;
  externalCtInstalled?: boolean;
  invertCtDirection?: boolean;
}): GridLoadResolution {
  const genW = Math.max(0, Math.round(input.generationPowerW || 0));
  const hasExternalCt = Boolean(input.externalCtInstalled);
  const invert = Boolean(input.invertCtDirection);

  const hasGrid =
    input.rawGridPower !== undefined &&
    input.rawGridPower !== null &&
    Number.isFinite(Number(input.rawGridPower));
  const hasPurchase =
    input.rawPurchasePower !== undefined &&
    input.rawPurchasePower !== null &&
    Number.isFinite(Number(input.rawPurchasePower));
  const hasWire =
    input.rawWirePower !== undefined &&
    input.rawWirePower !== null &&
    Number.isFinite(Number(input.rawWirePower));
  const hasCons =
    input.rawConsumptionPower !== undefined &&
    input.rawConsumptionPower !== null &&
    Number.isFinite(Number(input.rawConsumptionPower));

  if (!hasExternalCt) {
    // Pure real-data mode without external CT sensor:
    // Never guess or fabricate home load (consumptionPowerW stays 0).
    // Inverter AC output (or explicit Deye gridPower if positive) feeds Main DB / KSEB grid.
    const rawGrid = hasGrid ? Number(input.rawGridPower) : 0;
    const acOutToGridW =
      genW > 0 ? (rawGrid > 0 ? Math.round(rawGrid) : genW) : 0;
    return {
      exportPowerW: acOutToGridW,
      importPowerW: 0,
      consumptionPowerW: 0,
      hasExternalCt: false,
    };
  }

  let gridVal = hasGrid ? Number(input.rawGridPower) : 0;
  let purchaseVal = hasPurchase ? Number(input.rawPurchasePower) : 0;
  let wireVal = hasWire ? Number(input.rawWirePower) : null;
  const consVal = hasCons ? Number(input.rawConsumptionPower) : 0;

  if (invert) {
    const prevGrid = gridVal;
    const prevPurchase = purchaseVal;
    if (hasGrid || hasPurchase) {
      gridVal =
        prevPurchase > 0
          ? prevPurchase
          : prevGrid < 0
          ? Math.abs(prevGrid)
          : 0;
      purchaseVal =
        prevGrid > 0
          ? prevGrid
          : prevPurchase < 0
          ? Math.abs(prevPurchase)
          : 0;
    }
    if (wireVal !== null) {
      wireVal = -wireVal;
    }
  }

  // Validate whether Deye consumptionPower is from an independent CT load meter
  // rather than a bogus sum (generationPower + |gridPower|)
  const bogusSumDiff = Math.abs(consVal - (genW + Math.abs(gridVal)));
  const bogusWireSumDiff =
    wireVal !== null ? Math.abs(consVal - (genW + Math.abs(wireVal))) : Infinity;
  const isBogusSum =
    consVal > 0 &&
    ((Math.abs(gridVal) > 20 && bogusSumDiff <= 75) ||
      (wireVal !== null &&
        Math.abs(wireVal) > 20 &&
        purchaseVal <= 5 &&
        bogusWireSumDiff <= 75));

  const gridTracksGenerationNoPurchase =
    genW > 50 &&
    purchaseVal <= 5 &&
    Math.abs(gridVal) > 20 &&
    Math.abs(Math.abs(gridVal) - genW) <= Math.max(150, genW * 0.12);

  if (!invert && consVal > 0 && !isBogusSum && !gridTracksGenerationNoPurchase) {
    const consumptionPowerW = Math.round(consVal);
    const netExportW = genW - consumptionPowerW;
    return {
      exportPowerW: Math.max(0, netExportW),
      importPowerW: Math.max(0, -netExportW),
      consumptionPowerW,
      hasExternalCt: true,
    };
  }

  if (purchaseVal <= 5 && Math.abs(gridVal) > 0) {
    if (genW === 0) {
      const impW = Math.round(Math.abs(gridVal));
      return {
        exportPowerW: 0,
        importPowerW: impW,
        consumptionPowerW: impW,
        hasExternalCt: true,
      };
    }
    const expW = Math.round(Math.abs(gridVal));
    return {
      exportPowerW: expW,
      importPowerW: 0,
      consumptionPowerW: Math.max(0, genW - expW),
      hasExternalCt: true,
    };
  }

  if (wireVal !== null && wireVal !== 0 && purchaseVal <= 5 && gridVal === 0) {
    if (wireVal < 0) {
      const expW = Math.abs(Math.round(wireVal));
      return {
        exportPowerW: expW,
        importPowerW: 0,
        consumptionPowerW: Math.max(0, genW - expW),
        hasExternalCt: true,
      };
    }
    if (genW === 0) {
      const impW = Math.round(wireVal);
      return {
        exportPowerW: 0,
        importPowerW: impW,
        consumptionPowerW: impW,
        hasExternalCt: true,
      };
    }
    if (Math.abs(wireVal - genW) <= Math.max(150, genW * 0.15)) {
      const expW = Math.round(wireVal);
      return {
        exportPowerW: expW,
        importPowerW: 0,
        consumptionPowerW: Math.max(0, genW - expW),
        hasExternalCt: true,
      };
    }
    const impW = Math.round(wireVal);
    return {
      exportPowerW: 0,
      importPowerW: impW,
      consumptionPowerW: Math.max(0, genW + impW),
      hasExternalCt: true,
    };
  }

  if (purchaseVal > 5) {
    const expW = gridVal > 5 ? Math.round(gridVal) : 0;
    const impW = Math.round(purchaseVal);
    return {
      exportPowerW: expW,
      importPowerW: impW,
      consumptionPowerW: Math.max(0, genW - expW + impW),
      hasExternalCt: true,
    };
  }

  return {
    exportPowerW: 0,
    importPowerW: 0,
    consumptionPowerW: genW,
    hasExternalCt: true,
  };
}

/**
 * Computes real DC-to-AC inverter conversion efficiency strictly from measured
 * DC Input (W) and AC Output (W). Returns 0 if DC input is inactive/unavailable.
 */
export function computeDcToAcEfficiencyPct(
  acOutputW: number,
  dcInputW: number
): number {
  if (dcInputW <= 20 || acOutputW <= 0) return 0;
  return Number(Math.min(99.9, Math.max(0, (acOutputW / dcInputW) * 100)).toFixed(1));
}

/**
 * Resolves stored Home Load wattage only when an external CT sensor is installed;
 * otherwise returns null so unmeasured Home Load is never guessed.
 */
export function resolveStoredHomeLoadW(input: {
  generationPowerW: number;
  exportPowerW: number;
  importPowerW: number;
  consumptionPowerW: number;
  externalCtInstalled: boolean;
}): number | null {
  if (!input.externalCtInstalled) {
    return null;
  }

  const genW = Math.max(0, Math.round(input.generationPowerW));
  const expW = Math.max(0, Math.round(input.exportPowerW));
  const impW = Math.max(0, Math.round(input.importPowerW));
  const rawConsW = Math.max(0, Math.round(input.consumptionPowerW));

  if (
    rawConsW > 0 &&
    expW > 20 &&
    impW === 0 &&
    Math.abs(rawConsW - (genW + expW)) <= 75
  ) {
    return Math.max(0, genW - expW);
  }

  if (rawConsW > 0) {
    return rawConsW;
  }

  return Math.max(0, genW - expW + impW);
}

/**
 * Normalizes Deye /station/history energy summaries (daily/monthly/yearly) strictly
 * from real meter registers with zero guessed default export percentages.
 */
export function resolveHistoryEnergySummary(input: {
  generationKwh: number;
  rawGridKwh?: number | null;
  rawPurchaseKwh?: number | null;
  rawConsumptionKwh?: number | null;
  externalCtInstalled?: boolean;
  invertCtDirection?: boolean;
}): {
  generationKwh: number;
  exportKwh: number;
  importKwh: number;
  consumptionKwh: number;
} {
  const gen = Math.max(0, Number(input.generationKwh) || 0);
  const hasExternalCt = Boolean(input.externalCtInstalled);
  const invert = Boolean(input.invertCtDirection);

  if (!hasExternalCt) {
    return {
      generationKwh: Number(gen.toFixed(2)),
      exportKwh: 0,
      importKwh: 0,
      consumptionKwh: 0,
    };
  }

  const hasGrid =
    input.rawGridKwh !== undefined &&
    input.rawGridKwh !== null &&
    Number.isFinite(Number(input.rawGridKwh));
  const hasPurchase =
    input.rawPurchaseKwh !== undefined &&
    input.rawPurchaseKwh !== null &&
    Number.isFinite(Number(input.rawPurchaseKwh));
  const hasCons =
    input.rawConsumptionKwh !== undefined &&
    input.rawConsumptionKwh !== null &&
    Number.isFinite(Number(input.rawConsumptionKwh));

  let rawExp = hasGrid ? Number(input.rawGridKwh) : 0;
  let rawImp = hasPurchase ? Number(input.rawPurchaseKwh) : 0;

  if (rawExp < 0) {
    if (gen > 0 && rawImp <= 0) {
      rawExp = Math.abs(rawExp);
    } else {
      rawImp = Math.max(rawImp, Math.abs(rawExp));
      rawExp = 0;
    }
  }

  let exp = Math.max(0, rawExp);
  let imp = Math.max(0, rawImp);
  if (invert) {
    const tmp = exp;
    exp = imp;
    imp = tmp;
  }

  const rawUse = hasCons ? Math.max(0, Number(input.rawConsumptionKwh)) : -1;
  const bogusCons =
    rawUse >= 0 && exp > 0.1 && imp === 0 && Math.abs(rawUse - (gen + exp)) <= 0.2;
  const use =
    !invert && rawUse >= 0 && !bogusCons
      ? rawUse
      : Math.max(0, gen - exp + imp);

  return {
    generationKwh: Number(gen.toFixed(2)),
    exportKwh: Number(exp.toFixed(2)),
    importKwh: Number(imp.toFixed(2)),
    consumptionKwh: Number(use.toFixed(2)),
  };
}
