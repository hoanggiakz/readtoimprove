import { revalidatePath } from "next/cache";
import { ArticleStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/security";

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

  await prisma.$transaction(
    dueArticles.map((article) =>
      prisma.article.update({
        where: { id: article.id },
        data: {
          status: ArticleStatus.PUBLISHED,
          publishedAt: article.scheduledAt ?? now,
          scheduledAt: null,
        },
      })
    )
  );

  const articleIds = dueArticles.map((a) => a.id);

  await logAudit({
    userId: options.actorUserId,
    action: "SCHEDULED_ARTICLES_PROCESSED",
    entity: "Article",
    details: { trigger: options.trigger, publishedCount: articleIds.length, articleIds },
  });

  // Newly published articles must appear on public listings without waiting
  // for the 60s ISR window.
  revalidatePath("/secure-console-x7/articles");
  revalidatePath("/");
  revalidatePath("/articles");
  revalidatePath("/categories", "layout");
  revalidatePath("/sitemap.xml");
  for (const article of dueArticles) {
    revalidatePath(`/articles/${article.slug}`);
  }

  return { publishedCount: articleIds.length, articleIds };
}
