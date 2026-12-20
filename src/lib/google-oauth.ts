/**
 * Sign in with Google (OpenID Connect, authorization code flow with PKCE).
 *
 * Flow: /api/auth/google stores state, a PKCE verifier and a nonce in a
 * short-lived HTTP-only cookie and redirects to Google. Google sends the user
 * back to /api/auth/google/callback, which checks the state, exchanges the
 * code for an ID token and verifies its signature, issuer, audience and nonce.
 */
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { sanitizeReturnUrl } from "@/lib/url-utils";
import type { GoogleAuthErrorCode } from "@/lib/google-oauth-messages";

export { GOOGLE_ERROR_MESSAGES, isGoogleErrorCode, type GoogleAuthErrorCode } from "@/lib/google-oauth-messages";

const AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const JWKS_URI = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

export const GOOGLE_OAUTH_COOKIE = "readtoimprove_google_oauth";
export const GOOGLE_OAUTH_COOKIE_MAX_AGE = 10 * 60;
export const GOOGLE_CALLBACK_PATH = "/api/auth/google/callback";

export type GoogleAuthMode = "login" | "link";

export class GoogleAuthError extends Error {
  constructor(public readonly code: GoogleAuthErrorCode) {
    super(code);
  }
}

export function isGoogleAuthConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

function credentials() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new GoogleAuthError("google_not_configured");
  return { clientId, clientSecret };
}

function randomToken(bytes = 32): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url");
}

async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return Buffer.from(digest).toString("base64url");
}

export interface GoogleOAuthState {
  state: string;
  verifier: string;
  nonce: string;
  mode: GoogleAuthMode;
  next: string;
}

export function serializeState(value: GoogleOAuthState): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function parseState(raw: string | undefined): GoogleOAuthState | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (
      typeof value?.state === "string" &&
      typeof value.verifier === "string" &&
      typeof value.nonce === "string" &&
      (value.mode === "login" || value.mode === "link") &&
      typeof value.next === "string"
    ) {
      return { ...value, next: sanitizeReturnUrl(value.next, "/") };
    }
  } catch {
    // fall through
  }
  return null;
}

export function redirectUri(origin: string): string {
  return `${origin}${GOOGLE_CALLBACK_PATH}`;
}

/** Builds the Google consent URL and the state to remember in a cookie. */
export async function createAuthorization(
  origin: string,
  mode: GoogleAuthMode,
  next: string | null
): Promise<{ url: string; state: GoogleOAuthState }> {
  const { clientId } = credentials();
  const state: GoogleOAuthState = {
    state: randomToken(),
    verifier: randomToken(48),
    nonce: randomToken(),
    mode,
    next: sanitizeReturnUrl(next, mode === "link" ? "/me/security" : "/"),
  };

  const url = new URL(AUTHORIZATION_ENDPOINT);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(origin),
    response_type: "code",
    scope: "openid email profile",
    state: state.state,
    nonce: state.nonce,
    code_challenge: await pkceChallenge(state.verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();

  return { url: url.toString(), state };
}

export interface GoogleProfile {
  sub: string;
  email: string;
  name: string;
  picture: string | null;
}

let jwks: JWTVerifyGetKey | null = null;

/** Exchanges the authorization code and returns the verified Google profile. */
export async function exchangeCodeForProfile(
  code: string,
  origin: string,
  saved: GoogleOAuthState,
  keySet: JWTVerifyGetKey = (jwks ??= createRemoteJWKSet(new URL(JWKS_URI)))
): Promise<GoogleProfile> {
  const { clientId, clientSecret } = credentials();

  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri(origin),
      grant_type: "authorization_code",
      code_verifier: saved.verifier,
    }),
    cache: "no-store",
  });
  if (!response.ok) {
    console.error(`[auth] Google token exchange failed with HTTP ${response.status}`);
    throw new GoogleAuthError("google_failed");
  }

  const body = (await response.json()) as { id_token?: unknown };
  if (typeof body.id_token !== "string") throw new GoogleAuthError("google_failed");

  let claims;
  try {
    ({ payload: claims } = await jwtVerify(body.id_token, keySet, {
      issuer: ISSUERS,
      audience: clientId,
    }));
  } catch (error) {
    console.error("[auth] Google ID token verification failed:", error);
    throw new GoogleAuthError("google_failed");
  }

  if (claims.nonce !== saved.nonce) throw new GoogleAuthError("google_state");
  if (typeof claims.sub !== "string" || typeof claims.email !== "string") {
    throw new GoogleAuthError("google_failed");
  }
  if (claims.email_verified !== true) throw new GoogleAuthError("google_email_unverified");

  const email = claims.email.trim().toLowerCase();
  const name = typeof claims.name === "string" && claims.name.trim() ? claims.name.trim() : email.split("@")[0];
  return {
    sub: claims.sub,
    email,
    name: name.slice(0, 100),
    picture: typeof claims.picture === "string" ? claims.picture : null,
  };
}
