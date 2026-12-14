const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export interface IstParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
  dateStr: string; // YYYY-MM-DD
  time12h: string; // hh:mm AM/PM
  dayOfWeek: number; // 0 = Sun
}

export function getIstParts(date: Date = new Date()): IstParts {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1;
  const day = ist.getUTCDate();
  const hour = ist.getUTCHours();
  const minute = ist.getUTCMinutes();
  const second = ist.getUTCSeconds();
  const dayOfWeek = ist.getUTCDay();

  const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const time12h = formatHourMinute12h(hour, minute);

  return { year, month, day, hour, minute, second, dateStr, time12h, dayOfWeek };
}

export function formatHourMinute12h(hour24: number, minute: number): string {
  const period = hour24 >= 12 ? "PM" : "AM";
  const h12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${String(h12).padStart(2, "0")}:${String(minute).padStart(2, "0")} ${period}`;
}

export function formatIstTime12h(input: Date | string | number): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return "--:--";
  return getIstParts(d).time12h;
}

export function formatIstDateTime12h(input: Date | string | number): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return "--";
  const p = getIstParts(d);
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${monthNames[p.month - 1]} ${p.day}, ${p.time12h}`;
}

export function formatIstDateShort(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${monthNames[m - 1]} ${d}`;
}

export function formatIstDateFull(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${monthNames[m - 1]} ${d}, ${y}`;
}

export function makeIstDate(dateStr: string, hour = 0, minute = 0, second = 0): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  const utcMs = Date.UTC(y, m - 1, d, hour, minute, second, 0) - IST_OFFSET_MS;
  return new Date(utcMs);
}

export function getIstDayBounds(dateStr: string): { startUtc: Date; endUtc: Date } {
  const startUtc = makeIstDate(dateStr, 0, 0, 0);
  const endUtc = new Date(startUtc.getTime() + 24 * 60 * 60 * 1000 - 1);
  return { startUtc, endUtc };
}

export function shiftIstDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 0, 0, 0));
  const ny = dt.getUTCFullYear();
  const nm = dt.getUTCMonth() + 1;
  const nd = dt.getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(nd).padStart(2, "0")}`;
}

export function diffDaysIst(startDateStr: string, endDateStr: string): number {
  const [sy, sm, sd] = startDateStr.split("-").map(Number);
  const [ey, em, ed] = endDateStr.split("-").map(Number);
  const s = Date.UTC(sy, sm - 1, sd);
  const e = Date.UTC(ey, em - 1, ed);
  return Math.round((e - s) / 86_400_000);
}

export function isDaytimeWindowIst(date: Date): boolean {
  const { hour, minute } = getIstParts(date);
  const minutesOfDay = hour * 60 + minute;
  // 09:00 AM (540) to 04:00 PM (960)
  return minutesOfDay >= 540 && minutesOfDay <= 960;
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
  referenceDate: Date = new Date()
): BillingCycleWindow {
  const ist = getIstParts(referenceDate);
  const safeResetDay = Math.min(Math.max(1, Math.round(resetDay)), 28);

  let startYear = ist.year;
  let startMonth = ist.month;

  if (ist.day < safeResetDay) {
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
  const cycleEnd = shiftIstDate(nextCycleStart, -1);

  const previousCycleStart = formatYmd(
    prevYear,
    prevMonth,
    clampDayOfMonth(prevYear, prevMonth, safeResetDay)
  );
  const previousCycleEnd = shiftIstDate(cycleStart, -1);

  const totalDays = diffDaysIst(cycleStart, cycleEnd) + 1;
  const daysElapsed = Math.min(
    totalDays,
    Math.max(1, diffDaysIst(cycleStart, ist.dateStr) + 1)
  );
  const daysRemaining = Math.max(0, diffDaysIst(ist.dateStr, cycleEnd));

  return {
    cycleStart,
    cycleEnd,
    previousCycleStart,
    previousCycleEnd,
    todayIst: ist.dateStr,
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
  referenceDate: Date = new Date()
): OffsetBillingCycleWindow {
  const ist = getIstParts(referenceDate);
  const safeResetDay = Math.min(Math.max(1, Math.round(resetDay)), 28);
  const safeOffset = Math.min(0, Math.round(cycleOffset));

  let startYear = ist.year;
  let startMonth = ist.month;
  if (ist.day < safeResetDay) {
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
  const cycleEnd = shiftIstDate(nextCycleStart, -1);

  const previousCycleStart = formatYmd(
    prevYear,
    prevMonth,
    clampDayOfMonth(prevYear, prevMonth, safeResetDay)
  );
  const previousCycleEnd = shiftIstDate(cycleStart, -1);

  const totalDays = diffDaysIst(cycleStart, cycleEnd) + 1;
  const isCurrentCycle = safeOffset === 0;
  const effectiveEndDate = isCurrentCycle
    ? ist.dateStr < cycleEnd
      ? ist.dateStr
      : cycleEnd
    : cycleEnd;

  const daysElapsed = isCurrentCycle
    ? Math.min(totalDays, Math.max(1, diffDaysIst(cycleStart, ist.dateStr) + 1))
    : totalDays;
  const daysRemaining = isCurrentCycle
    ? Math.max(0, diffDaysIst(ist.dateStr, cycleEnd))
    : 0;

  return {
    cycleStart,
    cycleEnd,
    previousCycleStart,
    previousCycleEnd,
    todayIst: ist.dateStr,
    daysElapsed,
    totalDays,
    daysRemaining,
    resetDay: safeResetDay,
    cycleOffset: safeOffset,
    isCurrentCycle,
    effectiveEndDate,
  };
}
