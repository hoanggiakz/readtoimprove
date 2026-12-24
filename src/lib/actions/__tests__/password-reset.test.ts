// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

const { mockPrisma, mockTx, mockAfter, afterTasks, mockSendMail, mockRateLimit, mockLogAudit, mockBcrypt } = vi.hoisted(() => {
  const mockTx = {
    passwordResetToken: { updateMany: vi.fn(), deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    user: { update: vi.fn().mockResolvedValue({}) },
  };
  const afterTasks: Array<() => Promise<void> | void> = [];
  return {
    mockTx,
    afterTasks,
    mockAfter: vi.fn((task: () => Promise<void> | void) => {
      afterTasks.push(task);
    }),
    mockPrisma: {
      user: { findUnique: vi.fn() },
      passwordResetToken: {
        deleteMany: vi.fn().mockReturnValue("delete-op"),
        create: vi.fn().mockReturnValue("create-op"),
        findUnique: vi.fn(),
      },
      $transaction: vi.fn(async (arg: unknown) =>
        typeof arg === "function" ? (arg as (tx: typeof mockTx) => unknown)(mockTx) : arg
      ),
    },
    mockSendMail: vi.fn().mockResolvedValue(undefined),
    mockRateLimit: vi.fn(),
    mockLogAudit: vi.fn().mockResolvedValue(undefined),
    mockBcrypt: { hash: vi.fn().mockResolvedValue("$2a$12$newhash") },
  };
});

vi.mock("next/server", () => ({ after: mockAfter }));
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/client-ip", () => ({ getClientIp: vi.fn().mockResolvedValue("203.0.113.7") }));
vi.mock("@/lib/mail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mail")>()),
  sendMail: mockSendMail,
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mockRateLimit }));
vi.mock("@/lib/security", () => ({
  logAudit: mockLogAudit,
  maskEmail: (e: string) => `masked:${e.length}`,
  maskIpAddress: () => "masked-ip",
}));
vi.mock("bcryptjs", () => mockBcrypt);

import { requestPasswordResetAction, resetPasswordAction } from "@/lib/actions/password-reset";

function form(values: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
}

async function runAfterTasks() {
  while (afterTasks.length) await afterTasks.shift()!();
}

const activeUser = { id: "usr-1", name: "Lan", email: "lan@example.com", isActive: true };

beforeEach(() => {
  vi.clearAllMocks();
  afterTasks.length = 0;
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://readtoimprove.example");
  vi.stubEnv("SMTP_HOST", "smtp.example.com");
  vi.stubEnv("SMTP_USER", "sender@example.com");
  vi.stubEnv("SMTP_PASS", "secret");
  mockRateLimit.mockResolvedValue({ success: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("requestPasswordResetAction", () => {
  it("says the feature is off when SMTP is not configured, and sends nothing", async () => {
    vi.stubEnv("SMTP_HOST", "");
    const result = await requestPasswordResetAction(form({ email: "lan@example.com" }));
    expect(result.success).toBe(false);
    expect(result.message).toContain("chưa được bật");
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it("answers at once, then stores a hashed token and emails the link", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(activeUser);
    const result = await requestPasswordResetAction(form({ email: "lan@example.com" }));

    expect(result.success).toBe(true);
    expect(result.message).toContain("Nếu email này đã đăng ký");
    // Nothing about the account happens before the answer.
    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();

    await runAfterTasks();
    const { data } = mockPrisma.passwordResetToken.create.mock.calls[0][0];
    expect(data.userId).toBe("usr-1");
    expect(data.expiresAt.getTime() - Date.now()).toBeGreaterThan(29 * 60_000);
    expect(data.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(30 * 60_000);
    // Earlier links of this user, and expired ones, are removed in the same transaction.
    expect(mockPrisma.passwordResetToken.deleteMany.mock.calls[0][0].where.OR[0]).toEqual({ userId: "usr-1" });
    expect(mockPrisma.$transaction).toHaveBeenCalledWith(["delete-op", "create-op"]);

    const mail = mockSendMail.mock.calls[0][0];
    expect(mail.to).toBe("lan@example.com");
    const token = /token=([A-Za-z0-9_-]+)/.exec(mail.text)?.[1];
    expect(token).toBeDefined();
    expect(mail.text).toContain(`https://readtoimprove.example/reset-password?token=${token}`);
    expect(data.tokenHash).toBe(createHash("sha256").update(token!).digest("hex"));
    expect(mockLogAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "PASSWORD_RESET_REQUESTED", userId: "usr-1" }));
  });

  it("gives the same answer for an unknown or deactivated email, and sends nothing", async () => {
    for (const user of [null, { ...activeUser, isActive: false }]) {
      mockPrisma.user.findUnique.mockResolvedValue(user);
      const result = await requestPasswordResetAction(form({ email: "lan@example.com" }));
      expect(result.success).toBe(true);
      expect(result.message).toContain("Nếu email này đã đăng ký");
      await runAfterTasks();
    }
    expect(mockPrisma.passwordResetToken.create).not.toHaveBeenCalled();
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it("limits requests per IP and per email", async () => {
    mockRateLimit.mockResolvedValueOnce({ success: false });
    expect((await requestPasswordResetAction(form({ email: "lan@example.com" }))).message).toContain("quá nhiều");

    mockRateLimit.mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ success: false });
    expect((await requestPasswordResetAction(form({ email: "Lan@Example.com" }))).message).toContain("quá nhiều");
    expect(mockRateLimit).toHaveBeenLastCalledWith("password-reset:email:lan@example.com", 3, 3600);
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it("rejects an invalid email", async () => {
    const result = await requestPasswordResetAction(form({ email: "lan" }));
    expect(result.success).toBe(false);
    expect(result.errors?.email).toBeDefined();
  });

  it("logs a failed email without the address and without throwing", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(activeUser);
    mockSendMail.mockRejectedValueOnce(new Error("535 auth failed"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await requestPasswordResetAction(form({ email: "lan@example.com" }));
    await runAfterTasks();
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0])).not.toContain("lan@example.com");
    error.mockRestore();
  });
});

describe("resetPasswordAction", () => {
  const token = "a".repeat(43);
  const valid = { token, newPassword: "NewPassword2", confirmNewPassword: "NewPassword2" };
  const record = (over: Record<string, unknown> = {}) => ({
    id: "tok-1",
    userId: "usr-1",
    expiresAt: new Date(Date.now() + 10 * 60_000),
    usedAt: null,
    user: { isActive: true, emailVerified: null },
    ...over,
  });

  beforeEach(() => {
    mockTx.passwordResetToken.updateMany.mockResolvedValue({ count: 1 });
  });

  it("sets the new password, signs out everywhere and uses the link up", async () => {
    mockPrisma.passwordResetToken.findUnique.mockResolvedValue(record());
    const result = await resetPasswordAction(form(valid));

    expect(result.success).toBe(true);
    expect(mockPrisma.passwordResetToken.findUnique.mock.calls[0][0].where).toEqual({
      tokenHash: createHash("sha256").update(token).digest("hex"),
    });
    expect(mockTx.passwordResetToken.updateMany.mock.calls[0][0].where).toMatchObject({ id: "tok-1", usedAt: null });
    const update = mockTx.user.update.mock.calls[0][0];
    expect(update.where).toEqual({ id: "usr-1" });
    expect(update.data.passwordHash).toBe("$2a$12$newhash");
    expect(update.data.passwordChangedAt).toBeInstanceOf(Date);
    expect(update.data.emailVerified).toBeInstanceOf(Date);
    expect(mockTx.passwordResetToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: "usr-1", id: { not: "tok-1" } },
    });
    expect(mockLogAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "PASSWORD_RESET", userId: "usr-1" }));
  });

  it("refuses unknown, used, expired links and deactivated accounts", async () => {
    for (const found of [
      null,
      record({ usedAt: new Date() }),
      record({ expiresAt: new Date(Date.now() - 1000) }),
      record({ user: { isActive: false, emailVerified: null } }),
    ]) {
      mockPrisma.passwordResetToken.findUnique.mockResolvedValue(found);
      const result = await resetPasswordAction(form(valid));
      expect(result.success).toBe(false);
      expect(result.message).toContain("không hợp lệ");
    }
    expect(mockTx.user.update).not.toHaveBeenCalled();
  });

  it("refuses a link another request used a moment earlier", async () => {
    mockPrisma.passwordResetToken.findUnique.mockResolvedValue(record());
    mockTx.passwordResetToken.updateMany.mockResolvedValue({ count: 0 });
    const result = await resetPasswordAction(form(valid));
    expect(result.success).toBe(false);
    expect(mockTx.user.update).not.toHaveBeenCalled();
    expect(mockLogAudit).not.toHaveBeenCalled();
  });

  it("shows password errors on the fields and does not look up the link", async () => {
    const result = await resetPasswordAction(form({ ...valid, confirmNewPassword: "Different3" }));
    expect(result.success).toBe(false);
    expect(result.errors?.confirmNewPassword).toBeDefined();
    expect(mockPrisma.passwordResetToken.findUnique).not.toHaveBeenCalled();
  });

  it("is rate limited per IP", async () => {
    mockRateLimit.mockResolvedValueOnce({ success: false });
    const result = await resetPasswordAction(form(valid));
    expect(result.success).toBe(false);
    expect(mockPrisma.passwordResetToken.findUnique).not.toHaveBeenCalled();
  });
});
