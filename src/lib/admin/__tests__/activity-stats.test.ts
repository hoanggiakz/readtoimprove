import { describe, it, expect } from "vitest";
import {
  EMPTY_TOTALS,
  fillDays,
  formatAgo,
  formatDuration,
  niceMax,
  parsePeriod,
  parseSort,
  periodRange,
  sortRows,
  type AccountActivityRow,
} from "@/lib/admin/activity-stats";

describe("parsePeriod / parseSort", () => {
  it("accepts only the offered periods and sort keys", () => {
    expect(parsePeriod("7")).toBe(7);
    expect(parsePeriod(["90", "7"])).toBe(90);
    expect(parsePeriod("365")).toBe(30);
    expect(parsePeriod(undefined)).toBe(30);
    expect(parseSort("lastActive")).toBe("lastActive");
    expect(parseSort("passwordHash")).toBe("reading");
  });
});

describe("periodRange", () => {
  it("lists the days in Vietnam time, ending today", () => {
    // 18:00 UTC on 31 Dec is already 1 Jan in Vietnam.
    const range = periodRange(7, new Date("2026-12-31T18:00:00Z"));
    expect(range.days).toEqual([
      "2026-12-26",
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
    ]);
    expect(range.sinceDay.toISOString()).toBe("2026-12-26T00:00:00.000Z");
    expect(range.sinceInstant.toISOString()).toBe("2026-12-25T17:00:00.000Z");
  });

  it("has exactly `period` days", () => {
    expect(periodRange(90, new Date("2026-03-01T00:00:00Z")).days).toHaveLength(90);
  });
});

describe("fillDays", () => {
  it("puts 0 on days without data", () => {
    expect(fillDays(["2026-12-30", "2026-12-31"], new Map([["2026-12-31", 5]]))).toEqual([
      { day: "2026-12-30", value: 0 },
      { day: "2026-12-31", value: 5 },
    ]);
  });
});

describe("sortRows", () => {
  const row = (id: string, readingSeconds: number, lastActive: string | null, name = id): AccountActivityRow => ({
    id,
    name,
    email: `${id}@example.test`,
    role: "USER",
    isActive: true,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    lastActiveAt: lastActive ? new Date(lastActive) : null,
    lastLoginAt: null,
    lastLoginMethod: null,
    totals: { ...EMPTY_TOTALS, readingSeconds },
    articlesOpened: 0,
    articlesCompleted: 0,
    savedInPeriod: 0,
    savedTotal: 0,
  });

  it("puts the most first and breaks ties by the latest activity", () => {
    const rows = [
      row("a", 60, "2026-12-01T00:00:00Z"),
      row("b", 600, null),
      row("c", 60, "2026-12-30T00:00:00Z"),
      row("d", 0, null),
    ];
    expect(sortRows(rows, "reading").map((r) => r.id)).toEqual(["b", "c", "a", "d"]);
    expect(sortRows(rows, "lastActive").map((r) => r.id)).toEqual(["c", "a", "b", "d"]);
  });

  it("sorts names alphabetically, Vietnamese letters included", () => {
    const rows = [row("1", 0, null, "Đức"), row("2", 0, null, "An"), row("3", 0, null, "Dũng")];
    expect(sortRows(rows, "name").map((r) => r.name)).toEqual(["An", "Dũng", "Đức"]);
  });

  it("leaves the input untouched", () => {
    const rows = [row("a", 1, null), row("b", 2, null)];
    sortRows(rows, "reading");
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
  });
});

describe("formatting", () => {
  it("reads durations in Vietnamese", () => {
    expect(formatDuration(0)).toBe("0");
    expect(formatDuration(59)).toBe("< 1 phút");
    expect(formatDuration(45 * 60 + 30)).toBe("45 phút");
    expect(formatDuration(2 * 3600)).toBe("2 giờ");
    expect(formatDuration(2 * 3600 + 5 * 60)).toBe("2 giờ 5 phút");
  });

  it("says how long ago, then the date after a month", () => {
    const now = new Date("2026-12-31T10:00:00Z");
    expect(formatAgo(null, now)).toBe("Chưa có");
    expect(formatAgo(new Date("2026-12-31T09:59:30Z"), now)).toBe("vừa xong");
    expect(formatAgo(new Date("2026-12-31T09:15:00Z"), now)).toBe("45 phút trước");
    expect(formatAgo(new Date("2026-12-31T07:00:00Z"), now)).toBe("3 giờ trước");
    expect(formatAgo(new Date("2026-12-29T10:00:00Z"), now)).toBe("2 ngày trước");
    expect(formatAgo(new Date("2026-10-01T10:00:00Z"), now)).toBe("01/10/2026");
  });

  it("rounds the axis up to an even, round number", () => {
    expect(niceMax(0)).toBe(2);
    expect(niceMax(1)).toBe(2);
    expect(niceMax(3)).toBe(4);
    expect(niceMax(5)).toBe(6);
    expect(niceMax(7)).toBe(10);
    expect(niceMax(10)).toBe(10);
    expect(niceMax(11)).toBe(20);
    expect(niceMax(420)).toBe(500);
  });
});
