import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const NO_CACHE = { "Cache-Control": "private, no-store" };
/** Most words one reader can mark; far above any real use, it only bounds the table. */
const MAX_KNOWN_WORDS = 20_000;
const LEMMA = /^[\p{L}\p{M}\p{N}' -]{1,64}$/u;

export interface KnownWordsResponse {
  lemmas: string[];
}

function readLemma(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const lemma = value.trim().replace(/’/g, "'").toLowerCase();
  return LEMMA.test(lemma) ? lemma : null;
}

async function currentUser() {
  const session = await auth();
  return session?.user?.id ?? null;
}

/** The words the signed-in reader marked as known. */
export async function GET() {
  const userId = await currentUser();
  if (!userId) return NextResponse.json({ lemmas: [] } satisfies KnownWordsResponse, { headers: NO_CACHE });
  const rows = await prisma.userKnownWord.findMany({ where: { userId }, select: { lemma: true } });
  return NextResponse.json({ lemmas: rows.map((r) => r.lemma) } satisfies KnownWordsResponse, { headers: NO_CACHE });
}

/** Marks (POST) or unmarks (DELETE) one word as known. Body: { lemma }. */
async function change(request: NextRequest, known: boolean) {
  const userId = await currentUser();
  if (!userId) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: NO_CACHE });
  const body = (await request.json().catch(() => null)) as { lemma?: unknown } | null;
  const lemma = readLemma(body?.lemma);
  if (!lemma) return NextResponse.json({ error: "INVALID_LEMMA" }, { status: 400, headers: NO_CACHE });
  if (!(await rateLimit(`known-word:${userId}`, 60, 60)).success) {
    return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429, headers: NO_CACHE });
  }

  if (known) {
    const count = await prisma.userKnownWord.count({ where: { userId } });
    if (count >= MAX_KNOWN_WORDS) {
      return NextResponse.json({ error: "TOO_MANY" }, { status: 409, headers: NO_CACHE });
    }
    await prisma.userKnownWord.upsert({
      where: { userId_lemma: { userId, lemma } },
      create: { userId, lemma },
      update: {},
    });
  } else {
    await prisma.userKnownWord.deleteMany({ where: { userId, lemma } });
  }
  return NextResponse.json({ lemma, known }, { headers: NO_CACHE });
}

export function POST(request: NextRequest) {
  return change(request, true);
}

export function DELETE(request: NextRequest) {
  return change(request, false);
}
