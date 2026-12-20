import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import {
  GOOGLE_OAUTH_COOKIE,
  GOOGLE_OAUTH_COOKIE_MAX_AGE,
  createAuthorization,
  isGoogleAuthConfigured,
  serializeState,
  type GoogleAuthMode,
} from "@/lib/google-oauth";

const START_LIMIT_PER_IP = 30;
const START_WINDOW_SECONDS = 15 * 60;

/** Starts "Sign in with Google" (?mode=login) or linking Google to the current account (?mode=link). */
export async function GET(request: NextRequest) {
  const origin = request.nextUrl.origin;
  const mode: GoogleAuthMode = request.nextUrl.searchParams.get("mode") === "link" ? "link" : "login";
  const errorPage = mode === "link" ? "/me/security" : "/login";

  if (!isGoogleAuthConfigured()) {
    return NextResponse.redirect(new URL(`${errorPage}?error=google_not_configured`, origin));
  }

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const limit = await rateLimit(`google-auth:ip:${ip}`, START_LIMIT_PER_IP, START_WINDOW_SECONDS);
  if (!limit.success) {
    return NextResponse.redirect(new URL(`${errorPage}?error=google_rate_limited`, origin));
  }

  if (mode === "link" && !(await auth())) {
    return NextResponse.redirect(new URL("/login?returnUrl=%2Fme%2Fsecurity", origin));
  }

  const { url, state } = await createAuthorization(origin, mode, request.nextUrl.searchParams.get("next"));

  const response = NextResponse.redirect(url);
  response.cookies.set(GOOGLE_OAUTH_COOKIE, serializeState(state), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    // Lax so the cookie comes back on Google's top-level redirect to the callback.
    sameSite: "lax",
    path: "/api/auth/google",
    maxAge: GOOGLE_OAUTH_COOKIE_MAX_AGE,
  });
  return response;
}
