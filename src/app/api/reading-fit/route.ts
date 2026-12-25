import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isFitLevel, type ArticleFit, type FitLevel } from "@/lib/reading-fit";
import { getArticleFits } from "@/lib/reading-fit-query";

export const dynamic = "force-dynamic";

export interface ReadingFitResponse {
  loggedIn: boolean;
  /** The level used: the one asked for, else the one saved on the account, else the fallback. Null: none picked yet. */
  level: FitLevel | null;
  /** The level saved on the account, so the browser can tell whether to save a new one. */
  savedLevel: FitLevel | null;
  fits: ArticleFit[];
}

// Personal (known words, progress): never cached, not even per URL, or a
// signed-out answer could be served to someone signed in.
const NO_CACHE = { "Cache-Control": "private, no-store" };

/** How well each published article fits the reader: share of known words, new words, band. */
export async function GET(request: NextRequest) {
  // level: use this one. fallback: use it only if the account has none saved
  // (a level picked before signing in).
  const asked = request.nextUrl.searchParams.get("level");
  const fallback = request.nextUrl.searchParams.get("fallback");
  if ((asked !== null && !isFitLevel(asked)) || (fallback !== null && !isFitLevel(fallback))) {
    return NextResponse.json({ error: "INVALID_LEVEL" }, { status: 400, headers: NO_CACHE });
  }

  const session = await auth();
  const userId = session?.user?.id ?? null;
  try {
    let savedLevel: FitLevel | null = null;
    if (userId) {
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { vocabLevel: true } });
      savedLevel = isFitLevel(user?.vocabLevel) ? user.vocabLevel : null;
    }
    // Both were checked with isFitLevel above.
    const level = (asked as FitLevel | null) ?? savedLevel ?? (fallback as FitLevel | null);
    // Without a level the share of known words means nothing yet.
    const fits = level ? await getArticleFits(userId, level) : [];
    const body: ReadingFitResponse = { loggedIn: Boolean(userId), level, savedLevel, fits };
    return NextResponse.json(body, { headers: NO_CACHE });
  } catch (error) {
    console.error("reading-fit failed:", error);
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500, headers: NO_CACHE });
  }
}
