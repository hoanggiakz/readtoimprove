import { NextResponse, type NextRequest } from "next/server";
import { Prisma, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, auth, sessionCookieOptions, signSessionToken } from "@/lib/auth";
import { logAudit } from "@/lib/security";
import { recordLogin } from "@/lib/activity/server";
import {
  GOOGLE_OAUTH_COOKIE,
  GoogleAuthError,
  exchangeCodeForProfile,
  parseState,
  type GoogleAuthErrorCode,
  type GoogleAuthMode,
} from "@/lib/google-oauth";

function finish(request: NextRequest, path: string): NextResponse {
  const response = NextResponse.redirect(new URL(path, request.nextUrl.origin));
  response.cookies.set(GOOGLE_OAUTH_COOKIE, "", { path: "/api/auth/google", maxAge: 0 });
  return response;
}

function fail(request: NextRequest, mode: GoogleAuthMode, code: GoogleAuthErrorCode): NextResponse {
  return finish(request, `${mode === "link" ? "/me/security" : "/login"}?error=${code}`);
}

/** Google redirects here after the user chooses an account. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const saved = parseState(request.cookies.get(GOOGLE_OAUTH_COOKIE)?.value);
  const mode: GoogleAuthMode = saved?.mode ?? "login";

  if (params.get("error")) {
    return fail(request, mode, params.get("error") === "access_denied" ? "google_cancelled" : "google_failed");
  }
  if (!saved || !params.get("state") || params.get("state") !== saved.state) {
    return fail(request, mode, "google_state");
  }
  const code = params.get("code");
  if (!code) return fail(request, mode, "google_failed");

  try {
    const profile = await exchangeCodeForProfile(code, request.nextUrl.origin, saved);
    const owner = await prisma.user.findUnique({
      where: { googleId: profile.sub },
      select: { id: true, email: true, name: true, role: true, isActive: true },
    });

    // Link Google to the account that is signed in now.
    if (saved.mode === "link") {
      const session = await auth();
      if (!session) return finish(request, "/login?returnUrl=%2Fme%2Fsecurity");
      if (owner && owner.id !== session.user.id) return fail(request, "link", "google_already_linked");

      if (!owner) {
        const current = await prisma.user.findUnique({ where: { id: session.user.id }, select: { avatarUrl: true } });
        await prisma.user.update({
          where: { id: session.user.id },
          data: { googleId: profile.sub, ...(current?.avatarUrl ? {} : { avatarUrl: profile.picture }) },
        });
        await logAudit({
          userId: session.user.id,
          action: "GOOGLE_LINKED",
          entity: "User",
          entityId: session.user.id,
        });
      }
      return finish(request, "/me/security?google=linked");
    }

    let user = owner;
    if (user && !user.isActive) return fail(request, "login", "google_account_disabled");

    if (!user) {
      // An existing password account is never merged automatically: whoever
      // registered that email first may not be the owner of the Google account.
      const emailTaken = await prisma.user.findFirst({
        where: { email: { equals: profile.email, mode: "insensitive" } },
        select: { id: true },
      });
      if (emailTaken) return fail(request, "login", "google_email_exists");

      user = await prisma.user.create({
        data: {
          email: profile.email,
          name: profile.name,
          avatarUrl: profile.picture,
          googleId: profile.sub,
          emailVerified: new Date(),
          passwordHash: null,
          role: Role.USER,
          isActive: true,
        },
        select: { id: true, email: true, name: true, role: true, isActive: true },
      });
      await logAudit({ userId: user.id, action: "GOOGLE_SIGNUP", entity: "User", entityId: user.id });
    } else {
      await logAudit({ userId: user.id, action: "GOOGLE_LOGIN", entity: "User", entityId: user.id });
    }

    const token = await signSessionToken({ id: user.id, email: user.email, name: user.name, role: user.role });
    await recordLogin(user.id, "google");
    const response = finish(request, saved.next);
    response.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions());
    return response;
  } catch (error) {
    if (error instanceof GoogleAuthError) return fail(request, mode, error.code);
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      // The same Google account or email was created by a parallel request.
      return fail(request, mode, "google_failed");
    }
    console.error("[auth] Google sign-in failed:", error);
    return fail(request, mode, "google_failed");
  }
}
