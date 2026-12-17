export const MIN_AUTH_SECRET_LENGTH = 32;

/**
 * Used only outside production when AUTH_SECRET is unset, so local dev and
 * tests work out of the box. Rejected in production like any other known value.
 */
const DEV_FALLBACK_SECRET = "dev-only-insecure-auth-secret-do-not-use-in-production";

/**
 * Publicly known values (old hard-coded default, documented examples) that
 * must never sign production sessions.
 */
const KNOWN_INSECURE_SECRETS = new Set([
  DEV_FALLBACK_SECRET,
  "default-insecure-secret-minimum-32-chars-key-2026!",
  "replace-with-a-cryptographically-secure-secret-32-chars-min",
  "chuoi_bi_mat_ngau_nhien_toi_thieu_32_ky_tu_12345",
]);

export class AuthSecretError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthSecretError";
  }
}

let warnedAboutDevFallback = false;

/**
 * Returns the secret used to sign session JWTs.
 *
 * Production (NODE_ENV === "production", which includes Vercel Preview):
 * throws unless AUTH_SECRET is set, at least 32 characters long and not a
 * known placeholder. Elsewhere: falls back to a dev-only secret with a warning.
 */
export function resolveAuthSecret(
  env: { AUTH_SECRET?: string; NODE_ENV?: string } = process.env
): string {
  const secret = env.AUTH_SECRET?.trim();
  const isProduction = env.NODE_ENV === "production";

  if (!isProduction) {
    if (secret) return secret;
    if (!warnedAboutDevFallback) {
      warnedAboutDevFallback = true;
      console.warn(
        "[auth] AUTH_SECRET is not set; using an insecure development-only secret. " +
          "Set AUTH_SECRET in .env.local."
      );
    }
    return DEV_FALLBACK_SECRET;
  }

  if (!secret) {
    throw new AuthSecretError("AUTH_SECRET must be set in production.");
  }
  if (secret.length < MIN_AUTH_SECRET_LENGTH) {
    throw new AuthSecretError(
      `AUTH_SECRET must be at least ${MIN_AUTH_SECRET_LENGTH} characters in production.`
    );
  }
  if (KNOWN_INSECURE_SECRETS.has(secret) || /^replace[_-]with/i.test(secret)) {
    throw new AuthSecretError(
      "AUTH_SECRET is a known placeholder value; generate a random secret for production."
    );
  }
  return secret;
}
