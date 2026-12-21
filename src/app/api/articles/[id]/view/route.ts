import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { recordArticleView } from "@/lib/article-views";

const VIEWS_PER_IP_PER_HOUR = 120;

/**
 * Called by the article page after a reader has had it open for a few
 * seconds (src/components/reader/article-view-tracker.tsx). Always answers
 * 204, so it reveals nothing about articles or earlier visits.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const done = new NextResponse(null, { status: 204 });
  const { id } = await params;
  if (!/^[a-z0-9]{10,40}$/i.test(id)) return done;

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";

  try {
    const limit = await rateLimit(`article-view:${ip}`, VIEWS_PER_IP_PER_HOUR, 60 * 60);
    if (!limit.success) return done;

    // Administrators reading their own site are not readers.
    const session = await auth();
    if (session?.user.role === "ADMIN") return done;

    await recordArticleView({ articleId: id, ip, userAgent: request.headers.get("user-agent") });
  } catch (error) {
    console.error("Recording an article view failed:", error);
  }
  return done;
}
