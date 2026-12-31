import { z } from "zod";

/**
 * What the browser reports to POST /api/me/activity, shared by the sender
 * (src/lib/activity/client.ts) and the route. Only signed-in users report;
 * the server adds everything up per user and day (Vietnam time).
 */

/** Counters of UserDailyActivity the browser may add to, by column name. */
export const ACTIVITY_COUNTERS = [
  "wordLookups",
  "wordPageViews",
  "readAloudPlays",
  "dictationChecks",
  "dictationCorrect",
  "shadowingRecordings",
  "quizAnswers",
  "quizCorrect",
] as const;

export type ActivityCounter = (typeof ACTIVITY_COUNTERS)[number];

/** The browser sends what it has gathered about this often, and when the page is hidden. */
export const REPORT_EVERY_MS = 60_000;
/** Reading counts only while the page is visible and was used this recently. */
export const IDLE_AFTER_MS = 2 * 60_000;

/** Most seconds one report may add for one article: a report is due every minute, but one may be late. */
export const MAX_REPORT_SECONDS = 15 * 60;
/** Most of one counter in one report. */
export const MAX_REPORT_COUNT = 500;
/** Articles in one report. */
export const MAX_REPORT_ARTICLES = 20;
/** No day holds more than this, whatever the reports say. */
export const MAX_DAY_SECONDS = 24 * 60 * 60;
export const MAX_DAY_COUNT = 100_000;

const ARTICLE_ID = /^[a-z0-9]{10,40}$/i;

export const activityReportSchema = z
  .object({
    reading: z
      .array(
        z.object({
          articleId: z.string().regex(ARTICLE_ID),
          seconds: z.number().int().min(1).max(MAX_REPORT_SECONDS),
        })
      )
      .max(MAX_REPORT_ARTICLES)
      .default([]),
    counts: z
      .object(
        Object.fromEntries(
          ACTIVITY_COUNTERS.map((name) => [name, z.number().int().min(0).max(MAX_REPORT_COUNT).optional()])
        ) as Record<ActivityCounter, z.ZodOptional<z.ZodNumber>>
      )
      .strict()
      .default({}),
  })
  .strict()
  .refine((r) => (r.counts.dictationCorrect ?? 0) <= (r.counts.dictationChecks ?? 0), {
    message: "dictationCorrect cannot exceed dictationChecks",
    path: ["counts", "dictationCorrect"],
  })
  .refine((r) => (r.counts.quizCorrect ?? 0) <= (r.counts.quizAnswers ?? 0), {
    message: "quizCorrect cannot exceed quizAnswers",
    path: ["counts", "quizCorrect"],
  })
  .refine((r) => new Set(r.reading.map((x) => x.articleId)).size === r.reading.length, {
    message: "each article at most once",
    path: ["reading"],
  });

export type ActivityReport = z.infer<typeof activityReportSchema>;

/** True when the report adds nothing. */
export function isEmptyReport(report: ActivityReport): boolean {
  return report.reading.length === 0 && ACTIVITY_COUNTERS.every((name) => !report.counts[name]);
}
