/**
 * Database queries for the account activity pages. Reading time and the
 * learning-action counters come from UserDailyActivity and
 * UserArticleReadingTime (src/lib/activity/server.ts); articles opened,
 * saved words and pronunciation checks come from tables that existed before.
 */
import { Prisma, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { PRONUNCIATION_USAGE_KIND } from "@/lib/pronunciation";
import {
  EMPTY_TOTALS,
  dayKey,
  fillDays,
  periodRange,
  type AccountActivityRow,
  type ActivityPeriod,
  type ActivityTotals,
  type DailyPoint,
} from "@/lib/admin/activity-stats";

const SUM_FIELDS = {
  readingSeconds: true,
  wordLookups: true,
  wordPageViews: true,
  readAloudPlays: true,
  dictationChecks: true,
  dictationCorrect: true,
  shadowingRecordings: true,
  quizAnswers: true,
  quizCorrect: true,
} as const;

type SummedActivity = Partial<Record<keyof typeof SUM_FIELDS, number | null>>;

function toTotals(sum: SummedActivity | null | undefined, pronunciationChecks = 0): ActivityTotals {
  return {
    readingSeconds: sum?.readingSeconds ?? 0,
    wordLookups: sum?.wordLookups ?? 0,
    wordPageViews: sum?.wordPageViews ?? 0,
    readAloudPlays: sum?.readAloudPlays ?? 0,
    dictationChecks: sum?.dictationChecks ?? 0,
    dictationCorrect: sum?.dictationCorrect ?? 0,
    shadowingRecordings: sum?.shadowingRecordings ?? 0,
    quizAnswers: sum?.quizAnswers ?? 0,
    quizCorrect: sum?.quizCorrect ?? 0,
    pronunciationChecks,
  };
}

function addTotals(a: ActivityTotals, b: ActivityTotals): ActivityTotals {
  const out = { ...a };
  for (const key of Object.keys(out) as (keyof ActivityTotals)[]) out[key] += b[key];
  return out;
}

export interface ActivityOverview {
  days: string[];
  rows: AccountActivityRow[];
  totals: ActivityTotals;
  accounts: number;
  /** Accounts seen on the site in the period (lastActiveAt). */
  activeAccounts: number;
  newAccounts: number;
  articlesOpened: number;
  articlesCompleted: number;
  savedInPeriod: number;
  readingMinutesByDay: DailyPoint[];
  learnersByDay: DailyPoint[];
  /** The first day any reading time or learning action was recorded; null before the first. */
  trackingSince: string | null;
}

/** Every account's activity over the last `period` days; admins only when asked. */
export async function getActivityOverview(
  period: ActivityPeriod,
  { includeAdmins = false, now = new Date() }: { includeAdmins?: boolean; now?: Date } = {}
): Promise<ActivityOverview> {
  const { days, sinceDay, sinceInstant } = periodRange(period, now);
  const userWhere: Prisma.UserWhereInput = includeAdmins ? {} : { role: Role.USER };

  const [users, activity, daily, history, saved, pronunciation, first] = await Promise.all([
    prisma.user.findMany({
      where: userWhere,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
        lastActiveAt: true,
        lastLoginAt: true,
        lastLoginMethod: true,
        _count: { select: { savedVocabulary: true } },
      },
    }),
    prisma.userDailyActivity.groupBy({
      by: ["userId"],
      where: { day: { gte: sinceDay }, user: userWhere },
      _sum: SUM_FIELDS,
    }),
    prisma.userDailyActivity.groupBy({
      by: ["day"],
      where: { day: { gte: sinceDay }, user: userWhere },
      _sum: { readingSeconds: true },
      _count: { _all: true },
    }),
    prisma.readingHistory.groupBy({
      by: ["userId", "completed"],
      where: { lastReadAt: { gte: sinceInstant }, user: userWhere },
      _count: { _all: true },
    }),
    prisma.userSavedVocabulary.groupBy({
      by: ["userId"],
      where: { savedAt: { gte: sinceInstant }, user: userWhere },
      _count: { _all: true },
    }),
    prisma.userDailyUsage.groupBy({
      by: ["userId"],
      where: { kind: PRONUNCIATION_USAGE_KIND, day: { gte: sinceDay }, user: userWhere },
      _sum: { count: true },
    }),
    prisma.userDailyActivity.aggregate({ _min: { day: true } }),
  ]);

  const activityBy = new Map(activity.map((a) => [a.userId, a._sum]));
  const pronunciationBy = new Map(pronunciation.map((p) => [p.userId, p._sum.count ?? 0]));
  const savedBy = new Map(saved.map((s) => [s.userId, s._count._all]));
  const openedBy = new Map<string, number>();
  const completedBy = new Map<string, number>();
  for (const h of history) {
    openedBy.set(h.userId, (openedBy.get(h.userId) ?? 0) + h._count._all);
    if (h.completed) completedBy.set(h.userId, (completedBy.get(h.userId) ?? 0) + h._count._all);
  }

  const rows: AccountActivityRow[] = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    isActive: u.isActive,
    createdAt: u.createdAt,
    lastActiveAt: u.lastActiveAt,
    lastLoginAt: u.lastLoginAt,
    lastLoginMethod: u.lastLoginMethod,
    totals: toTotals(activityBy.get(u.id), pronunciationBy.get(u.id)),
    articlesOpened: openedBy.get(u.id) ?? 0,
    articlesCompleted: completedBy.get(u.id) ?? 0,
    savedInPeriod: savedBy.get(u.id) ?? 0,
    savedTotal: u._count.savedVocabulary,
  }));

  return {
    days,
    rows,
    totals: rows.reduce((sum, r) => addTotals(sum, r.totals), EMPTY_TOTALS),
    accounts: rows.length,
    activeAccounts: rows.filter((r) => r.lastActiveAt && r.lastActiveAt >= sinceInstant).length,
    newAccounts: rows.filter((r) => r.createdAt >= sinceInstant).length,
    articlesOpened: rows.reduce((n, r) => n + r.articlesOpened, 0),
    articlesCompleted: rows.reduce((n, r) => n + r.articlesCompleted, 0),
    savedInPeriod: rows.reduce((n, r) => n + r.savedInPeriod, 0),
    readingMinutesByDay: fillDays(
      days,
      new Map(daily.map((d) => [dayKey(d.day), Math.round((d._sum.readingSeconds ?? 0) / 60)]))
    ),
    learnersByDay: fillDays(days, new Map(daily.map((d) => [dayKey(d.day), d._count._all]))),
    trackingSince: first._min.day ? dayKey(first._min.day) : null,
  };
}

export interface UserDayRow extends ActivityTotals {
  day: string;
}

export interface UserArticleRow {
  articleId: string;
  slug: string;
  titleVi: string;
  titleEn: string;
  /** Tracked reading time in the period; 0 for reads before tracking began. */
  seconds: number;
  readPercentage: number | null;
  completed: boolean;
  lastReadAt: Date | null;
}

export interface UserActivityDetail {
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
    isActive: boolean;
    createdAt: Date;
    lastActiveAt: Date | null;
    lastLoginAt: Date | null;
    lastLoginMethod: string | null;
    vocabLevel: string | null;
    hasGoogle: boolean;
    hasPassword: boolean;
    emailVerified: boolean;
    weeklyArticleGoal: number | null;
  };
  counts: { savedTotal: number; mastered: number; favorites: number; knownWords: number; articlesEver: number };
  days: string[];
  totals: ActivityTotals;
  readingMinutesByDay: DailyPoint[];
  /** Days with anything recorded, newest first. */
  dayRows: UserDayRow[];
  articles: UserArticleRow[];
  recentSaved: { id: string; word: string; meaningVi: string; cefrLevel: string; isMastered: boolean; savedAt: Date }[];
}

const ARTICLE_LIMIT = 50;

/** One account's activity over the last `period` days; null when there is no such account. */
export async function getUserActivity(
  userId: string,
  period: ActivityPeriod,
  now = new Date()
): Promise<UserActivityDetail | null> {
  const { days, sinceDay, sinceInstant } = periodRange(period, now);

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      isActive: true,
      createdAt: true,
      lastActiveAt: true,
      lastLoginAt: true,
      lastLoginMethod: true,
      vocabLevel: true,
      googleId: true,
      passwordHash: true,
      emailVerified: true,
      readingGoal: { select: { weeklyArticleGoal: true } },
      _count: { select: { savedVocabulary: true, favorites: true, knownWords: true, readingHistory: true } },
    },
  });
  if (!user) return null;

  const [dailyRows, pronunciationRows, articleTime, history, mastered, recentSaved] = await Promise.all([
    prisma.userDailyActivity.findMany({ where: { userId, day: { gte: sinceDay } } }),
    prisma.userDailyUsage.findMany({
      where: { userId, kind: PRONUNCIATION_USAGE_KIND, day: { gte: sinceDay } },
      select: { day: true, count: true },
    }),
    prisma.userArticleReadingTime.groupBy({
      by: ["articleId"],
      where: { userId, day: { gte: sinceDay } },
      _sum: { seconds: true },
    }),
    prisma.readingHistory.findMany({
      where: { userId, lastReadAt: { gte: sinceInstant } },
      orderBy: { lastReadAt: "desc" },
      take: ARTICLE_LIMIT,
      select: {
        articleId: true,
        readPercentage: true,
        completed: true,
        lastReadAt: true,
        article: { select: { slug: true, titleVi: true, titleEn: true } },
      },
    }),
    prisma.userSavedVocabulary.count({ where: { userId, isMastered: true } }),
    prisma.userSavedVocabulary.findMany({
      where: { userId },
      orderBy: { savedAt: "desc" },
      take: 15,
      select: {
        id: true,
        isMastered: true,
        savedAt: true,
        vocabulary: { select: { word: true, meaningVi: true, cefrLevel: true } },
      },
    }),
  ]);

  const pronunciationBy = new Map(pronunciationRows.map((p) => [dayKey(p.day), p.count]));
  const dayMap = new Map<string, UserDayRow>();
  for (const d of dailyRows) {
    const day = dayKey(d.day);
    dayMap.set(day, { day, ...toTotals(d, pronunciationBy.get(day) ?? 0) });
  }
  for (const [day, count] of pronunciationBy) {
    if (!dayMap.has(day)) dayMap.set(day, { day, ...EMPTY_TOTALS, pronunciationChecks: count });
  }
  const dayRows = [...dayMap.values()].sort((a, b) => b.day.localeCompare(a.day));
  const totals = dayRows.reduce<ActivityTotals>((sum, { day: _day, ...t }) => addTotals(sum, t), EMPTY_TOTALS);

  // Articles with tracked time first, then those only in the reading history.
  const secondsBy = new Map(articleTime.map((a) => [a.articleId, a._sum.seconds ?? 0]));
  const articles: UserArticleRow[] = history.map((h) => ({
    articleId: h.articleId,
    slug: h.article.slug,
    titleVi: h.article.titleVi,
    titleEn: h.article.titleEn,
    seconds: secondsBy.get(h.articleId) ?? 0,
    readPercentage: h.readPercentage,
    completed: h.completed,
    lastReadAt: h.lastReadAt,
  }));
  const listed = new Set(articles.map((a) => a.articleId));
  const missing = articleTime.map((a) => a.articleId).filter((id) => !listed.has(id));
  if (missing.length > 0) {
    const extra = await prisma.article.findMany({
      where: { id: { in: missing } },
      select: { id: true, slug: true, titleVi: true, titleEn: true },
    });
    for (const a of extra) {
      articles.push({
        articleId: a.id,
        slug: a.slug,
        titleVi: a.titleVi,
        titleEn: a.titleEn,
        seconds: secondsBy.get(a.id) ?? 0,
        readPercentage: null,
        completed: false,
        lastReadAt: null,
      });
    }
  }
  articles.sort((a, b) => b.seconds - a.seconds || (b.lastReadAt?.getTime() ?? 0) - (a.lastReadAt?.getTime() ?? 0));

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      isActive: user.isActive,
      createdAt: user.createdAt,
      lastActiveAt: user.lastActiveAt,
      lastLoginAt: user.lastLoginAt,
      lastLoginMethod: user.lastLoginMethod,
      vocabLevel: user.vocabLevel,
      hasGoogle: Boolean(user.googleId),
      hasPassword: Boolean(user.passwordHash),
      emailVerified: Boolean(user.emailVerified),
      weeklyArticleGoal: user.readingGoal?.weeklyArticleGoal ?? null,
    },
    counts: {
      savedTotal: user._count.savedVocabulary,
      mastered,
      favorites: user._count.favorites,
      knownWords: user._count.knownWords,
      articlesEver: user._count.readingHistory,
    },
    days,
    totals,
    readingMinutesByDay: fillDays(days, new Map(dayRows.map((d) => [d.day, Math.round(d.readingSeconds / 60)]))),
    dayRows,
    articles: articles.slice(0, ARTICLE_LIMIT),
    recentSaved: recentSaved.map((s) => ({
      id: s.id,
      word: s.vocabulary.word,
      meaningVi: s.vocabulary.meaningVi,
      cefrLevel: s.vocabulary.cefrLevel,
      isMastered: s.isMastered,
      savedAt: s.savedAt,
    })),
  };
}
