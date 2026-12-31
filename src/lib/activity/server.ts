import { ArticleStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { vietnamDay } from "@/lib/pronunciation";
import {
  ACTIVITY_COUNTERS,
  MAX_DAY_COUNT,
  MAX_DAY_SECONDS,
  isEmptyReport,
  type ActivityReport,
} from "@/lib/activity/report";

/** lastActiveAt is written at most this often per user. */
export const TOUCH_EVERY_MS = 5 * 60_000;

export type LoginMethod = "password" | "google";

/**
 * Adds one report of the browser to the user's day (Vietnam time). Reading
 * time counts only for published articles; every total is capped, so a
 * tampered report can inflate a day only up to MAX_DAY_SECONDS / MAX_DAY_COUNT.
 * Returns the reading seconds that were kept.
 */
export async function recordActivity(userId: string, report: ActivityReport, now = new Date()): Promise<number> {
  if (isEmptyReport(report)) return 0;
  const day = vietnamDay(now);

  const published = report.reading.length
    ? new Set(
        (
          await prisma.article.findMany({
            where: { id: { in: report.reading.map((r) => r.articleId) }, status: ArticleStatus.PUBLISHED },
            select: { id: true },
          })
        ).map((a) => a.id)
      )
    : new Set<string>();
  const reading = report.reading.filter((r) => published.has(r.articleId));
  const readingSeconds = Math.min(
    reading.reduce((sum, r) => sum + r.seconds, 0),
    MAX_DAY_SECONDS
  );

  const counts = ACTIVITY_COUNTERS.map((name) => report.counts[name] ?? 0);
  if (readingSeconds === 0 && counts.every((n) => n === 0)) return 0;

  const columns = Prisma.join(ACTIVITY_COUNTERS.map((name) => Prisma.raw(`"${name}"`)));
  const updates = Prisma.join(
    ACTIVITY_COUNTERS.map((name) =>
      Prisma.raw(`"${name}" = LEAST("UserDailyActivity"."${name}" + EXCLUDED."${name}", ${MAX_DAY_COUNT})`)
    )
  );

  const statements: Prisma.PrismaPromise<unknown>[] = [
    prisma.$executeRaw(Prisma.sql`
      INSERT INTO "UserDailyActivity" ("userId", "day", "readingSeconds", ${columns}, "updatedAt")
      VALUES (${userId}, ${day}::date, ${readingSeconds}, ${Prisma.join(counts)}, ${now})
      ON CONFLICT ("userId", "day") DO UPDATE SET
        "readingSeconds" = LEAST("UserDailyActivity"."readingSeconds" + EXCLUDED."readingSeconds", ${MAX_DAY_SECONDS}),
        ${updates},
        "updatedAt" = EXCLUDED."updatedAt"
    `),
  ];
  if (reading.length > 0) {
    statements.push(
      prisma.$executeRaw(Prisma.sql`
        INSERT INTO "UserArticleReadingTime" ("userId", "articleId", "day", "seconds")
        VALUES ${Prisma.join(reading.map((r) => Prisma.sql`(${userId}, ${r.articleId}, ${day}::date, ${r.seconds})`))}
        ON CONFLICT ("userId", "articleId", "day") DO UPDATE SET
          "seconds" = LEAST("UserArticleReadingTime"."seconds" + EXCLUDED."seconds", ${MAX_DAY_SECONDS})
      `)
    );
  }
  await prisma.$transaction(statements);
  return readingSeconds;
}

/** Notes that the user is on the site now; writes only when the last note is older than TOUCH_EVERY_MS. */
export async function touchLastActive(userId: string, now = new Date()): Promise<void> {
  const staleBefore = new Date(now.getTime() - TOUCH_EVERY_MS);
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "User" SET "lastActiveAt" = ${now}
    WHERE "id" = ${userId} AND ("lastActiveAt" IS NULL OR "lastActiveAt" < ${staleBefore})
  `);
}

/** Notes a sign-in. Never throws: a failure here must not stop the user from signing in. */
export async function recordLogin(userId: string, method: LoginMethod, now = new Date()): Promise<void> {
  try {
    await prisma.user.update({
      where: { id: userId },
      data: { lastLoginAt: now, lastLoginMethod: method, lastActiveAt: now },
      select: { id: true },
    });
  } catch (error) {
    console.error("[activity] recording a sign-in failed:", error);
  }
}
