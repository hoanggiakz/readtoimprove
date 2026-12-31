import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { activityReportSchema } from "@/lib/activity/report";
import { recordActivity, touchLastActive } from "@/lib/activity/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };
const MAX_BODY_BYTES = 8 * 1024;
/** One report a minute per open tab; room for several tabs and page changes. */
const REPORTS_PER_HOUR = 300;

function error(status: number, code: string) {
  return NextResponse.json({ success: false, error: code }, { status, headers: NO_STORE });
}

/**
 * The signed-in user's reading time and learning actions since the last
 * report (src/lib/activity/client.ts), added to their day. The body is JSON,
 * sent as application/json or, by a beacon, as text/plain from this site's
 * own origin, so another site cannot report on a user's behalf.
 */
export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  const sameOrigin = origin === request.nextUrl.origin;
  if (origin && !sameOrigin) return error(403, "FORBIDDEN_ORIGIN");
  const type = request.headers.get("content-type")?.toLowerCase() ?? "";
  // navigator.sendBeacon, used when the page closes, can only send text/plain. A
  // form on another site can post text/plain too, so it counts only with this
  // site's own Origin header (browsers add it to every POST).
  const accepted = type.startsWith("application/json") || (type.startsWith("text/plain") && sameOrigin);
  if (!accepted) return error(415, "JSON_REQUIRED");

  const session = await auth();
  if (!session?.user?.id) return error(401, "UNAUTHORIZED");
  const userId = session.user.id;

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return error(413, "BODY_TOO_LARGE");
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return error(400, "INVALID_JSON");
  }
  const parsed = activityReportSchema.safeParse(body);
  if (!parsed.success) return error(400, "INVALID_REPORT");

  try {
    const limit = await rateLimit(`activity:${userId}`, REPORTS_PER_HOUR, 60 * 60);
    if (!limit.success) return error(429, "RATE_LIMITED");

    await recordActivity(userId, parsed.data);
    await touchLastActive(userId);
    return new NextResponse(null, { status: 204, headers: NO_STORE });
  } catch (err) {
    console.error("[activity] saving a report failed:", err);
    return error(500, "INTERNAL_ERROR");
  }
}
