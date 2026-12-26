import { revalidatePath } from "next/cache";
import { revalidatePublicContent } from "@/lib/public-cache";
import { ArticleStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/security";
import { queueAudio } from "@/lib/audio/auto";

export type ScheduledPublishTrigger = "ADMIN_MANUAL" | "CRON";

export interface ScheduledPublishResult {
  publishedCount: number;
  articleIds: string[];
}

/**
 * Publishes every DRAFT / PENDING_REVIEW article whose scheduledAt has passed.
 *
 * Callers are responsible for authorization: the admin Server Action runs
 * requireAdmin() first, the cron route checks CRON_SECRET. This module is
 * deliberately NOT a "use server" file so it cannot be invoked from the client.
 */
export async function publishDueArticles(options: {
  trigger: ScheduledPublishTrigger;
  actorUserId?: string;
  now?: Date;
}): Promise<ScheduledPublishResult> {
  const now = options.now ?? new Date();

  const dueArticles = await prisma.article.findMany({
    where: {
      status: { in: [ArticleStatus.DRAFT, ArticleStatus.PENDING_REVIEW] },
      scheduledAt: { lte: now },
    },
    select: { id: true, slug: true, scheduledAt: true },
  });

  if (dueArticles.length === 0) {
    return { publishedCount: 0, articleIds: [] };
  }

  // Re-check the conditions in each UPDATE: an admin may archive or reschedule
  // an article, or an overlapping run (manual + cron, duplicate cron delivery)
  // may publish it, between the read above and this write. Rows that no longer
  // match are skipped (count 0) instead of being overwritten.
  const results = await prisma.$transaction(
    dueArticles.map((article) =>
      prisma.article.updateMany({
        where: {
          id: article.id,
          status: { in: [ArticleStatus.DRAFT, ArticleStatus.PENDING_REVIEW] },
          scheduledAt: article.scheduledAt,
        },
        data: {
          status: ArticleStatus.PUBLISHED,
          publishedAt: article.scheduledAt ?? now,
          scheduledAt: null,
        },
      })
    )
  );

  const published = dueArticles.filter((_, i) => results[i].count > 0);
  if (published.length === 0) {
    return { publishedCount: 0, articleIds: [] };
  }
  const articleIds = published.map((a) => a.id);

  await logAudit({
    userId: options.actorUserId,
    action: "SCHEDULED_ARTICLES_PROCESSED",
    entity: "Article",
    details: { trigger: options.trigger, publishedCount: articleIds.length, articleIds },
  });

  // Newly published articles must appear on public listings without waiting
  // for the ISR window (src/lib/public-cache.ts).
  revalidatePath("/secure-console-x7/articles");
  revalidatePath("/");
  revalidatePath("/articles");
  revalidatePath("/categories", "layout");
  revalidatePath("/sitemap.xml");
  for (const article of published) {
    revalidatePath(`/articles/${article.slug}`);
  }
  revalidatePublicContent();
  queueAudio(articleIds);

  return { publishedCount: articleIds.length, articleIds };
}
