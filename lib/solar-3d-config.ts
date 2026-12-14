import type {
  RoofFacingDirection,
  SolarArraySideConfig,
} from "@/lib/sun-astronomy";

export interface PanelLayoutPreferences {
  array1: SolarArraySideConfig;
  array2: SolarArraySideConfig;
}

export const FACING_OPTIONS: RoofFacingDirection[] = [
  "South",
  "South-East",
  "South-West",
  "East",
  "West",
  "North",
];

export const PANEL_LAYOUT_STORAGE_KEY = "suniq_3d_panel_layout_v2";

export const DEFAULT_PANEL_LAYOUT_PREFS: PanelLayoutPreferences = {
  array1: { rows: 1, cols: 5, facing: "South-East", tiltDeg: 12 },
  array2: { rows: 1, cols: 4, facing: "South-East", tiltDeg: 14 },
};

export function clampPanelInt(
  val: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function sanitizeArraySideConfig(
  raw: Partial<SolarArraySideConfig> | undefined,
  fallback: SolarArraySideConfig,
  minRowsCols: number
): SolarArraySideConfig {
  const facing =
    raw?.facing && FACING_OPTIONS.includes(raw.facing)
      ? raw.facing
      : fallback.facing;
  return {
    rows: clampPanelInt(raw?.rows, minRowsCols, 10, fallback.rows),
    cols: clampPanelInt(raw?.cols, minRowsCols, 10, fallback.cols),
    facing,
    tiltDeg: clampPanelInt(raw?.tiltDeg, 0, 45, fallback.tiltDeg),
  };
}

export function loadStoredPanelLayoutPrefs(): PanelLayoutPreferences {
  if (typeof window === "undefined") return DEFAULT_PANEL_LAYOUT_PREFS;
  try {
    const raw = window.localStorage.getItem(PANEL_LAYOUT_STORAGE_KEY);
    if (!raw) return DEFAULT_PANEL_LAYOUT_PREFS;
    const parsed = JSON.parse(raw) as Partial<PanelLayoutPreferences>;
    return {
      array1: sanitizeArraySideConfig(
        parsed.array1,
        DEFAULT_PANEL_LAYOUT_PREFS.array1,
        1
      ),
      array2: sanitizeArraySideConfig(
        parsed.array2,
        DEFAULT_PANEL_LAYOUT_PREFS.array2,
        0
      ),
    };
  } catch {
    return DEFAULT_PANEL_LAYOUT_PREFS;
  }
}

export function saveStoredPanelLayoutPrefs(prefs: PanelLayoutPreferences): void {
  try {
    window.localStorage.setItem(PANEL_LAYOUT_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export function summarizePanelLayout(prefs: PanelLayoutPreferences): {
  sideACount: number;
  sideBActive: boolean;
  sideBCount: number;
  totalPanels: number;
  compactLabel: string;
} {
  const sideACount = prefs.array1.rows * prefs.array1.cols;
  const sideBActive = prefs.array2.rows > 0 && prefs.array2.cols > 0;
  const sideBCount = sideBActive ? prefs.array2.rows * prefs.array2.cols : 0;
  const totalPanels = sideACount + sideBCount;
  const compactLabel = sideBActive
    ? `${prefs.array1.cols}×${prefs.array1.rows} + ${prefs.array2.cols}×${prefs.array2.rows}`
    : `${prefs.array1.cols}×${prefs.array1.rows}`;
  return { sideACount, sideBActive, sideBCount, totalPanels, compactLabel };
}
