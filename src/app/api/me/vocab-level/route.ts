import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate-limit";
import { isFitLevel } from "@/lib/reading-fit";

export const dynamic = "force-dynamic";

const NO_CACHE = { "Cache-Control": "private, no-store" };

/** Saves the level the signed-in reader picked for reading fit. Body: { level: "A2" | "B1" | "B2" | "C1" }. */
export async function PUT(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: NO_CACHE });
  const userId = session.user.id;

  const body = (await request.json().catch(() => null)) as { level?: unknown } | null;
  if (!isFitLevel(body?.level)) {
    return NextResponse.json({ error: "INVALID_LEVEL" }, { status: 400, headers: NO_CACHE });
  }
  if (!(await rateLimit(`vocab-level:${userId}`, 30, 60)).success) {
    return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429, headers: NO_CACHE });
  }

  await prisma.user.update({ where: { id: userId }, data: { vocabLevel: body.level } });
  return NextResponse.json({ level: body.level }, { headers: NO_CACHE });
}
