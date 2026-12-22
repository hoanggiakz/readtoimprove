import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { ADMIN_BASE_PATH } from "@/lib/admin-route";

export const dynamic = "force-dynamic";

export interface SessionResponse {
  user: { id: string; name: string; email: string; role: string } | null;
  /** The admin console link, sent only to ADMIN sessions. */
  adminHref?: string;
}

/**
 * Who is signed in, for the header and other client components.
 *
 * Public pages no longer read the session cookie while rendering, so they can
 * be cached and served to everyone; the browser asks here instead. The answer
 * is personal: it must never be cached by the CDN or shared between visitors.
 */
export async function GET() {
  const session = await auth();
  const body: SessionResponse = session
    ? {
        user: {
          id: session.user.id,
          name: session.user.name,
          email: session.user.email,
          role: session.user.role,
        },
        ...(session.user.role === "ADMIN" ? { adminHref: ADMIN_BASE_PATH } : {}),
      }
    : { user: null };

  return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
}
