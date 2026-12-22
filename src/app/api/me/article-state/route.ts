import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { ADMIN_BASE_PATH } from "@/lib/admin-route";

export const dynamic = "force-dynamic";

const ARTICLE_ID = /^[a-z0-9]{10,40}$/i;

export interface ArticleStateResponse {
  loggedIn: boolean;
  /** Vocabulary of this article that the reader has saved. */
  savedVocabIds: string[];
  /** Saved reading progress, 0–100. */
  progress: number;
  favorited: boolean;
  /** "Edit this article" link, sent only to ADMIN sessions. */
  editHref?: string;
}

const NO_CACHE = { "Cache-Control": "private, no-store" };
const SIGNED_OUT: ArticleStateResponse = { loggedIn: false, savedVocabIds: [], progress: 0, favorited: false };

/**
 * The reader's own state for one article. The article page itself is cached
 * and identical for everyone, so it fetches this in the browser. Every query
 * is scoped to the session's user id; another user's data cannot be asked for.
 */
export async function GET(request: NextRequest) {
  const articleId = request.nextUrl.searchParams.get("articleId") ?? "";
  if (!ARTICLE_ID.test(articleId)) {
    return NextResponse.json({ error: "INVALID_ARTICLE_ID" }, { status: 400, headers: NO_CACHE });
  }

  const session = await auth();
  if (!session?.user?.id) return NextResponse.json(SIGNED_OUT, { headers: NO_CACHE });
  const userId = session.user.id;

  try {
    const [saved, history, favorite] = await Promise.all([
      prisma.userSavedVocabulary.findMany({
        where: { userId, vocabulary: { sentenceInstances: { some: { sentence: { articleId } } } } },
        select: { vocabularyId: true },
      }),
      prisma.readingHistory.findUnique({
        where: { userId_articleId: { userId, articleId } },
        select: { readPercentage: true },
      }),
      prisma.favorite.findUnique({
        where: { userId_articleId: { userId, articleId } },
        select: { id: true },
      }),
    ]);

    const body: ArticleStateResponse = {
      loggedIn: true,
      savedVocabIds: saved.map((s) => s.vocabularyId),
      progress: history?.readPercentage ?? 0,
      favorited: Boolean(favorite),
      ...(session.user.role === "ADMIN" ? { editHref: `${ADMIN_BASE_PATH}/articles/${articleId}/edit` } : {}),
    };
    return NextResponse.json(body, { headers: NO_CACHE });
  } catch (error) {
    console.error("article-state failed:", error);
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500, headers: NO_CACHE });
  }
}
