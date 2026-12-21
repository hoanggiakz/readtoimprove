/**
 * Counts article reads for the admin console.
 *
 * A read is counted once per visitor, per article, per day (Vietnam time).
 * The visitor is identified only by a hash of their IP address and browser,
 * salted with the day and the server secret, so no IP address is stored and
 * the same person cannot be followed from one day to the next. The hash is
 * kept in ArticleView.ipAddress; ArticleView.userAgent stays empty.
 */
import { createHash } from "node:crypto";
import { ArticleStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { resolveAuthSecret } from "@/lib/auth-secret";

/**
 * Crawlers, headless browsers and scripts: their visits are not reads.
 * Chat apps are deliberately absent: people read inside the Zalo, Facebook or
 * Telegram in-app browsers, and those apps' link previewers never run the
 * script that reports a read anyway.
 */
const BOT_PATTERN =
  /bot\b|bot\/|crawl|spider|slurp|mediapartners|facebookexternalhit|facebookcatalog|embedly|headless|lighthouse|pagespeed|gtmetrix|pingdom|uptime|python|curl|wget|axios|node-fetch|undici|go-http|java\/|okhttp|httpclient|postman/i;

export function isBotUserAgent(userAgent: string | null | undefined): boolean {
  const ua = userAgent?.trim();
  return !ua || BOT_PATTERN.test(ua);
}

/** yyyy-mm-dd in Vietnam, the day a read belongs to. */
export function vietnamDay(date: Date): string {
  return date.toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
}

export function visitorHash(ip: string, userAgent: string, day: string, secret: string): string {
  return createHash("sha256").update(`${day}\n${ip}\n${userAgent}\n${secret}`).digest("hex").slice(0, 32);
}

export type ViewResult = "counted" | "duplicate" | "skipped";

/** Records one read of a published article, unless it is a bot or a repeat today. */
export async function recordArticleView(input: {
  articleId: string;
  ip: string;
  userAgent: string | null;
  now?: Date;
}): Promise<ViewResult> {
  if (isBotUserAgent(input.userAgent)) return "skipped";

  const article = await prisma.article.findUnique({
    where: { id: input.articleId },
    select: { status: true },
  });
  if (article?.status !== ArticleStatus.PUBLISHED) return "skipped";

  const now = input.now ?? new Date();
  const hash = visitorHash(input.ip, input.userAgent!, vietnamDay(now), resolveAuthSecret());

  // The hash changes every day, so one match within the last 36 hours means
  // this visitor has already been counted today.
  const seen = await prisma.articleView.findFirst({
    where: {
      articleId: input.articleId,
      ipAddress: hash,
      viewedAt: { gte: new Date(now.getTime() - 36 * 60 * 60 * 1000) },
    },
    select: { id: true },
  });
  if (seen) return "duplicate";

  await prisma.$transaction([
    prisma.articleView.create({ data: { articleId: input.articleId, ipAddress: hash, viewedAt: now } }),
    prisma.article.update({ where: { id: input.articleId }, data: { viewsCount: { increment: 1 } } }),
  ]);
  return "counted";
}

export interface ViewStats {
  today: number;
  last7Days: number;
  last30Days: number;
  topArticles: { id: string; slug: string; titleEn: string; views: number }[];
}

/** Reads per period and the most-read articles of the last 7 days. */
export async function getViewStats(now: Date = new Date()): Promise<ViewStats> {
  const day = 24 * 60 * 60 * 1000;
  // Midnight in Vietnam (UTC+7, no daylight saving).
  const startOfToday = new Date(`${vietnamDay(now)}T00:00:00+07:00`);
  const since7 = new Date(now.getTime() - 7 * day);
  const since30 = new Date(now.getTime() - 30 * day);

  const [today, last7Days, last30Days, grouped] = await Promise.all([
    prisma.articleView.count({ where: { viewedAt: { gte: startOfToday } } }),
    prisma.articleView.count({ where: { viewedAt: { gte: since7 } } }),
    prisma.articleView.count({ where: { viewedAt: { gte: since30 } } }),
    prisma.articleView.groupBy({
      by: ["articleId"],
      where: { viewedAt: { gte: since7 } },
      _count: { _all: true },
      orderBy: { _count: { articleId: "desc" } },
      take: 5,
    }),
  ]);

  const articles = await prisma.article.findMany({
    where: { id: { in: grouped.map((g) => g.articleId) } },
    select: { id: true, slug: true, titleEn: true },
  });
  const byId = new Map(articles.map((a) => [a.id, a]));

  return {
    today,
    last7Days,
    last30Days,
    topArticles: grouped.flatMap((g) => {
      const article = byId.get(g.articleId);
      return article ? [{ ...article, views: g._count._all }] : [];
    }),
  };
}
