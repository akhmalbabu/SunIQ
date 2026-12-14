import type {
  DailySolarForecast,
  HourlySolarWeather,
} from "./weather-service";
import type { SunWindowBounds } from "./sun-astronomy";
import { formatHourMinute12h } from "./time";

export type AppliancePresetId =
  | "water_pump"
  | "washing_machine"
  | "iron_box"
  | "ev_charger";

export interface AppliancePreset {
  id: AppliancePresetId;
  name: string;
  watts: number;
}

export const DEFAULT_APPLIANCE_PRESETS: AppliancePreset[] = [
  { id: "water_pump", name: "Water Pump / Motor", watts: 1000 },
  { id: "washing_machine", name: "Washing Machine", watts: 800 },
  { id: "iron_box", name: "Iron Box / Heavy Load", watts: 1000 },
  { id: "ev_charger", name: "EV Scooter / Car", watts: 2200 },
];

export type ApplianceReadinessStatus =
  | "optimal_now"
  | "scheduled"
  | "stagger"
  | "partial";

export interface ApplianceAdviceItem {
  id: AppliancePresetId;
  name: string;
  watts: number;
  status: ApplianceReadinessStatus;
  badgeText: string;
  recommendedWindow: string | null;
}

export interface SmartApplianceAdvice {
  bannerText: string;
  surplusWindowLabel: string | null;
  peakPredictedKw: number;
  isLowSolarDay: boolean;
  advisoryNote: string;
  appliances: ApplianceAdviceItem[];
}

export function getAppliancePresetsStorageKey(userId?: string | null): string {
  return userId
    ? `suniq_appliance_presets_v1_${userId}`
    : "suniq_appliance_presets_v1";
}

export function loadStoredAppliancePresets(
  userId?: string | null
): AppliancePreset[] {
  if (typeof window === "undefined") {
    return DEFAULT_APPLIANCE_PRESETS.map((a) => ({ ...a }));
  }
  try {
    const raw = window.localStorage.getItem(getAppliancePresetsStorageKey(userId));
    if (!raw) return DEFAULT_APPLIANCE_PRESETS.map((a) => ({ ...a }));
    const parsed = JSON.parse(raw) as Partial<Record<AppliancePresetId, number>>;
    return DEFAULT_APPLIANCE_PRESETS.map((def) => {
      const candidate = Number(parsed?.[def.id]);
      const watts =
        Number.isFinite(candidate) && candidate >= 100 && candidate <= 15000
          ? Math.round(candidate)
          : def.watts;
      return { ...def, watts };
    });
  } catch {
    return DEFAULT_APPLIANCE_PRESETS.map((a) => ({ ...a }));
  }
}

export function saveStoredAppliancePresets(
  presets: AppliancePreset[],
  userId?: string | null
): void {
  if (typeof window === "undefined") return;
  try {
    const map: Record<string, number> = {};
    for (const p of presets) {
      map[p.id] = p.watts;
    }
    window.localStorage.setItem(
      getAppliancePresetsStorageKey(userId),
      JSON.stringify(map)
    );
  } catch {
    // ignore storage errors
  }
}

function findLongestContiguousWindow(
  hours: HourlySolarWeather[],
  minWatts: number
): { startHour: number; endHour: number; peakWatts: number } | null {
  let bestRun: HourlySolarWeather[] = [];
  let bestPeak = 0;
  let currentRun: HourlySolarWeather[] = [];

  const sorted = [...hours].sort((a, b) => a.hour - b.hour);
  for (const h of sorted) {
    if (h.predictedPowerW >= minWatts) {
      if (
        currentRun.length === 0 ||
        h.hour === currentRun[currentRun.length - 1].hour + 1
      ) {
        currentRun.push(h);
      } else {
        const curPeak = Math.max(...currentRun.map((x) => x.predictedPowerW));
        if (
          currentRun.length > bestRun.length ||
          (currentRun.length === bestRun.length && curPeak > bestPeak)
        ) {
          bestRun = currentRun;
          bestPeak = curPeak;
        }
        currentRun = [h];
      }
    } else if (currentRun.length > 0) {
      const curPeak = Math.max(...currentRun.map((x) => x.predictedPowerW));
      if (
        currentRun.length > bestRun.length ||
        (currentRun.length === bestRun.length && curPeak > bestPeak)
      ) {
        bestRun = currentRun;
        bestPeak = curPeak;
      }
      currentRun = [];
    }
  }

  if (currentRun.length > 0) {
    const curPeak = Math.max(...currentRun.map((x) => x.predictedPowerW));
    if (
      currentRun.length > bestRun.length ||
      (currentRun.length === bestRun.length && curPeak > bestPeak)
    ) {
      bestRun = currentRun;
      bestPeak = curPeak;
    }
  }

  if (bestRun.length === 0) return null;
  return {
    startHour: bestRun[0].hour,
    endHour: Math.min(23, bestRun[bestRun.length - 1].hour + 1),
    peakWatts: bestPeak,
  };
}

function formatHourRange12h(startHour: number, endHour: number): string {
  return `${formatHourMinute12h(startHour, 0)} – ${formatHourMinute12h(
    endHour,
    0
  )}`;
}

export function computeSmartApplianceAdvice(params: {
  todayHourly: HourlySolarWeather[];
  sunWindow?: Partial<SunWindowBounds> | null;
  livePowerW: number;
  isGeneratingDaylight: boolean;
  presets?: AppliancePreset[];
}): SmartApplianceAdvice {
  const presets = params.presets ?? DEFAULT_APPLIANCE_PRESETS;
  const startH = params.sunWindow?.startHour ?? 5;
  const endH = params.sunWindow?.endHour ?? 19;

  const dayHours = params.todayHourly
    .filter((h) => h.hour >= startH && h.hour <= endH)
    .sort((a, b) => a.hour - b.hour);

  const maxPredictedW = dayHours.reduce(
    (mx, h) => Math.max(mx, h.predictedPowerW),
    0
  );
  const peakPredictedKw = Number((maxPredictedW / 1000).toFixed(1));
  const isLowSolarDay = peakPredictedKw < 1.2;

  const surplusRun = findLongestContiguousWindow(dayHours, 1500);
  const moderateRun = surplusRun ?? findLongestContiguousWindow(dayHours, 850);

  const surplusWindowLabel = surplusRun
    ? formatHourRange12h(surplusRun.startHour, surplusRun.endHour)
    : moderateRun
    ? formatHourRange12h(moderateRun.startHour, moderateRun.endHour)
    : null;

  let bannerText = "";
  let advisoryNote = "";
  if (isLowSolarDay) {
    bannerText = `Cloudy / Rainy Solar Day (Peak ~${peakPredictedKw.toFixed(
      1
    )} kW) — Stagger Heavy Loads`;
    advisoryNote =
      "Heavy clouds or rain keep peak output below 1.2 kW. Run appliances one at a time instead of together to minimize KSEB grid import.";
  } else if (surplusRun) {
    const winStr = formatHourRange12h(surplusRun.startHour, surplusRun.endHour);
    bannerText = `Best Solar Window Today: ${winStr} (Peak ~${peakPredictedKw.toFixed(
      1
    )} kW)`;
    advisoryNote =
      "Solar output exceeds 1.5 kW across this continuous window for maximum direct solar use.";
  } else if (moderateRun) {
    const winStr = formatHourRange12h(moderateRun.startHour, moderateRun.endHour);
    bannerText = `Best Solar Window Today: ${winStr} (Peak ~${peakPredictedKw.toFixed(
      1
    )} kW)`;
    advisoryNote =
      "Moderate solar generation expected today. Run heavy appliances sequentially inside the midday window.";
  } else {
    bannerText = "Solar Surplus Window Unavailable Today";
    advisoryNote = "Stagger heavy appliances to reduce peak KSEB import.";
  }

  const appliances: ApplianceAdviceItem[] = presets.map((preset) => {
    if (
      params.isGeneratingDaylight &&
      params.livePowerW >= preset.watts
    ) {
      const win = findLongestContiguousWindow(dayHours, preset.watts);
      return {
        id: preset.id,
        name: preset.name,
        watts: preset.watts,
        status: "optimal_now",
        badgeText: "Optimal Now",
        recommendedWindow: win
          ? formatHourRange12h(win.startHour, win.endHour)
          : null,
      };
    }

    const fullRun = findLongestContiguousWindow(dayHours, preset.watts);
    if (fullRun && !isLowSolarDay) {
      const winStr = formatHourRange12h(fullRun.startHour, fullRun.endHour);
      return {
        id: preset.id,
        name: preset.name,
        watts: preset.watts,
        status: "scheduled",
        badgeText: `Best at ${winStr}`,
        recommendedWindow: winStr,
      };
    }

    if (isLowSolarDay) {
      return {
        id: preset.id,
        name: preset.name,
        watts: preset.watts,
        status: "stagger",
        badgeText: "Stagger Load",
        recommendedWindow: moderateRun
          ? formatHourRange12h(moderateRun.startHour, moderateRun.endHour)
          : null,
      };
    }

    const partialRun = findLongestContiguousWindow(
      dayHours,
      Math.round(preset.watts * 0.65)
    );
    const partialWin = partialRun
      ? formatHourRange12h(partialRun.startHour, partialRun.endHour)
      : surplusWindowLabel;
    return {
      id: preset.id,
      name: preset.name,
      watts: preset.watts,
      status: "partial",
      badgeText: partialWin ? `Best at ${partialWin}` : "Partial Grid",
      recommendedWindow: partialWin,
    };
  });

  return {
    bannerText,
    surplusWindowLabel,
    peakPredictedKw,
    isLowSolarDay,
    advisoryNote,
    appliances,
  };
}

export interface PanelCleaningStatus {
  dryDays: number;
  cleaningRecommended: boolean;
  estimatedDustLossPct: number;
  lastRainDate: string | null;
  lastCleanDate: string | null;
  effectiveResetDate: string | null;
  resetSource: "rain" | "manual" | "unknown";
  todayRainMm: number;
  rainAutoResetToday: boolean;
  statusText: string;
}

function diffDaysIst(earlierDateStr: string, laterDateStr: string): number {
  const t1 = new Date(`${earlierDateStr}T12:00:00+05:30`).getTime();
  const t2 = new Date(`${laterDateStr}T12:00:00+05:30`).getTime();
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return 0;
  return Math.max(0, Math.round((t2 - t1) / 86_400_000));
}

export function computePanelCleaningStatus(params: {
  todayIst: string;
  lastPanelCleanDate?: string | null;
  lastSignificantRainDate?: string | null;
  pastDaysSummary: DailySolarForecast[];
  todaySummary?: DailySolarForecast | null;
  dailySummaries: Array<{
    date: string;
    generationKwh: number;
    isCompleted: boolean;
  }>;
  efficiencyCalFactor: number;
}): PanelCleaningStatus {
  const { todayIst } = params;
  const lastRain =
    params.lastSignificantRainDate && params.lastSignificantRainDate <= todayIst
      ? params.lastSignificantRainDate
      : null;
  const lastClean =
    params.lastPanelCleanDate && params.lastPanelCleanDate <= todayIst
      ? params.lastPanelCleanDate
      : null;

  let effectiveResetDate: string | null = null;
  let resetSource: "rain" | "manual" | "unknown" = "unknown";

  if (lastRain && lastClean) {
    if (lastRain >= lastClean) {
      effectiveResetDate = lastRain;
      resetSource = "rain";
    } else {
      effectiveResetDate = lastClean;
      resetSource = "manual";
    }
  } else if (lastRain) {
    effectiveResetDate = lastRain;
    resetSource = "rain";
  } else if (lastClean) {
    effectiveResetDate = lastClean;
    resetSource = "manual";
  }

  const todayRainMm = Number((params.todaySummary?.precipitationMm ?? 0).toFixed(1));
  const rainAutoResetToday = lastRain === todayIst || todayRainMm > 3.0;
  const dryDays = rainAutoResetToday
    ? 0
    : effectiveResetDate
    ? diffDaysIst(effectiveResetDate, todayIst)
    : 30;

  // Compare clear-sky actual solar yield vs weather-adjusted uncalibrated curve
  const summaryMap = new Map(params.dailySummaries.map((d) => [d.date, d]));
  let actualClearSum = 0;
  let expectedClearSum = 0;

  const recentClearForecasts = params.pastDaysSummary
    .filter((d) => d.date < todayIst && d.avgCloudCoverPct <= 35 && d.uncalibratedKwh >= 4.0)
    .slice(-10);

  for (const fc of recentClearForecasts) {
    const actual = summaryMap.get(fc.date);
    if (actual && actual.isCompleted && actual.generationKwh > 1.5) {
      actualClearSum += actual.generationKwh;
      expectedClearSum += fc.uncalibratedKwh;
    }
  }

  const clearSkyRatio =
    expectedClearSum > 4.0
      ? actualClearSum / expectedClearSum
      : params.efficiencyCalFactor || 0.95;

  const isTrendingBelow = clearSkyRatio < 0.94 || params.efficiencyCalFactor < 0.93;
  const estimatedDustLossPct = isTrendingBelow
    ? Math.min(25, Math.max(3, Math.round((1 - clearSkyRatio) * 100)))
    : 0;

  const cleaningRecommended = dryDays >= 15 && isTrendingBelow;
  const statusText = cleaningRecommended
    ? `Panel Cleaning Recommended • ${dryDays} dry days • Est. dust loss ~${estimatedDustLossPct}%`
    : `Panels Clean • Last rain/wash ${dryDays} ${
        dryDays === 1 ? "day" : "days"
      } ago`;

  return {
    dryDays,
    cleaningRecommended,
    estimatedDustLossPct,
    lastRainDate: lastRain,
    lastCleanDate: lastClean,
    effectiveResetDate: rainAutoResetToday ? todayIst : effectiveResetDate,
    resetSource: rainAutoResetToday ? "rain" : resetSource,
    todayRainMm,
    rainAutoResetToday,
    statusText,
  };
}
