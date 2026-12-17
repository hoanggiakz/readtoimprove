// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@prisma/client";

const { mockPrisma, mockRateLimit, mockBcrypt, mockSign, mockSetCookie, requestHeaders } =
  vi.hoisted(() => ({
    mockPrisma: { user: { findUnique: vi.fn() } },
    mockRateLimit: vi.fn(),
    mockBcrypt: { compare: vi.fn(), hash: vi.fn() },
    mockSign: vi.fn().mockResolvedValue("session-token"),
    mockSetCookie: vi.fn().mockResolvedValue(undefined),
    requestHeaders: new Map<string, string>(),
  }));

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mockRateLimit }));
vi.mock("bcryptjs", () => mockBcrypt);
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(),
  signSessionToken: mockSign,
  setSessionCookie: mockSetCookie,
  clearSessionCookie: vi.fn(),
}));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => requestHeaders.get(name) ?? null }),
}));

import { loginAction } from "@/lib/actions/auth";
import { DUMMY_PASSWORD_HASH } from "@/lib/password";

const WINDOW = 15 * 60;
const BLOCKED_MESSAGE = "Bạn đã đăng nhập quá nhiều lần. Vui lòng thử lại sau 15 phút.";

const dbUser = {
  id: "usr-1",
  email: "learner@example.com",
  name: "Learner",
  role: Role.USER,
  isActive: true,
  passwordHash: "$2a$12$hash",
};

function form(email = "Learner@Example.com", password = "Learner2026!Password") {
  const fd = new FormData();
  fd.set("email", email);
  fd.set("password", password);
  return fd;
}

/** Makes the rateLimit call whose key starts with `prefix` fail. */
function blockKey(prefix: string) {
  mockRateLimit.mockImplementation(async (key: string) => ({ success: !key.startsWith(prefix) }));
}

describe("loginAction rate limiting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    requestHeaders.clear();
    requestHeaders.set("x-forwarded-for", "203.0.113.7, 10.0.0.1");
    mockRateLimit.mockResolvedValue({ success: true });
    mockPrisma.user.findUnique.mockResolvedValue(dbUser);
    mockBcrypt.compare.mockResolvedValue(true);
  });

  it("checks per-IP, per-IP+email and per-email limits over a 15-minute window", async () => {
    const result = await loginAction(form());

    expect(result.success).toBe(true);
    expect(mockRateLimit).toHaveBeenCalledWith("login:ip:203.0.113.7", 50, WINDOW);
    expect(mockRateLimit).toHaveBeenCalledWith(
      "login:ip-email:203.0.113.7:learner@example.com",
      5,
      WINDOW
    );
    expect(mockRateLimit).toHaveBeenCalledWith("login:email:learner@example.com", 20, WINDOW);
  });

  it("uses the first x-forwarded-for entry, then x-real-ip", async () => {
    requestHeaders.clear();
    requestHeaders.set("x-real-ip", "198.51.100.4");

    await loginAction(form());

    expect(mockRateLimit).toHaveBeenCalledWith("login:ip:198.51.100.4", 50, WINDOW);
  });

  it("normalizes email case so 'A@x' and 'a@x' share one counter", async () => {
    await loginAction(form("LEARNER@EXAMPLE.COM"));

    expect(mockRateLimit).toHaveBeenCalledWith("login:email:learner@example.com", 20, WINDOW);
  });

  it.each([
    ["per IP", "login:ip:"],
    ["per IP + email", "login:ip-email:"],
    ["per email", "login:email:"],
  ])("blocks %s before looking up the user or checking the password", async (_label, prefix) => {
    blockKey(prefix);

    const result = await loginAction(form());

    expect(result).toEqual({ success: false, message: BLOCKED_MESSAGE });
    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
    expect(mockBcrypt.compare).not.toHaveBeenCalled();
    expect(mockSetCookie).not.toHaveBeenCalled();
  });

  it("returns the same blocked response for unknown and existing emails", async () => {
    blockKey("login:email:");

    mockPrisma.user.findUnique.mockResolvedValue(null);
    const unknown = await loginAction(form("nobody@example.com"));
    mockPrisma.user.findUnique.mockResolvedValue(dbUser);
    const existing = await loginAction(form());

    expect(unknown).toEqual(existing);
  });

  it("does not count the per-email limit when the IP+email pair is already blocked", async () => {
    blockKey("login:ip-email:");

    await loginAction(form());

    const keys = mockRateLimit.mock.calls.map((c) => c[0]);
    expect(keys.some((k: string) => k.startsWith("login:email:"))).toBe(false);
  });

  it("logs blocked attempts with masked email and IP only", async () => {
    blockKey("login:ip-email:");

    await loginAction(form());

    const logged = JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(logged).not.toContain("learner@example.com");
    expect(logged).not.toContain("203.0.113.7");
    expect(logged).toContain("203.0.113.xxx");
  });

  it("still reports wrong credentials normally when under the limits", async () => {
    mockBcrypt.compare.mockResolvedValue(false);

    const result = await loginAction(form());

    expect(result).toEqual({ success: false, message: "Email hoặc mật khẩu không chính xác." });
    expect(mockSetCookie).not.toHaveBeenCalled();
  });
});

describe("loginAction does not reveal whether an account exists", () => {
  const WRONG = { success: false, message: "Email hoặc mật khẩu không chính xác." };

  beforeEach(() => {
    vi.clearAllMocks();
    requestHeaders.clear();
    mockRateLimit.mockResolvedValue({ success: true });
  });

  it("runs one bcrypt comparison against the dummy hash for an unknown email", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockBcrypt.compare.mockResolvedValue(false);

    const result = await loginAction(form("nobody@example.com"));

    expect(result).toEqual(WRONG);
    expect(mockBcrypt.compare).toHaveBeenCalledTimes(1);
    expect(mockBcrypt.compare).toHaveBeenCalledWith("Learner2026!Password", DUMMY_PASSWORD_HASH);
  });

  it("runs one bcrypt comparison against the dummy hash for a deactivated account", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ ...dbUser, isActive: false });
    mockBcrypt.compare.mockResolvedValue(false);

    const result = await loginAction(form());

    expect(result).toEqual(WRONG);
    expect(mockBcrypt.compare).toHaveBeenCalledTimes(1);
    expect(mockBcrypt.compare).toHaveBeenCalledWith("Learner2026!Password", DUMMY_PASSWORD_HASH);
  });

  it("never signs in a deactivated account, even if the comparison were to succeed", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ ...dbUser, isActive: false });
    mockBcrypt.compare.mockResolvedValue(true);

    const result = await loginAction(form());

    expect(result).toEqual(WRONG);
    expect(mockSetCookie).not.toHaveBeenCalled();
  });

  it("compares against the real hash for an active account", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(dbUser);
    mockBcrypt.compare.mockResolvedValue(false);

    const result = await loginAction(form());

    expect(result).toEqual(WRONG);
    expect(mockBcrypt.compare).toHaveBeenCalledTimes(1);
    expect(mockBcrypt.compare).toHaveBeenCalledWith("Learner2026!Password", dbUser.passwordHash);
  });
});
