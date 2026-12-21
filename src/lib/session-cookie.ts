/**
 * Name of the session cookie. Kept in its own dependency-free module so the
 * The proxy (src/proxy.ts) can read it without importing `@/lib/auth`, which pulls in
 * Prisma and `next/headers`.
 */
export const SESSION_COOKIE_NAME = "readtoimprove_session";
