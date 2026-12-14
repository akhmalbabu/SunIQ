export interface GridLoadResolution {
  exportPowerW: number;
  importPowerW: number;
  consumptionPowerW: number;
}

/**
 * Resolves KSEB grid export/import direction and home load for a Single-Phase On-Grid
 * (battery-less) solar inverter system across all Deye Cloud field conventions.
 */
export function resolveGridAndLoadBalance(input: {
  generationPowerW: number;
  rawGridPower?: number | null;
  rawPurchasePower?: number | null;
  rawWirePower?: number | null;
  rawConsumptionPower?: number | null;
  invertCtDirection?: boolean;
}): GridLoadResolution {
  const genW = Math.max(0, Math.round(input.generationPowerW || 0));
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

  // Validate whether Deye's consumptionPower comes from an independent CT load meter
  // rather than a bogus sum like (generationPower + gridPower)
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
    };
  }

  // No external CT load meter (or gridPower tracks inverter AC output while purchasePower == 0)
  if (purchaseVal <= 5 && Math.abs(gridVal) > 0) {
    if (genW === 0) {
      // On-grid inverter with no battery cannot export at 0 W PV generation
      const impW = Math.round(Math.abs(gridVal));
      return {
        exportPowerW: 0,
        importPowerW: impW,
        consumptionPowerW: impW,
      };
    }
    const expW = Math.round(Math.abs(gridVal));
    return {
      exportPowerW: expW,
      importPowerW: 0,
      consumptionPowerW: Math.max(0, genW - expW),
    };
  }

  // Signed wirePower fallback when purchasePower and gridPower are both absent
  if (wireVal !== null && wireVal !== 0 && purchaseVal <= 5 && gridVal === 0) {
    if (wireVal < 0) {
      const expW = Math.abs(Math.round(wireVal));
      return {
        exportPowerW: expW,
        importPowerW: 0,
        consumptionPowerW: Math.max(0, genW - expW),
      };
    }
    if (genW === 0) {
      const impW = Math.round(wireVal);
      return {
        exportPowerW: 0,
        importPowerW: impW,
        consumptionPowerW: impW,
      };
    }
    if (Math.abs(wireVal - genW) <= Math.max(150, genW * 0.15)) {
      const expW = Math.round(wireVal);
      return {
        exportPowerW: expW,
        importPowerW: 0,
        consumptionPowerW: Math.max(0, genW - expW),
      };
    }
    const impW = Math.round(wireVal);
    return {
      exportPowerW: 0,
      importPowerW: impW,
      consumptionPowerW: Math.max(0, genW + impW),
    };
  }

  // Explicit grid import
  if (purchaseVal > 5) {
    const expW = gridVal > 5 ? Math.round(gridVal) : 0;
    const impW = Math.round(purchaseVal);
    return {
      exportPowerW: expW,
      importPowerW: impW,
      consumptionPowerW: Math.max(0, genW - expW + impW),
    };
  }

  return {
    exportPowerW: 0,
    importPowerW: 0,
    consumptionPowerW: genW,
  };
}

/**
 * Guards stored telemetry rows against legacy corrupted consumption readings
 * where consumption was computed as (generation + export) instead of (generation - export).
 */
export function sanitizeStoredPowerBalance(input: {
  generationPowerW: number;
  exportPowerW: number;
  importPowerW: number;
  consumptionPowerW: number;
}): number {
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
 * Normalizes Deye /station/history energy summaries (daily/monthly/yearly) so exported
 * solar energy is consistently credited as exportKwh and respects CT inversion.
 */
export function resolveHistoryEnergySummary(input: {
  generationKwh: number;
  rawGridKwh?: number | null;
  rawPurchaseKwh?: number | null;
  rawConsumptionKwh?: number | null;
  invertCtDirection?: boolean;
  defaultExportRatio?: number;
}): {
  generationKwh: number;
  exportKwh: number;
  importKwh: number;
  consumptionKwh: number;
} {
  const gen = Math.max(0, Number(input.generationKwh) || 0);
  const invert = Boolean(input.invertCtDirection);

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

  let rawExp = hasGrid ? Number(input.rawGridKwh) : gen * (input.defaultExportRatio ?? 0.6);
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
