// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import {
  GoogleAuthError,
  createAuthorization,
  exchangeCodeForProfile,
  parseState,
  serializeState,
  type GoogleOAuthState,
} from "@/lib/google-oauth";

const ORIGIN = "https://readtoimprove.example";

async function sha256Base64Url(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Buffer.from(digest).toString("base64url");
}

describe("createAuthorization", () => {
  beforeEach(() => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "client-123.apps.googleusercontent.com");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("builds a PKCE authorization URL whose state and nonce match the saved state", async () => {
    const { url, state } = await createAuthorization(ORIGIN, "login", "/articles?page=2");
    const params = new URL(url).searchParams;

    expect(url.startsWith("https://accounts.google.com/o/oauth2/v2/auth?")).toBe(true);
    expect(params.get("client_id")).toBe("client-123.apps.googleusercontent.com");
    expect(params.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/google/callback`);
    expect(params.get("scope")).toBe("openid email profile");
    expect(params.get("state")).toBe(state.state);
    expect(params.get("nonce")).toBe(state.nonce);
    expect(params.get("code_challenge_method")).toBe("S256");
    expect(params.get("code_challenge")).toBe(await sha256Base64Url(state.verifier));
    expect(state.next).toBe("/articles?page=2");
  });

  it("never keeps an external return URL", async () => {
    const { state } = await createAuthorization(ORIGIN, "login", "https://evil.example/");
    expect(state.next).toBe("/");
    const link = await createAuthorization(ORIGIN, "link", "//evil.example");
    expect(link.state.next).toBe("/me/security");
  });

  it("refuses to start without credentials", async () => {
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "");
    await expect(createAuthorization(ORIGIN, "login", null)).rejects.toBeInstanceOf(GoogleAuthError);
  });
});

describe("parseState", () => {
  const saved: GoogleOAuthState = { state: "s", verifier: "v", nonce: "n", mode: "login", next: "/me" };

  it("round-trips a saved state", () => {
    expect(parseState(serializeState(saved))).toEqual(saved);
  });

  it("rejects missing or malformed cookies and sanitises a tampered return URL", () => {
    expect(parseState(undefined)).toBeNull();
    expect(parseState("not-base64-json")).toBeNull();
    expect(parseState(serializeState({ ...saved, mode: "admin" as never }))).toBeNull();
    expect(parseState(serializeState({ ...saved, next: "https://evil.example" }))?.next).toBe("/");
  });
});

describe("exchangeCodeForProfile", () => {
  const saved: GoogleOAuthState = { state: "s", verifier: "verifier", nonce: "nonce-1", mode: "login", next: "/" };
  let keySet: ReturnType<typeof createLocalJWKSet>;
  let privateKey: CryptoKey;

  beforeEach(async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "client-123");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey as CryptoKey;
    const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256" };
    keySet = createLocalJWKSet({ keys: [jwk] });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function idToken(claims: Record<string, unknown>, audience = "client-123") {
    return new SignJWT({ email: "Learner@Gmail.com", email_verified: true, name: "Lan Anh", nonce: "nonce-1", ...claims })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setSubject("google-sub-1")
      .setIssuer("https://accounts.google.com")
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
  }

  function mockTokenEndpoint(body: unknown, ok = true) {
    const fetchMock = vi.fn().mockResolvedValue({ ok, status: ok ? 200 : 400, json: async () => body });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("sends the PKCE verifier and returns the verified profile", async () => {
    const fetchMock = mockTokenEndpoint({ id_token: await idToken({ picture: "https://lh3.example/p.png" }) });

    const profile = await exchangeCodeForProfile("code-1", ORIGIN, saved, keySet);

    const body = fetchMock.mock.calls[0][1].body as URLSearchParams;
    expect(body.get("code_verifier")).toBe("verifier");
    expect(body.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/google/callback`);
    expect(profile).toEqual({
      sub: "google-sub-1",
      email: "learner@gmail.com",
      name: "Lan Anh",
      picture: "https://lh3.example/p.png",
    });
  });

  it("rejects a token issued for another nonce, audience or an unverified email", async () => {
    mockTokenEndpoint({ id_token: await idToken({ nonce: "other" }) });
    await expect(exchangeCodeForProfile("c", ORIGIN, saved, keySet)).rejects.toMatchObject({ code: "google_state" });

    mockTokenEndpoint({ id_token: await idToken({}, "another-client") });
    await expect(exchangeCodeForProfile("c", ORIGIN, saved, keySet)).rejects.toMatchObject({ code: "google_failed" });

    mockTokenEndpoint({ id_token: await idToken({ email_verified: false }) });
    await expect(exchangeCodeForProfile("c", ORIGIN, saved, keySet)).rejects.toMatchObject({
      code: "google_email_unverified",
    });
  });

  it("fails cleanly when Google rejects the code", async () => {
    mockTokenEndpoint({ error: "invalid_grant" }, false);
    await expect(exchangeCodeForProfile("c", ORIGIN, saved, keySet)).rejects.toMatchObject({ code: "google_failed" });
  });
});
