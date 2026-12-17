// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@prisma/client";

const { mockPrisma, mockAuth, mockSign, mockSetCookie, mockRateLimit, mockLogAudit, mockBcrypt } =
  vi.hoisted(() => ({
    mockPrisma: {
      user: {
        findUnique: vi.fn(),
        update: vi.fn().mockResolvedValue({}),
      },
    },
    mockAuth: vi.fn(),
    mockSign: vi.fn().mockResolvedValue("new-session-token"),
    mockSetCookie: vi.fn().mockResolvedValue(undefined),
    mockRateLimit: vi.fn(),
    mockLogAudit: vi.fn().mockResolvedValue(undefined),
    mockBcrypt: {
      compare: vi.fn(),
      hash: vi.fn().mockResolvedValue("$2a$12$newhash"),
    },
  }));

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/auth", () => ({
  auth: mockAuth,
  signSessionToken: mockSign,
  setSessionCookie: mockSetCookie,
  clearSessionCookie: vi.fn(),
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mockRateLimit }));
vi.mock("@/lib/security", () => ({ logAudit: mockLogAudit }));
vi.mock("bcryptjs", () => mockBcrypt);

import { changePasswordAction } from "@/lib/actions/auth";

const sessionUser = { id: "usr-1", email: "learner@example.com", name: "Learner", role: Role.USER };
const dbUser = { ...sessionUser, isActive: true, passwordHash: "$2a$12$oldhash" };

function form(values: Partial<Record<"currentPassword" | "newPassword" | "confirmNewPassword", string>>) {
  const fd = new FormData();
  const merged = {
    currentPassword: "OldPassword1",
    newPassword: "NewPassword2",
    confirmNewPassword: "NewPassword2",
    ...values,
  };
  for (const [k, v] of Object.entries(merged)) fd.set(k, v);
  return fd;
}

describe("changePasswordAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth.mockResolvedValue({ user: sessionUser });
    mockRateLimit.mockResolvedValue({ success: true });
    mockPrisma.user.findUnique.mockResolvedValue(dbUser);
    mockBcrypt.compare.mockResolvedValue(true);
  });

  it("rejects an unauthenticated request without touching the database", async () => {
    mockAuth.mockResolvedValue(null);

    const result = await changePasswordAction(form({}));

    expect(result.success).toBe(false);
    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it("is rate limited per user at 5 attempts per minute", async () => {
    mockRateLimit.mockResolvedValue({ success: false });

    const result = await changePasswordAction(form({}));

    expect(mockRateLimit).toHaveBeenCalledWith("change-password:usr-1", 5);
    expect(result.success).toBe(false);
    expect(mockBcrypt.compare).not.toHaveBeenCalled();
  });

  it("returns field errors for invalid input", async () => {
    const result = await changePasswordAction(form({ confirmNewPassword: "Mismatch9" }));

    expect(result.success).toBe(false);
    expect(result.errors?.confirmNewPassword).toBeDefined();
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it("rejects a wrong current password and audits the failure", async () => {
    mockBcrypt.compare.mockResolvedValue(false);

    const result = await changePasswordAction(form({}));

    expect(result.success).toBe(false);
    expect(result.errors?.currentPassword).toEqual(["Mật khẩu hiện tại không chính xác"]);
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "PASSWORD_CHANGE_FAILED", entityId: "usr-1" })
    );
  });

  it("rejects a deactivated account", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ ...dbUser, isActive: false });

    const result = await changePasswordAction(form({}));

    expect(result.success).toBe(false);
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it("stores a bcrypt hash and passwordChangedAt, audits, and re-issues the session", async () => {
    const before = Date.now();

    const result = await changePasswordAction(form({}));

    expect(result.success).toBe(true);
    expect(mockBcrypt.compare).toHaveBeenCalledWith("OldPassword1", "$2a$12$oldhash");
    expect(mockBcrypt.hash).toHaveBeenCalledWith("NewPassword2", 12);

    const update = mockPrisma.user.update.mock.calls[0][0];
    expect(update.where).toEqual({ id: "usr-1" });
    expect(update.data.passwordHash).toBe("$2a$12$newhash");
    expect(update.data.passwordChangedAt).toBeInstanceOf(Date);
    expect(update.data.passwordChangedAt.getTime()).toBeGreaterThanOrEqual(before);

    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "PASSWORD_CHANGED", entityId: "usr-1" })
    );
    expect(mockSign).toHaveBeenCalledWith(sessionUser);
    expect(mockSetCookie).toHaveBeenCalledWith("new-session-token");

    // The new session must be signed after passwordChangedAt is stored.
    expect(mockSign.mock.invocationCallOrder[0]).toBeGreaterThan(
      mockPrisma.user.update.mock.invocationCallOrder[0]
    );
  });

  it("never returns or logs the password values", async () => {
    const result = await changePasswordAction(form({}));
    const logged = JSON.stringify(mockLogAudit.mock.calls);

    expect(JSON.stringify(result)).not.toContain("NewPassword2");
    expect(logged).not.toContain("NewPassword2");
    expect(logged).not.toContain("OldPassword1");
  });
});
