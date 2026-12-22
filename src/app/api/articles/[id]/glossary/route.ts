import { NextRequest, NextResponse } from "next/server";
import { ArticleStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate-limit";
import { readEntries } from "@/lib/glossary/types";

const ID_PATTERN = /^[a-z0-9]{10,40}$/i;

/**
 * The tap-to-translate glossary of a published article. The article page asks
 * for it with ?v=<glossary version>; a matching version is cached for good by
 * browsers and the CDN, and a new glossary gets a new version.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID_PATTERN.test(id)) {
    return NextResponse.json({ error: "Invalid article id" }, { status: 400 });
  }

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  const limit = await rateLimit(`glossary:${ip}`, 60);
  if (!limit.success) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil((limit.reset - Date.now()) / 1000))) } }
    );
  }

  const glossary = await prisma.articleGlossary.findFirst({
    where: { articleId: id, article: { status: ArticleStatus.PUBLISHED, publishedAt: { lte: new Date() } } },
    select: { entries: true, updatedAt: true },
  });
  if (!glossary) {
    return NextResponse.json({ entries: {} }, { status: 404, headers: { "Cache-Control": "public, max-age=60, s-maxage=60" } });
  }

  const version = String(glossary.updatedAt.getTime());
  const cache =
    request.nextUrl.searchParams.get("v") === version
      ? "public, max-age=31536000, s-maxage=31536000, immutable"
      : "public, max-age=60, s-maxage=300";
  return NextResponse.json({ version, entries: readEntries(glossary.entries) }, { headers: { "Cache-Control": cache } });
}
