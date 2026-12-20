import { jwtVerify } from "jose";
import { resolveAuthSecret } from "@/lib/auth-secret";

type SecretEnv = { AUTH_SECRET?: string; NODE_ENV?: string };

/**
 * Edge-safe first gate for the admin console, used by the middleware.
 *
 * True only for a session token with a valid signature, not expired, whose
 * `role` claim is ADMIN. It cannot see the database, so a token issued before
 * a demotion, a deactivation or a password change still passes here; the
 * admin layout and every admin Server Action re-check all of that with
 * `requireAdmin()`. Any failure, including a misconfigured AUTH_SECRET,
 * returns false so the console stays hidden (fail closed).
 */
export async function isAdminSessionToken(
  token: string | undefined,
  env: SecretEnv = process.env
): Promise<boolean> {
  if (!token) return false;
  try {
    const key = new TextEncoder().encode(resolveAuthSecret(env));
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    return payload.role === "ADMIN" && typeof payload.sub === "string" && payload.sub.length > 0;
  } catch {
    return false;
  }
}
