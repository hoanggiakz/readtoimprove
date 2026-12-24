// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  appBaseUrl,
  createResetToken,
  hashResetToken,
  isPasswordResetEnabled,
  resetEmail,
  resetLink,
} from "@/lib/password-reset";
import { forgotPasswordSchema, resetPasswordSchema } from "@/validations/auth";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("reset tokens", () => {
  it("makes long random tokens and stores only their SHA-256 hash", () => {
    const a = createResetToken();
    const b = createResetToken();
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.tokenHash).toBe(hashResetToken(a.token));
    expect(a.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.tokenHash).not.toContain(a.token);
  });
});

describe("appBaseUrl", () => {
  it("uses NEXT_PUBLIC_APP_URL without a trailing slash", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://readtoimprove.example/");
    expect(appBaseUrl()).toBe("https://readtoimprove.example");
  });

  it("refuses a URL that is not http(s)", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "javascript:alert(1)");
    expect(appBaseUrl()).toBeNull();
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "not a url");
    expect(appBaseUrl()).toBeNull();
  });

  it("falls back to localhost in development but to nothing in production", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    vi.stubEnv("NODE_ENV", "development");
    expect(appBaseUrl()).toBe("http://localhost:3000");
    vi.stubEnv("NODE_ENV", "production");
    expect(appBaseUrl()).toBeNull();
  });
});

describe("isPasswordResetEnabled", () => {
  it("needs SMTP host, user and password", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://readtoimprove.example");
    vi.stubEnv("SMTP_HOST", "smtp.example.com");
    vi.stubEnv("SMTP_USER", "sender@example.com");
    vi.stubEnv("SMTP_PASS", "");
    expect(isPasswordResetEnabled()).toBe(false);
    vi.stubEnv("SMTP_PASS", "secret");
    expect(isPasswordResetEnabled()).toBe(true);
  });
});

describe("resetEmail", () => {
  it("puts the link in both parts and escapes the name in HTML", () => {
    const link = resetLink("https://readtoimprove.example", "abc_-123");
    expect(link).toBe("https://readtoimprove.example/reset-password?token=abc_-123");
    const mail = resetEmail('<b>Lan</b> & "Minh"', link);
    expect(mail.subject).toContain("Đặt lại mật khẩu");
    expect(mail.text).toContain(link);
    expect(mail.text).toContain("30 phút");
    expect(mail.html).toContain(`href="${link}"`);
    expect(mail.html).toContain("&lt;b&gt;Lan&lt;/b&gt; &amp; &quot;Minh&quot;");
    expect(mail.html).not.toContain("<b>Lan</b>");
  });
});

describe("password reset schemas", () => {
  it("checks the email", () => {
    expect(forgotPasswordSchema.safeParse({ email: "  lan@example.com " }).data?.email).toBe("lan@example.com");
    expect(forgotPasswordSchema.safeParse({ email: "lan" }).success).toBe(false);
  });

  it("asks for a strong new password typed twice and a token", () => {
    const ok = { token: "t", newPassword: "NewPassword2", confirmNewPassword: "NewPassword2" };
    expect(resetPasswordSchema.safeParse(ok).success).toBe(true);
    expect(resetPasswordSchema.safeParse({ ...ok, token: "" }).success).toBe(false);
    expect(resetPasswordSchema.safeParse({ ...ok, token: "x".repeat(201) }).success).toBe(false);
    expect(resetPasswordSchema.safeParse({ ...ok, newPassword: "short1", confirmNewPassword: "short1" }).success).toBe(false);
    expect(resetPasswordSchema.safeParse({ ...ok, confirmNewPassword: "Other2222" }).error?.issues[0].path).toEqual([
      "confirmNewPassword",
    ]);
  });
});
