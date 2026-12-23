import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { isKnownInsecureSecret } from "@/lib/auth-secret";

export const MIN_CRON_SECRET_LENGTH = 32;

/**
 * Returns CRON_SECRET only if it is strong enough to trust; a missing, short
 * or placeholder value (e.g. copied from .env.production.example) counts as
 * not configured.
 */
export function getCronSecret(): string | null {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || secret.length < MIN_CRON_SECRET_LENGTH || isKnownInsecureSecret(secret)) {
    return null;
  }
  return secret;
}

/**
 * Vercel Cron, and the GitHub workflow that calls the cron routes, send
 * `Authorization: Bearer <CRON_SECRET>`. Compared in constant time.
 */
export function isCronAuthorized(request: NextRequest, secret: string): boolean {
  return hasBearerToken(request, secret);
}

/** Whether the request carries `Authorization: Bearer <secret>`, compared in constant time. */
export function hasBearerToken(request: NextRequest, secret: string): boolean {
  const header = request.headers.get("authorization") ?? "";
  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(header);
  if (received.length !== expected.length) return false;
  return timingSafeEqual(received, expected);
}
