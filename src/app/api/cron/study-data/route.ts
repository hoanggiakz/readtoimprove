import { NextRequest, NextResponse } from "next/server";
import { getCronSecret, isCronAuthorized, MIN_CRON_SECRET_LENGTH } from "@/lib/cron-auth";
import { runStudyDataJob } from "@/lib/glossary/auto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Gemini answers slowly; the job stops well before this.
export const maxDuration = 300;

/** Work stops this long before the function limit, to save and answer in time. */
const BUDGET_MS = 270_000;

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Makes missing glossaries and dictionary entries for published articles.
 * Called every hour by .github/workflows/study-data.yml, which calls again
 * while `more` is true. Fails closed without a usable CRON_SECRET.
 */
export async function GET(request: NextRequest) {
  const started = Date.now();
  const secret = getCronSecret();
  if (!secret) {
    console.error(
      `[cron/study-data] CRON_SECRET is missing, shorter than ${MIN_CRON_SECRET_LENGTH} characters, or a placeholder; refusing to run.`
    );
    return NextResponse.json({ success: false, error: "CRON_NOT_CONFIGURED" }, { status: 503, headers: NO_STORE });
  }
  if (!isCronAuthorized(request, secret)) {
    return NextResponse.json({ success: false, error: "UNAUTHORIZED" }, { status: 401, headers: NO_STORE });
  }

  try {
    const result = await runStudyDataJob({ deadline: started + BUDGET_MS });
    // Call again right away only when the run stopped for time; quota, an
    // overloaded Gemini or a bad key would fail the same way again.
    const more = result.stoppedBy === "time" && (result.articlesLeft > 0 || result.lexemesLeft > 0);
    console.info(
      `[cron/study-data] ${result.stoppedBy}: ${result.glossaries.length} glossaries, ${result.lexemesCreated} entries, ` +
        `${result.articlesLeft} articles and ${result.lexemesLeft} entries left, ${Math.round((Date.now() - started) / 1000)}s`
    );
    return NextResponse.json({ success: true, more, data: result }, { headers: NO_STORE });
  } catch (error) {
    console.error("[cron/study-data] run failed:", error);
    return NextResponse.json({ success: false, error: "INTERNAL_ERROR" }, { status: 500, headers: NO_STORE });
  }
}
