import {
  diffDaysPlant,
  formatHourMinute12h,
  formatPlantDateFull,
  formatPlantDateShort,
  formatPlantDateTime12h,
  formatPlantTime12h,
  getPlantDateParts,
  getPlantDayBounds,
  isDaytimeWindowPlant,
  makePlantDate,
  resolvePlantTimezone,
  shiftPlantDate,
  type PlantDateParts,
} from "./timezone";

export { formatHourMinute12h, resolvePlantTimezone };

export type IstParts = PlantDateParts;

export function getIstParts(
  date: Date = new Date(),
  plantTimezone?: string | null
): IstParts {
  return getPlantDateParts(date, plantTimezone);
}

export function formatIstTime12h(
  input: Date | string | number,
  plantTimezone?: string | null
): string {
  return formatPlantTime12h(input, plantTimezone);
}

export function formatIstDateTime12h(
  input: Date | string | number,
  plantTimezone?: string | null
): string {
  return formatPlantDateTime12h(input, plantTimezone);
}

export function formatIstDateShort(dateStr: string): string {
  return formatPlantDateShort(dateStr);
}

export function formatIstDateFull(dateStr: string): string {
  return formatPlantDateFull(dateStr);
}

export function makeIstDate(
  dateStr: string,
  hour = 0,
  minute = 0,
  second = 0,
  plantTimezone?: string | null
): Date {
  return makePlantDate(dateStr, hour, minute, second, plantTimezone);
}

export function getIstDayBounds(
  dateStr: string,
  plantTimezone?: string | null
): { startUtc: Date; endUtc: Date } {
  return getPlantDayBounds(dateStr, plantTimezone);
}

export function shiftIstDate(dateStr: string, deltaDays: number): string {
  return shiftPlantDate(dateStr, deltaDays);
}

export function diffDaysIst(startDateStr: string, endDateStr: string): number {
  return diffDaysPlant(startDateStr, endDateStr);
}

export function isDaytimeWindowIst(
  date: Date,
  plantTimezone?: string | null
): boolean {
  return isDaytimeWindowPlant(date, plantTimezone);
}

export interface BillingCycleWindow {
  cycleStart: string; // YYYY-MM-DD
  cycleEnd: string; // YYYY-MM-DD
  previousCycleStart: string;
  previousCycleEnd: string;
  todayIst: string;
  daysElapsed: number;
  totalDays: number;
  daysRemaining: number;
  resetDay: number;
}

function clampDayOfMonth(year: number, month1to12: number, day: number): number {
  const maxDay = new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
  return Math.min(Math.max(1, day), maxDay);
}

function formatYmd(year: number, month1to12: number, day: number): string {
  return `${year}-${String(month1to12).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function getBillingCycleWindow(
  resetDay = 3,
  referenceDate: Date = new Date(),
  plantTimezone?: string | null
): BillingCycleWindow {
  const local = getPlantDateParts(referenceDate, plantTimezone);
  const safeResetDay = Math.min(Math.max(1, Math.round(resetDay)), 28);

  let startYear = local.year;
  let startMonth = local.month;

  if (local.day < safeResetDay) {
    startMonth -= 1;
    if (startMonth < 1) {
      startMonth = 12;
      startYear -= 1;
    }
  }

  let nextYear = startYear;
  let nextMonth = startMonth + 1;
  if (nextMonth > 12) {
    nextMonth = 1;
    nextYear += 1;
  }

  let prevYear = startYear;
  let prevMonth = startMonth - 1;
  if (prevMonth < 1) {
    prevMonth = 12;
    prevYear -= 1;
  }

  const cycleStart = formatYmd(
    startYear,
    startMonth,
    clampDayOfMonth(startYear, startMonth, safeResetDay)
  );
  const nextCycleStart = formatYmd(
    nextYear,
    nextMonth,
    clampDayOfMonth(nextYear, nextMonth, safeResetDay)
  );
  const cycleEnd = shiftPlantDate(nextCycleStart, -1);

  const previousCycleStart = formatYmd(
    prevYear,
    prevMonth,
    clampDayOfMonth(prevYear, prevMonth, safeResetDay)
  );
  const previousCycleEnd = shiftPlantDate(cycleStart, -1);

  const totalDays = diffDaysPlant(cycleStart, cycleEnd) + 1;
  const daysElapsed = Math.min(
    totalDays,
    Math.max(1, diffDaysPlant(cycleStart, local.dateStr) + 1)
  );
  const daysRemaining = Math.max(0, diffDaysPlant(local.dateStr, cycleEnd));

  return {
    cycleStart,
    cycleEnd,
    previousCycleStart,
    previousCycleEnd,
    todayIst: local.dateStr,
    daysElapsed,
    totalDays,
    daysRemaining,
    resetDay: safeResetDay,
  };
}

export interface OffsetBillingCycleWindow extends BillingCycleWindow {
  cycleOffset: number;
  isCurrentCycle: boolean;
  effectiveEndDate: string;
}

export function getBillingCycleWindowByOffset(
  resetDay = 3,
  cycleOffset = 0,
  referenceDate: Date = new Date(),
  plantTimezone?: string | null
): OffsetBillingCycleWindow {
  const local = getPlantDateParts(referenceDate, plantTimezone);
  const safeResetDay = Math.min(Math.max(1, Math.round(resetDay)), 28);
  const safeOffset = Math.min(0, Math.round(cycleOffset));

  let startYear = local.year;
  let startMonth = local.month;
  if (local.day < safeResetDay) {
    startMonth -= 1;
    if (startMonth < 1) {
      startMonth = 12;
      startYear -= 1;
    }
  }

  const totalMonths = startYear * 12 + (startMonth - 1) + safeOffset;
  const targetStartYear = Math.floor(totalMonths / 12);
  const targetStartMonth = (((totalMonths % 12) + 12) % 12) + 1;

  const nextTotal = totalMonths + 1;
  const nextYear = Math.floor(nextTotal / 12);
  const nextMonth = (((nextTotal % 12) + 12) % 12) + 1;

  const prevTotal = totalMonths - 1;
  const prevYear = Math.floor(prevTotal / 12);
  const prevMonth = (((prevTotal % 12) + 12) % 12) + 1;

  const cycleStart = formatYmd(
    targetStartYear,
    targetStartMonth,
    clampDayOfMonth(targetStartYear, targetStartMonth, safeResetDay)
  );
  const nextCycleStart = formatYmd(
    nextYear,
    nextMonth,
    clampDayOfMonth(nextYear, nextMonth, safeResetDay)
  );
  const cycleEnd = shiftPlantDate(nextCycleStart, -1);

  const previousCycleStart = formatYmd(
    prevYear,
    prevMonth,
    clampDayOfMonth(prevYear, prevMonth, safeResetDay)
  );
  const previousCycleEnd = shiftPlantDate(cycleStart, -1);

  const totalDays = diffDaysPlant(cycleStart, cycleEnd) + 1;
  const isCurrentCycle = safeOffset === 0;
  const effectiveEndDate = isCurrentCycle
    ? local.dateStr < cycleEnd
      ? local.dateStr
      : cycleEnd
    : cycleEnd;

  const daysElapsed = isCurrentCycle
    ? Math.min(totalDays, Math.max(1, diffDaysPlant(cycleStart, local.dateStr) + 1))
    : totalDays;
  const daysRemaining = isCurrentCycle
    ? Math.max(0, diffDaysPlant(local.dateStr, cycleEnd))
    : 0;

  return {
    cycleStart,
    cycleEnd,
    previousCycleStart,
    previousCycleEnd,
    todayIst: local.dateStr,
    daysElapsed,
    totalDays,
    daysRemaining,
    resetDay: safeResetDay,
    cycleOffset: safeOffset,
    isCurrentCycle,
    effectiveEndDate,
  };
}
