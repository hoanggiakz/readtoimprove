import { cache } from "react";
import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AuthSecretError, resolveAuthSecret } from "@/lib/auth-secret";
import { SESSION_COOKIE_NAME } from "@/lib/session-cookie";

export { SESSION_COOKIE_NAME };
const SESSION_DURATION_SECONDS = 7 * 24 * 60 * 60; // 7 days

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface Session {
  user: SessionUser;
}

interface JWTPayload {
  sub: string;
  email: string;
  name: string;
  role: Role;
  [key: string]: unknown;
}

function getSecretKey(): Uint8Array {
  return new TextEncoder().encode(resolveAuthSecret());
}

/**
 * Signs a cryptographic JWT session token with HMAC-SHA256.
 */
export async function signSessionToken(payload: SessionUser): Promise<string> {
  const secretKey = getSecretKey();
  return new SignJWT({
    sub: payload.id,
    email: payload.email,
    name: payload.name,
    role: payload.role,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(secretKey);
}

/**
 * Verifies and decodes a cryptographic JWT session token.
 */
export async function verifySessionToken(token: string): Promise<JWTPayload | null> {
  // Resolved outside the try so a misconfigured secret surfaces as an error
  // instead of silently treating every session as invalid.
  const secretKey = getSecretKey();
  try {
    const { payload } = await jwtVerify(token, secretKey);
    return payload as unknown as JWTPayload;
  } catch {
    return null;
  }
}

/**
 * True when a session token predates the user's last password change, so a
 * password change logs out every session issued before it.
 *
 * JWT `iat` has one-second resolution, so the comparison is done in whole
 * seconds: the fresh token issued right after the change (same second) stays
 * valid. A token that lacks `iat` is treated as stale once a change exists.
 */
export function isIssuedBeforePasswordChange(
  iat: unknown,
  passwordChangedAt: Date | null | undefined
): boolean {
  if (!passwordChangedAt) return false;
  if (typeof iat !== "number") return true;
  return iat < Math.floor(passwordChangedAt.getTime() / 1000);
}

/** Options of the session cookie, shared with route handlers that set it on a response. */
export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: SESSION_DURATION_SECONDS,
  };
}

/**
 * Sets the secure HTTP-only session cookie.
 */
export async function setSessionCookie(token: string): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, sessionCookieOptions());
}

/**
 * Clears the session cookie upon logout.
 */
export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
}

/**
 * Central session resolver for Server Components, Server Actions, and Route Handlers.
 * Verifies the signed cookie and queries PostgreSQL to ensure user account is active.
 * Memoized per request with React `cache`, so a page and its layout that both
 * ask for the session share one database lookup.
 */
export const auth = cache(async function auth(): Promise<Session | null> {
  try {
    const cookieStore = await cookies();
    const sessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;

    if (!sessionToken) {
      return null;
    }

    const payload = await verifySessionToken(sessionToken);
    if (!payload || !payload.sub) {
      return null;
    }

    // Real-time verification of user status and role against PostgreSQL
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        passwordChangedAt: true,
      },
    });

    if (!user || !user.isActive) {
      return null;
    }

    if (isIssuedBeforePasswordChange(payload.iat, user.passwordChangedAt)) {
      return null;
    }

    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    };
  } catch (error) {
    // Misconfiguration must fail loudly, not look like "logged out".
    if (error instanceof AuthSecretError) throw error;
    return null;
  }
});
