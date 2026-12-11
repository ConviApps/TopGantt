import { describe, expect, it } from "vitest";
import {
  addDays,
  countWorkdays,
  dateToDayIndex,
  dayIndexToDate,
  generateZoomBuckets,
  getIsoWeekNumber,
  getWeekday,
  inclusiveDurationDays,
  isValidCalendarDate,
  isWeekendDay,
  parseCalendarDate,
} from "./dateMath.ts";

describe("dateMath — timezone-naive calendar parsing & day indices", () => {
  it("maps Unix epoch and calendar dates to exact integer UTC day indices", () => {
    expect(dateToDayIndex("1970-01-01")).toBe(0);
    expect(dayIndexToDate(0)).toBe("1970-01-01");
    expect(dateToDayIndex("1970-01-02")).toBe(1);
    expect(dateToDayIndex("1969-12-31")).toBe(-1);
    expect(dayIndexToDate(-1)).toBe("1969-12-31");

    const idx = dateToDayIndex("2026-05-15");
    expect(dayIndexToDate(idx)).toBe("2026-05-15");
  });

  it("handles US spring-forward and fall-back DST transitions without off-by-one shifts", () => {
    // US 2026 spring-forward is Sunday 2026-03-08; fall-back is Sunday 2026-11-01
    expect(dateToDayIndex("2026-03-09") - dateToDayIndex("2026-03-07")).toBe(2);
    expect(inclusiveDurationDays("2026-03-07", "2026-03-09")).toBe(3);
    expect(addDays("2026-03-08", 1)).toBe("2026-03-09");

    expect(dateToDayIndex("2026-11-02") - dateToDayIndex("2026-10-31")).toBe(2);
    expect(inclusiveDurationDays("2026-10-31", "2026-11-02")).toBe(3);
    expect(addDays("2026-11-01", 1)).toBe("2026-11-02");
  });

  it("handles leap years and rejects impossible calendar dates", () => {
    expect(isValidCalendarDate("2024-02-29")).toBe(true);
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDays("2024-02-29", 1)).toBe("2024-03-01");

    expect(isValidCalendarDate("2025-02-29")).toBe(false);
    expect(isValidCalendarDate("2026-02-30")).toBe(false);
    expect(isValidCalendarDate("2026-04-31")).toBe(false);
    expect(isValidCalendarDate("2026-13-01")).toBe(false);
    expect(isValidCalendarDate("2026-00-10")).toBe(false);
    expect(isValidCalendarDate("2026-5-1")).toBe(false);
    expect(isValidCalendarDate("2026-05-15T00:00:00Z")).toBe(false);
    expect(parseCalendarDate("not-a-date")).toBeNull();
    expect(() => dateToDayIndex("2026-02-30")).toThrow(/Invalid calendar date/);
  });

  it("calculates 1-day inclusive durations and workday counts accurately", () => {
    // 2026-05-15 is a Friday
    expect(getWeekday(dateToDayIndex("2026-05-15"))).toBe(5);
    expect(inclusiveDurationDays("2026-05-15", "2026-05-15")).toBe(1);
    expect(countWorkdays("2026-05-15", "2026-05-15")).toBe(1);

    // 2026-05-16 (Sat) and 2026-05-17 (Sun)
    expect(isWeekendDay(dateToDayIndex("2026-05-16"))).toBe(true);
    expect(isWeekendDay(dateToDayIndex("2026-05-17"))).toBe(true);
    expect(countWorkdays("2026-05-16", "2026-05-16")).toBe(0);
    expect(countWorkdays("2026-05-16", "2026-05-17")).toBe(0);

    // Two full Mon-Fri weeks: 2026-03-16 (Mon) .. 2026-03-27 (Fri) = 12 calendar days, 10 workdays
    expect(inclusiveDurationDays("2026-03-16", "2026-03-27")).toBe(12);
    expect(countWorkdays("2026-03-16", "2026-03-27")).toBe(10);

    // Custom Sun-Thu workweek
    expect(countWorkdays("2026-05-15", "2026-05-17", [0, 1, 2, 3, 4])).toBe(1);

    expect(() => inclusiveDurationDays("2026-05-16", "2026-05-15")).toThrow(
      /cannot be earlier/,
    );
  });

  it("generates contiguous zoom buckets for day, week, month, and quarter levels", () => {
    const start = dateToDayIndex("2026-03-16");
    const end = dateToDayIndex("2026-05-18");
    const totalDays = end - start + 1;

    for (const zoom of ["day", "week", "month", "quarter"] as const) {
      const { topTierCells, bottomTierCells } = generateZoomBuckets(
        start,
        end,
        zoom,
      );

      const topSum = topTierCells.reduce((acc, c) => acc + c.dayCount, 0);
      const bottomSum = bottomTierCells.reduce((acc, c) => acc + c.dayCount, 0);

      expect(topSum).toBe(totalDays);
      expect(bottomSum).toBe(totalDays);

      // Verify strict contiguity with zero gaps or overlaps
      for (let i = 1; i < bottomTierCells.length; i++) {
        expect(bottomTierCells[i].startDayIndex).toBe(
          bottomTierCells[i - 1].endDayIndex + 1,
        );
      }
    }

    // Check specific labels from ARCHITECTURE.md
    const dayView = generateZoomBuckets(
      dateToDayIndex("2026-04-15"),
      dateToDayIndex("2026-04-15"),
      "day",
    );
    expect(dayView.topTierCells[0].label).toBe("April 2026");
    expect(dayView.bottomTierCells[0].label).toBe("15");
    expect(dayView.bottomTierCells[0].subLabel).toBe("W");

    const weekStart = dateToDayIndex("2026-04-13");
    expect(getIsoWeekNumber(weekStart)).toEqual({ isoYear: 2026, week: 16 });
    const weekView = generateZoomBuckets(
      weekStart,
      dateToDayIndex("2026-04-19"),
      "week",
    );
    expect(weekView.bottomTierCells[0].label).toBe("Apr 13");
    expect(weekView.bottomTierCells[0].subLabel).toBe("W16");

    const quarterView = generateZoomBuckets(
      dateToDayIndex("2026-01-01"),
      dateToDayIndex("2026-06-30"),
      "quarter",
    );
    expect(quarterView.topTierCells.map((c) => c.label)).toEqual(["2026"]);
    expect(quarterView.bottomTierCells.map((c) => c.label)).toEqual([
      "Q1",
      "Q2",
    ]);

    // Partial leading week starting Wednesday Apr 15 labels "Apr 15", not Monday "Apr 13" (L9)
    const partialWeekView = generateZoomBuckets(
      dateToDayIndex("2026-04-15"),
      dateToDayIndex("2026-04-26"),
      "week",
    );
    expect(partialWeekView.bottomTierCells[0].label).toBe("Apr 15");
    expect(partialWeekView.bottomTierCells[1].label).toBe("Apr 20");
  });
});
