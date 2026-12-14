import type { RoofFacingDirection } from "@/lib/sun-astronomy";

export interface PanelLayoutPreferences {
  columnsCount: number;
  rowsPerColumn: number[];
  facing: RoofFacingDirection;
  tiltDeg: number;
}

export const FACING_OPTIONS: RoofFacingDirection[] = [
  "South",
  "South-East",
  "South-West",
  "East",
  "West",
  "North",
];

export const PANEL_LAYOUT_STORAGE_KEY_PREFIX = "suniq_3d_panel_layout_v3";

export const DEFAULT_ROWS_PER_COLUMN = [5, 4];

export const DEFAULT_PANEL_LAYOUT_PREFS: PanelLayoutPreferences = {
  columnsCount: 2,
  rowsPerColumn: [5, 4],
  facing: "South-East",
  tiltDeg: 12,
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

function defaultRowsForColumnIndex(index: number): number {
  if (index === 0) return 5;
  if (index === 1) return 4;
  return 4;
}

export function sanitizePanelLayoutPrefs(
  input: unknown,
  fallback: PanelLayoutPreferences = DEFAULT_PANEL_LAYOUT_PREFS
): PanelLayoutPreferences {
  let rawObj: Record<string, unknown> | null = null;

  if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          rawObj = parsed as Record<string, unknown>;
        }
      } catch {
        rawObj = null;
      }
    }
  } else if (input && typeof input === "object" && !Array.isArray(input)) {
    rawObj = input as Record<string, unknown>;
  }

  if (!rawObj) {
    return {
      columnsCount: fallback.columnsCount,
      rowsPerColumn: [...fallback.rowsPerColumn],
      facing: fallback.facing,
      tiltDeg: fallback.tiltDeg,
    };
  }

  const rawRows = Array.isArray(rawObj.rowsPerColumn) ? rawObj.rowsPerColumn : null;
  const columnsCount = clampPanelInt(
    rawObj.columnsCount ?? rawRows?.length,
    1,
    10,
    fallback.columnsCount
  );

  const rowsPerColumn: number[] = [];
  for (let i = 0; i < columnsCount; i++) {
    const candidate = rawRows?.[i];
    const colFallback =
      fallback.rowsPerColumn[i] ?? defaultRowsForColumnIndex(i);
    rowsPerColumn.push(clampPanelInt(candidate, 1, 10, colFallback));
  }

  const rawFacing = rawObj.facing;
  const facing: RoofFacingDirection =
    typeof rawFacing === "string" &&
    FACING_OPTIONS.includes(rawFacing as RoofFacingDirection)
      ? (rawFacing as RoofFacingDirection)
      : fallback.facing;

  const tiltDeg = clampPanelInt(rawObj.tiltDeg, 0, 45, fallback.tiltDeg);

  return {
    columnsCount,
    rowsPerColumn,
    facing,
    tiltDeg,
  };
}

export function updateColumnsCount(
  prefs: PanelLayoutPreferences,
  nextCountRaw: number
): PanelLayoutPreferences {
  const columnsCount = clampPanelInt(nextCountRaw, 1, 10, prefs.columnsCount);
  const rowsPerColumn: number[] = [];
  for (let i = 0; i < columnsCount; i++) {
    rowsPerColumn.push(
      clampPanelInt(
        prefs.rowsPerColumn[i],
        1,
        10,
        defaultRowsForColumnIndex(i)
      )
    );
  }
  return {
    ...prefs,
    columnsCount,
    rowsPerColumn,
  };
}

export function updateColumnRows(
  prefs: PanelLayoutPreferences,
  columnIndex: number,
  nextRowsRaw: number
): PanelLayoutPreferences {
  if (columnIndex < 0 || columnIndex >= prefs.columnsCount) {
    return prefs;
  }
  const rowsPerColumn = [...prefs.rowsPerColumn];
  rowsPerColumn[columnIndex] = clampPanelInt(
    nextRowsRaw,
    1,
    10,
    defaultRowsForColumnIndex(columnIndex)
  );
  return {
    ...prefs,
    rowsPerColumn,
  };
}

export function getPanelLayoutStorageKey(userId?: string | null): string {
  return userId
    ? `${PANEL_LAYOUT_STORAGE_KEY_PREFIX}_${userId}`
    : PANEL_LAYOUT_STORAGE_KEY_PREFIX;
}

export function loadStoredPanelLayoutPrefs(
  userId?: string | null
): PanelLayoutPreferences {
  if (typeof window === "undefined") {
    return sanitizePanelLayoutPrefs(null);
  }
  try {
    const raw = window.localStorage.getItem(getPanelLayoutStorageKey(userId));
    if (!raw) return sanitizePanelLayoutPrefs(null);
    return sanitizePanelLayoutPrefs(raw);
  } catch {
    return sanitizePanelLayoutPrefs(null);
  }
}

export function saveStoredPanelLayoutPrefs(
  prefs: PanelLayoutPreferences,
  userId?: string | null
): void {
  if (typeof window === "undefined") return;
  try {
    const sanitized = sanitizePanelLayoutPrefs(prefs);
    window.localStorage.setItem(
      getPanelLayoutStorageKey(userId),
      JSON.stringify(sanitized)
    );
  } catch {
    // ignore storage quota errors
  }
}

export function serializePanelLayoutPrefs(input: unknown): string {
  return JSON.stringify(sanitizePanelLayoutPrefs(input));
}

export function summarizePanelLayout(prefs: PanelLayoutPreferences): {
  columnsCount: number;
  rowsPerColumn: number[];
  maxRows: number;
  totalPanels: number;
  breakdownLabel: string;
  compactLabel: string;
  singleRoofBadge: string;
} {
  const sanitized = sanitizePanelLayoutPrefs(prefs);
  const totalPanels = sanitized.rowsPerColumn.reduce((sum, r) => sum + r, 0);
  const maxRows = Math.max(...sanitized.rowsPerColumn, 1);
  const breakdownLabel = sanitized.rowsPerColumn.join(" + ");
  const compactLabel = `${totalPanels}P (${sanitized.rowsPerColumn.join("+")})`;
  const singleRoofBadge = `Total: ${totalPanels} Panel${
    totalPanels === 1 ? "" : "s"
  } (${breakdownLabel}) on Single Roof`;

  return {
    columnsCount: sanitized.columnsCount,
    rowsPerColumn: sanitized.rowsPerColumn,
    maxRows,
    totalPanels,
    breakdownLabel,
    compactLabel,
    singleRoofBadge,
  };
}
