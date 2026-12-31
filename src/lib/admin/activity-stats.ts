/**
 * Pure helpers for the account activity pages (/secure-console-x7/activity):
 * periods, day lists, sorting and number formatting. The database queries
 * live in src/lib/admin/activity.ts.
 */
import { vietnamDay } from "@/lib/pronunciation";

export const ACTIVITY_PERIODS = [7, 30, 90] as const;
export type ActivityPeriod = (typeof ACTIVITY_PERIODS)[number];
export const DEFAULT_PERIOD: ActivityPeriod = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export function parsePeriod(value: string | string[] | undefined): ActivityPeriod {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return (ACTIVITY_PERIODS as readonly number[]).includes(n) ? (n as ActivityPeriod) : DEFAULT_PERIOD;
}

export interface PeriodRange {
  /** yyyy-mm-dd in Vietnam, oldest first, ending today. */
  days: string[];
  /** The first day as a UTC-midnight Date, for filters on @db.Date columns. */
  sinceDay: Date;
  /** The first day's midnight in Vietnam, for filters on timestamps. */
  sinceInstant: Date;
}

export function periodRange(period: ActivityPeriod, now = new Date()): PeriodRange {
  const today = Date.parse(`${vietnamDay(now)}T00:00:00Z`);
  const days: string[] = [];
  for (let i = period - 1; i >= 0; i--) {
    days.push(new Date(today - i * DAY_MS).toISOString().slice(0, 10));
  }
  return {
    days,
    sinceDay: new Date(`${days[0]}T00:00:00Z`),
    sinceInstant: new Date(`${days[0]}T00:00:00+07:00`),
  };
}

/** The yyyy-mm-dd of a @db.Date value as Prisma returns it (UTC midnight). */
export function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export interface DailyPoint {
  day: string;
  value: number;
}

/** One point per day of the period, 0 where nothing was recorded. */
export function fillDays(days: string[], values: Map<string, number>): DailyPoint[] {
  return days.map((day) => ({ day, value: values.get(day) ?? 0 }));
}

export interface ActivityTotals {
  readingSeconds: number;
  wordLookups: number;
  wordPageViews: number;
  readAloudPlays: number;
  dictationChecks: number;
  dictationCorrect: number;
  shadowingRecordings: number;
  quizAnswers: number;
  quizCorrect: number;
  pronunciationChecks: number;
}

export const EMPTY_TOTALS: ActivityTotals = {
  readingSeconds: 0,
  wordLookups: 0,
  wordPageViews: 0,
  readAloudPlays: 0,
  dictationChecks: 0,
  dictationCorrect: 0,
  shadowingRecordings: 0,
  quizAnswers: 0,
  quizCorrect: 0,
  pronunciationChecks: 0,
};

/** Dictation sentences checked, shadowing recordings, pronunciation checks and comprehension questions answered. */
export function practiceCount(t: ActivityTotals): number {
  return t.dictationChecks + t.shadowingRecordings + t.pronunciationChecks + t.quizAnswers;
}

export interface AccountActivityRow {
  id: string;
  name: string;
  email: string;
  role: string;
  isActive: boolean;
  createdAt: Date;
  lastActiveAt: Date | null;
  lastLoginAt: Date | null;
  lastLoginMethod: string | null;
  totals: ActivityTotals;
  /** Articles opened in the period (reading history), and how many of them were finished. */
  articlesOpened: number;
  articlesCompleted: number;
  savedInPeriod: number;
  savedTotal: number;
}

export const SORT_KEYS = ["reading", "lastActive", "lastLogin", "articles", "saved", "lookups", "practice", "name"] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export const DEFAULT_SORT: SortKey = "reading";

export function parseSort(value: string | string[] | undefined): SortKey {
  const v = Array.isArray(value) ? value[0] : value;
  return (SORT_KEYS as readonly string[]).includes(v ?? "") ? (v as SortKey) : DEFAULT_SORT;
}

function sortValue(row: AccountActivityRow, key: SortKey): number {
  switch (key) {
    case "reading":
      return row.totals.readingSeconds;
    case "lastActive":
      return row.lastActiveAt?.getTime() ?? -1;
    case "lastLogin":
      return row.lastLoginAt?.getTime() ?? -1;
    case "articles":
      return row.articlesOpened;
    case "saved":
      return row.savedInPeriod;
    case "lookups":
      return row.totals.wordLookups + row.totals.wordPageViews;
    case "practice":
      return practiceCount(row.totals);
    case "name":
      return 0;
  }
}

/** Most first (names A to Z); ties go to the most recently active account. */
export function sortRows(rows: AccountActivityRow[], key: SortKey): AccountActivityRow[] {
  return [...rows].sort((a, b) => {
    const diff =
      key === "name" ? a.name.localeCompare(b.name, "vi") : sortValue(b, key) - sortValue(a, key);
    if (diff !== 0) return diff;
    return (b.lastActiveAt?.getTime() ?? -1) - (a.lastActiveAt?.getTime() ?? -1);
  });
}

const numberFormat = new Intl.NumberFormat("vi-VN");

export function formatNumber(n: number): string {
  return numberFormat.format(n);
}

/** "0", "< 1 phút", "45 phút", "2 giờ 5 phút". */
export function formatDuration(seconds: number): string {
  if (seconds <= 0) return "0";
  if (seconds < 60) return "< 1 phút";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} phút`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${formatNumber(hours)} giờ ${rest} phút` : `${formatNumber(hours)} giờ`;
}

/** "vừa xong", "5 phút trước", "3 giờ trước", "2 ngày trước", or the date after 30 days. */
export function formatAgo(date: Date | null, now = new Date()): string {
  if (!date) return "Chưa có";
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return "vừa xong";
  if (minutes < 60) return `${minutes} phút trước`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} giờ trước`;
  const days = Math.floor(hours / 24);
  if (days <= 30) return `${days} ngày trước`;
  return formatDate(date);
}

/** dd/mm/yyyy in Vietnam. */
export function formatDate(date: Date): string {
  return date.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric" });
}

/** dd/mm/yyyy hh:mm in Vietnam. */
export function formatDateTime(date: Date): string {
  return date.toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** "31/12" for a yyyy-mm-dd day. */
export function formatDayShort(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

export function loginMethodLabel(method: string | null): string {
  if (method === "google") return "Google";
  if (method === "password") return "Mật khẩu";
  return "";
}

/**
 * A round axis maximum at or above the largest value: 2, 4 or 6 below ten,
 * then 1, 2 or 5 times a power of ten. Always even, so the middle grid line
 * is a whole number (charts count people and minutes).
 */
export function niceMax(max: number): number {
  for (const small of [2, 4, 6]) if (max <= small) return small;
  if (max <= 10) return 10;
  const power = 10 ** Math.floor(Math.log10(max));
  for (const step of [1, 2, 5, 10]) {
    if (step * power >= max) return step * power;
  }
  return 10 * power;
}
