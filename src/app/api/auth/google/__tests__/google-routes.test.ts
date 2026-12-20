// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const { mockPrisma, mockAuth, mockExchange, mockLogAudit } = vi.hoisted(() => ({
  mockPrisma: {
    user: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  },
  mockAuth: vi.fn(),
  mockExchange: vi.fn(),
  mockLogAudit: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/security", () => ({ logAudit: mockLogAudit }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: vi.fn().mockResolvedValue({ success: true }) }));
vi.mock("@/lib/auth", () => ({
  SESSION_COOKIE_NAME: "readtoimprove_session",
  auth: mockAuth,
  signSessionToken: vi.fn().mockResolvedValue("signed-session-token"),
  sessionCookieOptions: () => ({ httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 }),
}));
vi.mock("@/lib/google-oauth", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/google-oauth")>()),
  exchangeCodeForProfile: mockExchange,
}));

import { GET as start } from "@/app/api/auth/google/route";
import { GET as callback } from "@/app/api/auth/google/callback/route";
import { GOOGLE_OAUTH_COOKIE, serializeState, type GoogleOAuthState } from "@/lib/google-oauth";

const ORIGIN = "http://localhost:3000";
const profile = { sub: "google-sub-1", email: "lan@gmail.com", name: "Lan Anh", picture: "https://lh3.example/p.png" };
const learner = { id: "user-1", email: "lan@gmail.com", name: "Lan Anh", role: "USER", isActive: true };

function callbackRequest(saved: Partial<GoogleOAuthState> | null, query = "code=abc&state=state-1") {
  const request = new NextRequest(`${ORIGIN}/api/auth/google/callback?${query}`);
  if (saved) {
    const full: GoogleOAuthState = { state: "state-1", verifier: "v", nonce: "n", mode: "login", next: "/articles", ...saved };
    request.cookies.set(GOOGLE_OAUTH_COOKIE, serializeState(full));
  }
  return request;
}

const location = (res: Response) => {
  const url = new URL(res.headers.get("location")!);
  return url.pathname + url.search;
};
const sessionCookie = (res: Response) =>
  (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith("readtoimprove_session="));

describe("GET /api/auth/google", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("GOOGLE_CLIENT_ID", "client-123");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("redirects to Google and stores the OAuth state in an HTTP-only cookie", async () => {
    const res = await start(new NextRequest(`${ORIGIN}/api/auth/google?mode=login&next=%2Fword-bank`));

    expect(res.headers.get("location")).toMatch(/^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith(`${GOOGLE_OAUTH_COOKIE}=`))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\/api\/auth\/google/);
  });

  it("sends the user back with a message when Google sign-in is not configured", async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "");
    const res = await start(new NextRequest(`${ORIGIN}/api/auth/google`));
    expect(location(res)).toBe("/login?error=google_not_configured");
  });

  it("asks for a password login before linking", async () => {
    mockAuth.mockResolvedValue(null);
    const res = await start(new NextRequest(`${ORIGIN}/api/auth/google?mode=link`));
    expect(location(res)).toBe("/login?returnUrl=%2Fme%2Fsecurity");
  });
});

describe("GET /api/auth/google/callback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExchange.mockResolvedValue(profile);
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockPrisma.user.findFirst.mockResolvedValue(null);
    mockPrisma.user.create.mockResolvedValue(learner);
  });

  it("rejects a state that does not match the cookie", async () => {
    const res = await callback(callbackRequest({ state: "other" }));
    expect(location(res)).toBe("/login?error=google_state");
    expect(mockExchange).not.toHaveBeenCalled();
  });

  it("rejects a callback without the state cookie", async () => {
    const res = await callback(callbackRequest(null));
    expect(location(res)).toBe("/login?error=google_state");
  });

  it("reports a cancelled consent screen", async () => {
    const res = await callback(callbackRequest({}, "error=access_denied&state=state-1"));
    expect(location(res)).toBe("/login?error=google_cancelled");
  });

  it("creates a password-less account for a new Google user and signs them in", async () => {
    const res = await callback(callbackRequest({}));

    expect(mockPrisma.user.create.mock.calls[0][0].data).toMatchObject({
      email: "lan@gmail.com",
      googleId: "google-sub-1",
      passwordHash: null,
      role: "USER",
    });
    expect(location(res)).toBe("/articles");
    expect(sessionCookie(res)).toContain("signed-session-token");
    expect(res.headers.getSetCookie().some((c) => c.startsWith(`${GOOGLE_OAUTH_COOKIE}=;`))).toBe(true);
    expect(mockLogAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "GOOGLE_SIGNUP" }));
  });

  it("signs in a user who already linked this Google account", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(learner);
    const res = await callback(callbackRequest({}));
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
    expect(sessionCookie(res)).toBeDefined();
    expect(mockLogAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "GOOGLE_LOGIN" }));
  });

  it("does not sign in a deactivated account", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ ...learner, isActive: false });
    const res = await callback(callbackRequest({}));
    expect(location(res)).toBe("/login?error=google_account_disabled");
    expect(sessionCookie(res)).toBeUndefined();
  });

  it("never merges into an existing password account with the same email", async () => {
    mockPrisma.user.findFirst.mockResolvedValue({ id: "user-pw" });
    const res = await callback(callbackRequest({}));

    expect(mockPrisma.user.findFirst.mock.calls[0][0].where.email).toEqual({ equals: "lan@gmail.com", mode: "insensitive" });
    expect(location(res)).toBe("/login?error=google_email_exists");
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
    expect(sessionCookie(res)).toBeUndefined();
  });

  it("links Google to the signed-in account", async () => {
    mockAuth.mockResolvedValue({ user: { id: "user-pw" } });
    mockPrisma.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ avatarUrl: null });

    const res = await callback(callbackRequest({ mode: "link", next: "/me/security" }));

    expect(mockPrisma.user.update).toHaveBeenCalledWith({
      where: { id: "user-pw" },
      data: { googleId: "google-sub-1", avatarUrl: profile.picture },
    });
    expect(location(res)).toBe("/me/security?google=linked");
  });

  it("refuses to link a Google account that belongs to another user", async () => {
    mockAuth.mockResolvedValue({ user: { id: "user-pw" } });
    mockPrisma.user.findUnique.mockResolvedValue({ ...learner, id: "someone-else" });

    const res = await callback(callbackRequest({ mode: "link" }));

    expect(location(res)).toBe("/me/security?error=google_already_linked");
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });
});
