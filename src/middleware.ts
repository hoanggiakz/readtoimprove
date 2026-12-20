import { NextResponse, type NextRequest } from "next/server";
import { isAdminSessionToken } from "@/lib/admin-gate";
import { SESSION_COOKIE_NAME } from "@/lib/session-cookie";

/**
 * Hides the admin console from everyone who is not an administrator.
 *
 * A request without a valid ADMIN session token gets the site's ordinary 404
 * page, exactly like a path that does not exist, instead of a redirect to
 * /login that would confirm the console is there. Pages and Server Actions
 * behind it still run `requireAdmin()`, which re-checks the role, the account
 * status and the password-change time against the database.
 */
export async function middleware(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const isAdmin = await isAdminSessionToken(token);

  if (!isAdmin) {
    // No extra headers here: the response must be indistinguishable from the
    // 404 of a path that really does not exist.
    // A path with no route renders the dynamic not-found page with the same
    // headers as any unknown URL (the prerendered "/404" differs in Cache-Control).
    return NextResponse.rewrite(new URL("/not-found", request.url), { status: 404 });
  }

  const response = NextResponse.next();
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  // Must match ADMIN_BASE_PATH in src/lib/admin-route.ts (matchers must be literals).
  matcher: ["/secure-console-x7", "/secure-console-x7/:path*"],
};
