function toMin(timeKey: string): number {
  const [h, m] = timeKey.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Merges a live 1-minute point cleanly into a chronological HH:mm chart array
 * for `Home` (`CombinedChartPoint`), `Grid`, or `Weather` without leaving
 * artificial null skeleton gaps adjacent to the newly arrived minute.
 */
export function mergeLivePointChronological<
  T extends { timeKey: string; actualPowerW: number | null }
>(
  series: T[],
  liveMinuteKey: string,
  minMinuteOfDay: number,
  maxMinuteOfDay: number,
  buildPoint: (neighbors: { prev?: T; next?: T }) => T,
  updateExisting: (existing: T) => T
): T[] {
  if (!/^\d{2}:\d{2}$/.test(liveMinuteKey)) return series;
  const targetMin = toMin(liveMinuteKey);
  if (targetMin < minMinuteOfDay || targetMin > maxMinuteOfDay) return series;

  const existingIdx = series.findIndex((p) => p.timeKey === liveMinuteKey);
  let nextSeries: T[];

  if (existingIdx >= 0) {
    nextSeries = series.map((pt, idx) => (idx === existingIdx ? updateExisting(pt) : pt));
  } else {
    let prev: T | undefined;
    let next: T | undefined;
    for (const pt of series) {
      const pm = toMin(pt.timeKey);
      if (pm < targetMin) prev = pt;
      else if (pm > targetMin) {
        next = pt;
        break;
      }
    }
    const inserted = buildPoint({ prev, next });
    nextSeries = [...series, inserted].sort(
      (a, b) => toMin(a.timeKey) - toMin(b.timeKey)
    );
  }

  // Drop empty skeleton nulls tightly sandwiched (< 20 min) between actual points
  const actualIndices: number[] = [];
  for (let i = 0; i < nextSeries.length; i++) {
    if (nextSeries[i].actualPowerW !== null) actualIndices.push(i);
  }
  const lastActualIdx = actualIndices[actualIndices.length - 1] ?? -1;
  const firstActualIdx = actualIndices[0] ?? -1;

  return nextSeries.filter((pt, idx) => {
    if (pt.actualPowerW !== null || idx <= firstActualIdx || idx >= lastActualIdx) {
      return true;
    }
    const pm = toMin(pt.timeKey);
    let prevActualMin = pm;
    let nextActualMin = pm;
    for (let i = idx - 1; i >= 0; i--) {
      if (nextSeries[i].actualPowerW !== null) {
        prevActualMin = toMin(nextSeries[i].timeKey);
        break;
      }
    }
    for (let i = idx + 1; i < nextSeries.length; i++) {
      if (nextSeries[i].actualPowerW !== null) {
        nextActualMin = toMin(nextSeries[i].timeKey);
        break;
      }
    }
    return nextActualMin - prevActualMin >= 20;
  });
}
