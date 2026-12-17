import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { publishDueArticles } from "@/lib/scheduled-publishing";
import { isKnownInsecureSecret } from "@/lib/auth-secret";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIN_CRON_SECRET_LENGTH = 32;

/**
 * Returns CRON_SECRET only if it is strong enough to trust; a missing, short
 * or placeholder value (e.g. copied from .env.production.example) counts as
 * not configured.
 */
function getCronSecret(): string | null {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || secret.length < MIN_CRON_SECRET_LENGTH || isKnownInsecureSecret(secret)) {
    return null;
  }
  return secret;
}

/**
 * Vercel Cron sends `Authorization: Bearer <CRON_SECRET>` when CRON_SECRET is
 * set on the project. Fails closed: without a usable secret every request is
 * rejected.
 */
function isAuthorized(request: NextRequest, secret: string): boolean {
  const header = request.headers.get("authorization") ?? "";
  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(header);
  if (received.length !== expected.length) return false;
  return timingSafeEqual(received, expected);
}

export async function GET(request: NextRequest) {
  const secret = getCronSecret();
  if (!secret) {
    console.error(
      `[cron/publish-scheduled] CRON_SECRET is missing, shorter than ${MIN_CRON_SECRET_LENGTH} ` +
        "characters, or a placeholder; refusing to run."
    );
    return NextResponse.json(
      { success: false, error: "CRON_NOT_CONFIGURED" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (!isAuthorized(request, secret)) {
    return NextResponse.json(
      { success: false, error: "UNAUTHORIZED" },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const result = await publishDueArticles({ trigger: "CRON" });
    return NextResponse.json(
      { success: true, data: result },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[cron/publish-scheduled] Failed to publish scheduled articles:", err);
    return NextResponse.json(
      { success: false, error: "INTERNAL_ERROR" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
