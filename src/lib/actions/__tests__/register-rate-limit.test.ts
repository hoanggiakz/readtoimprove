// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@prisma/client";

const { mockPrisma, mockRateLimit, mockBcrypt, mockSign, mockSetCookie, requestHeaders } =
  vi.hoisted(() => ({
    mockPrisma: { user: { findUnique: vi.fn(), create: vi.fn() } },
    mockRateLimit: vi.fn(),
    mockBcrypt: { compare: vi.fn(), hash: vi.fn().mockResolvedValue("$2a$12$hash") },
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

import { registerAction } from "@/lib/actions/auth";

const BLOCKED_MESSAGE = "Bạn đã gửi quá nhiều yêu cầu đăng ký. Vui lòng thử lại sau ít phút.";

function form(overrides: Record<string, string> = {}) {
  const fd = new FormData();
  const values = {
    name: "New Learner",
    email: "new@example.com",
    password: "Password123",
    confirmPassword: "Password123",
    ...overrides,
  };
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
}

describe("registerAction rate limiting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    requestHeaders.clear();
    requestHeaders.set("x-forwarded-for", "203.0.113.7");
    mockRateLimit.mockResolvedValue({ success: true });
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockPrisma.user.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: "usr-new",
      email: data.email,
      name: data.name,
      role: Role.USER,
    }));
  });

  it("allows 20 registrations per IP per hour", async () => {
    const result = await registerAction(form());

    expect(result.success).toBe(true);
    expect(mockRateLimit).toHaveBeenCalledWith("register:ip:203.0.113.7", 20, 60 * 60);
  });

  it("blocks before validating, hashing or touching the database", async () => {
    mockRateLimit.mockResolvedValue({ success: false });

    const result = await registerAction(form());

    expect(result).toEqual({ success: false, message: BLOCKED_MESSAGE });
    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
    expect(mockBcrypt.hash).not.toHaveBeenCalled();
    expect(mockSetCookie).not.toHaveBeenCalled();
  });

  it("counts invalid submissions too", async () => {
    const result = await registerAction(form({ confirmPassword: "Mismatch999" }));

    expect(result.success).toBe(false);
    expect(mockRateLimit).toHaveBeenCalledTimes(1);
  });

  it("counts attempts with an already registered email, which could be used to probe accounts", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ id: "existing" });

    const result = await registerAction(form());

    expect(result.success).toBe(false);
    expect(mockRateLimit).toHaveBeenCalledTimes(1);
  });

  it("logs blocked attempts with a masked IP only", async () => {
    mockRateLimit.mockResolvedValue({ success: false });

    await registerAction(form());

    const logged = JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(logged).not.toContain("203.0.113.7");
    expect(logged).toContain("203.0.113.xxx");
  });
});
