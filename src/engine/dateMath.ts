import type { ZoomLevel } from "./types.ts";

/** Number of milliseconds in a standard 24-hour UTC day. */
export const MS_PER_DAY = 86_400_000;

/** Default workweek: Monday (1) through Friday (5). */
export const DEFAULT_WORKDAYS: readonly number[] = [1, 2, 3, 4, 5];

/** Default horizontal pixels per calendar day for each zoom level. */
export const DEFAULT_PX_PER_DAY: Record<ZoomLevel, number> = {
  day: 36,
  week: 18,
  month: 6,
  quarter: 2.5,
};

const CALENDAR_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const FULL_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const WEEKDAY_INITIALS = ["S", "M", "T", "W", "T", "F", "S"] as const;

export interface ParsedCalendarDate {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

export interface HeaderBucket {
  key: string;
  startDayIndex: number;
  endDayIndex: number; // inclusive
  dayCount: number;
  label: string;
  subLabel?: string;
  isWeekend?: boolean;
}

export interface ZoomBuckets {
  topTierCells: HeaderBucket[];
  bottomTierCells: HeaderBucket[];
}

/**
 * Strictly parses a `YYYY-MM-DD` calendar string without local timezone conversion.
 * Rejects malformed strings and impossible calendar dates (e.g. `2026-02-30`).
 */
export function parseCalendarDate(dateStr: string): ParsedCalendarDate | null {
  if (typeof dateStr !== "string") {
    return null;
  }

  const match = CALENDAR_DATE_RE.exec(dateStr);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  // Use setUTCFullYear so years 0000..0099 are not shifted to 1900..1999.
  const utc = new Date(0);
  utc.setUTCFullYear(year, month - 1, day);
  utc.setUTCHours(0, 0, 0, 0);

  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

/**
 * Returns true if `dateStr` is a valid `YYYY-MM-DD` calendar date.
 */
export function isValidCalendarDate(dateStr: string): boolean {
  return parseCalendarDate(dateStr) !== null;
}

/**
 * Converts a `YYYY-MM-DD` calendar date into an integer UTC day index
 * (`1970-01-01` -> `0`). Immune to local timezone offsets and DST transitions.
 */
export function dateToDayIndex(dateStr: string): number {
  const parsed = parseCalendarDate(dateStr);
  if (!parsed) {
    throw new Error(
      `Invalid calendar date "${dateStr}". Expected a real YYYY-MM-DD date.`,
    );
  }

  const utc = new Date(0);
  utc.setUTCFullYear(parsed.year, parsed.month - 1, parsed.day);
  utc.setUTCHours(0, 0, 0, 0);

  return Math.floor(utc.getTime() / MS_PER_DAY);
}

/**
 * Converts an integer UTC day index back into a `YYYY-MM-DD` calendar string.
 */
export function dayIndexToDate(dayIndex: number): string {
  if (!Number.isInteger(dayIndex)) {
    throw new Error(`Expected integer dayIndex, received ${dayIndex}`);
  }

  const utc = new Date(dayIndex * MS_PER_DAY);
  const year = String(utc.getUTCFullYear()).padStart(4, "0");
  const month = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const day = String(utc.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Extracts UTC `{ year, month, day }` from an integer day index.
 */
export function dayIndexToParts(dayIndex: number): ParsedCalendarDate {
  if (!Number.isInteger(dayIndex)) {
    throw new Error(`Expected integer dayIndex, received ${dayIndex}`);
  }
  const utc = new Date(dayIndex * MS_PER_DAY);
  return {
    year: utc.getUTCFullYear(),
    month: utc.getUTCMonth() + 1,
    day: utc.getUTCDate(),
  };
}

/**
 * Converts UTC `(year, month, day)` components to an integer day index.
 */
function partsToDayIndex(year: number, month: number, day: number): number {
  const utc = new Date(0);
  utc.setUTCFullYear(year, month - 1, day);
  utc.setUTCHours(0, 0, 0, 0);
  return Math.floor(utc.getTime() / MS_PER_DAY);
}

/**
 * Adds `deltaDays` calendar days to a `YYYY-MM-DD` date string.
 */
export function addDays(dateStr: string, deltaDays: number): string {
  if (!Number.isInteger(deltaDays)) {
    throw new Error(`Expected integer deltaDays, received ${deltaDays}`);
  }
  return dayIndexToDate(dateToDayIndex(dateStr) + deltaDays);
}

/**
 * Returns the UTC day of week (`0 = Sunday .. 6 = Saturday`) for a day index.
 */
export function getWeekday(dayIndex: number): number {
  if (!Number.isInteger(dayIndex)) {
    throw new Error(`Expected integer dayIndex, received ${dayIndex}`);
  }
  return new Date(dayIndex * MS_PER_DAY).getUTCDay();
}

/**
 * Returns true if the day index falls on a configured workday.
 */
export function isWorkday(
  dayIndex: number,
  workdays: readonly number[] = DEFAULT_WORKDAYS,
): boolean {
  return workdays.includes(getWeekday(dayIndex));
}

/**
 * Returns true if the day index is a non-working (weekend) day.
 */
export function isWeekendDay(
  dayIndex: number,
  workdays: readonly number[] = DEFAULT_WORKDAYS,
): boolean {
  return !isWorkday(dayIndex, workdays);
}

/**
 * Calculates inclusive calendar duration in days (`dayIndex(end) - dayIndex(start) + 1`).
 * A task starting and ending on the same day has a duration of `1` day.
 */
export function inclusiveDurationDays(
  startDate: string,
  endDate: string,
): number {
  const startIdx = dateToDayIndex(startDate);
  const endIdx = dateToDayIndex(endDate);
  if (endIdx < startIdx) {
    throw new Error(
      `End date (${endDate}) cannot be earlier than startDate (${startDate}).`,
    );
  }
  return endIdx - startIdx + 1;
}

/**
 * Counts workdays in the inclusive `[startDate, endDate]` range.
 */
export function countWorkdays(
  startDate: string,
  endDate: string,
  workdays: readonly number[] = DEFAULT_WORKDAYS,
): number {
  const startIdx = dateToDayIndex(startDate);
  const endIdx = dateToDayIndex(endDate);
  if (endIdx < startIdx) {
    throw new Error(
      `End date (${endDate}) cannot be earlier than startDate (${startDate}).`,
    );
  }

  const workdaySet = new Set(workdays.filter((d) => d >= 0 && d <= 6));
  const totalDays = endIdx - startIdx + 1;
  const fullWeeks = Math.floor(totalDays / 7);
  const remainder = totalDays % 7;

  let count = fullWeeks * workdaySet.size;
  for (let offset = 0; offset < remainder; offset++) {
    if (workdaySet.has(getWeekday(startIdx + offset))) {
      count += 1;
    }
  }
  return count;
}

/**
 * Formats today's local wall-clock calendar date as `YYYY-MM-DD`.
 */
export function getTodayCalendarDate(now: Date = new Date()): string {
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Computes the ISO-8601 week year and week number (1..53) in UTC.
 */
export function getIsoWeekNumber(dayIndex: number): {
  isoYear: number;
  week: number;
} {
  const d = new Date(dayIndex * MS_PER_DAY);
  const isoDay = d.getUTCDay() || 7; // Mon=1 .. Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - isoDay);
  const isoYear = d.getUTCFullYear();
  const yearStart = new Date(0);
  yearStart.setUTCFullYear(isoYear, 0, 1);
  yearStart.setUTCHours(0, 0, 0, 0);
  const week = Math.ceil(
    ((d.getTime() - yearStart.getTime()) / MS_PER_DAY + 1) / 7,
  );
  return { isoYear, week };
}

/**
 * Returns the inclusive `[monthStartDayIndex, monthEndDayIndex]` for a UTC year/month.
 */
function getMonthBounds(year: number, month: number): [number, number] {
  const start = partsToDayIndex(year, month, 1);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const end = partsToDayIndex(nextYear, nextMonth, 1) - 1;
  return [start, end];
}

function buildMonthBuckets(
  startDayIndex: number,
  endDayIndex: number,
  useFullMonthLabel: boolean,
): HeaderBucket[] {
  const buckets: HeaderBucket[] = [];
  let cursor = startDayIndex;

  while (cursor <= endDayIndex) {
    const { year, month } = dayIndexToParts(cursor);
    const [, monthEnd] = getMonthBounds(year, month);
    const bucketEnd = Math.min(monthEnd, endDayIndex);
    const label = useFullMonthLabel
      ? `${FULL_MONTHS[month - 1]} ${year}`
      : SHORT_MONTHS[month - 1];

    buckets.push({
      key: `m-${year}-${String(month).padStart(2, "0")}`,
      startDayIndex: cursor,
      endDayIndex: bucketEnd,
      dayCount: bucketEnd - cursor + 1,
      label,
    });

    cursor = bucketEnd + 1;
  }

  return buckets;
}

function buildYearBuckets(
  startDayIndex: number,
  endDayIndex: number,
): HeaderBucket[] {
  const buckets: HeaderBucket[] = [];
  let cursor = startDayIndex;

  while (cursor <= endDayIndex) {
    const { year } = dayIndexToParts(cursor);
    const yearEnd = partsToDayIndex(year, 12, 31);
    const bucketEnd = Math.min(yearEnd, endDayIndex);

    buckets.push({
      key: `y-${year}`,
      startDayIndex: cursor,
      endDayIndex: bucketEnd,
      dayCount: bucketEnd - cursor + 1,
      label: String(year),
    });

    cursor = bucketEnd + 1;
  }

  return buckets;
}

function buildDayBuckets(
  startDayIndex: number,
  endDayIndex: number,
  workdays: readonly number[],
): HeaderBucket[] {
  const buckets: HeaderBucket[] = [];
  const workdaySet = new Set(workdays);

  for (let d = startDayIndex; d <= endDayIndex; d++) {
    const { year, month, day } = dayIndexToParts(d);
    const weekday = getWeekday(d);
    buckets.push({
      key: `d-${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      startDayIndex: d,
      endDayIndex: d,
      dayCount: 1,
      label: String(day),
      subLabel: WEEKDAY_INITIALS[weekday],
      isWeekend: !workdaySet.has(weekday),
    });
  }

  return buckets;
}

function buildWeekBuckets(
  startDayIndex: number,
  endDayIndex: number,
): HeaderBucket[] {
  const buckets: HeaderBucket[] = [];
  let cursor = startDayIndex;

  while (cursor <= endDayIndex) {
    const weekday = getWeekday(cursor);
    const daysUntilSunday = weekday === 0 ? 0 : 7 - weekday;
    const bucketEnd = Math.min(cursor + daysUntilSunday, endDayIndex);

    const mondayIdx = cursor - (weekday === 0 ? 6 : weekday - 1);
    const { month, day } = dayIndexToParts(mondayIdx);
    const { isoYear, week } = getIsoWeekNumber(cursor);

    buckets.push({
      key: `w-${isoYear}-W${String(week).padStart(2, "0")}-${cursor}`,
      startDayIndex: cursor,
      endDayIndex: bucketEnd,
      dayCount: bucketEnd - cursor + 1,
      label: `${SHORT_MONTHS[month - 1]} ${day}`,
      subLabel: `W${week}`,
    });

    cursor = bucketEnd + 1;
  }

  return buckets;
}

function buildQuarterBuckets(
  startDayIndex: number,
  endDayIndex: number,
): HeaderBucket[] {
  const buckets: HeaderBucket[] = [];
  let cursor = startDayIndex;

  while (cursor <= endDayIndex) {
    const { year, month } = dayIndexToParts(cursor);
    const quarter = Math.floor((month - 1) / 3) + 1;
    const endMonth = quarter * 3;
    const [, quarterEnd] = getMonthBounds(year, endMonth);
    const bucketEnd = Math.min(quarterEnd, endDayIndex);

    buckets.push({
      key: `q-${year}-Q${quarter}`,
      startDayIndex: cursor,
      endDayIndex: bucketEnd,
      dayCount: bucketEnd - cursor + 1,
      label: `Q${quarter}`,
    });

    cursor = bucketEnd + 1;
  }

  return buckets;
}

/**
 * Generates contiguous two-tier calendar header buckets covering
 * `[startDayIndex, endDayIndex]` inclusive for the given zoom level.
 */
export function generateZoomBuckets(
  startDayIndex: number,
  endDayIndex: number,
  zoom: ZoomLevel,
  workdays: readonly number[] = DEFAULT_WORKDAYS,
): ZoomBuckets {
  if (!Number.isInteger(startDayIndex) || !Number.isInteger(endDayIndex)) {
    throw new Error("startDayIndex and endDayIndex must be integers.");
  }
  if (endDayIndex < startDayIndex) {
    throw new Error(
      `endDayIndex (${endDayIndex}) cannot be less than startDayIndex (${startDayIndex}).`,
    );
  }

  switch (zoom) {
    case "day":
      return {
        topTierCells: buildMonthBuckets(startDayIndex, endDayIndex, true),
        bottomTierCells: buildDayBuckets(startDayIndex, endDayIndex, workdays),
      };
    case "week":
      return {
        topTierCells: buildMonthBuckets(startDayIndex, endDayIndex, true),
        bottomTierCells: buildWeekBuckets(startDayIndex, endDayIndex),
      };
    case "month":
      return {
        topTierCells: buildYearBuckets(startDayIndex, endDayIndex),
        bottomTierCells: buildMonthBuckets(startDayIndex, endDayIndex, false),
      };
    case "quarter":
      return {
        topTierCells: buildYearBuckets(startDayIndex, endDayIndex),
        bottomTierCells: buildQuarterBuckets(startDayIndex, endDayIndex),
      };
  }
}
