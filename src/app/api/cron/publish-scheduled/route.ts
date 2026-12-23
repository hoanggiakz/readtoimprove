import { NextRequest, NextResponse } from "next/server";
import { publishDueArticles } from "@/lib/scheduled-publishing";
import { getCronSecret, isCronAuthorized, MIN_CRON_SECRET_LENGTH } from "@/lib/cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  if (!isCronAuthorized(request, secret)) {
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
