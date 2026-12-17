// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AuthSecretError, isKnownInsecureSecret, resolveAuthSecret } from "@/lib/auth-secret";

const STRONG_SECRET = "9f2c4e6a8b0d1f3e5a7c9b1d3f5e7a9c0b2d4f6e8a1c3e5b7d9f0a2c4e6b8d0f";

describe("resolveAuthSecret", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("production", () => {
    const prod = (AUTH_SECRET?: string) => ({ NODE_ENV: "production", AUTH_SECRET });

    it("returns a strong secret", () => {
      expect(resolveAuthSecret(prod(STRONG_SECRET))).toBe(STRONG_SECRET);
    });

    it("throws when AUTH_SECRET is missing", () => {
      expect(() => resolveAuthSecret(prod(undefined))).toThrow(AuthSecretError);
    });

    it("throws when AUTH_SECRET is empty or whitespace", () => {
      expect(() => resolveAuthSecret(prod(""))).toThrow(AuthSecretError);
      expect(() => resolveAuthSecret(prod("   "))).toThrow(AuthSecretError);
    });

    it("throws when AUTH_SECRET is shorter than 32 characters", () => {
      expect(() => resolveAuthSecret(prod("a".repeat(31)))).toThrow(/at least 32/);
    });

    it.each([
      "default-insecure-secret-minimum-32-chars-key-2026!",
      "replace-with-a-cryptographically-secure-secret-32-chars-min",
      "REPLACE_WITH_PRODUCTION_256_BIT_RANDOM_SECRET",
      "chuoi_bi_mat_ngau_nhien_toi_thieu_32_ky_tu_12345",
      "dev-only-insecure-auth-secret-do-not-use-in-production",
      // Former CI fallback, still public in git history and docs/phases/PHASE_03
      "f4c6e9a8b1d2c3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8",
    ])("rejects known placeholder %s", (placeholder) => {
      expect(() => resolveAuthSecret(prod(placeholder))).toThrow(/placeholder/);
    });

    it("never logs the secret value in error messages", () => {
      expect.assertions(1);
      try {
        resolveAuthSecret(prod("short-secret-value"));
      } catch (err) {
        expect((err as Error).message).not.toContain("short-secret-value");
      }
    });
  });

  describe("non-production", () => {
    it("returns AUTH_SECRET when set", () => {
      expect(resolveAuthSecret({ NODE_ENV: "development", AUTH_SECRET: "short" })).toBe("short");
    });

    it("falls back to a dev-only secret when unset, without throwing", () => {
      const secret = resolveAuthSecret({ NODE_ENV: "test" });
      expect(secret).toMatch(/^dev-only-/);
      expect(secret.length).toBeGreaterThanOrEqual(32);
    });

    it("the dev fallback is itself rejected in production", () => {
      const fallback = resolveAuthSecret({ NODE_ENV: "development" });
      expect(() => resolveAuthSecret({ NODE_ENV: "production", AUTH_SECRET: fallback })).toThrow(
        AuthSecretError
      );
    });
  });
});

describe("isKnownInsecureSecret", () => {
  it("flags placeholders regardless of surrounding whitespace", () => {
    expect(isKnownInsecureSecret("  REPLACE_WITH_RANDOM_CRON_SECRET_TOKEN  ")).toBe(true);
  });

  it("accepts a random secret", () => {
    expect(isKnownInsecureSecret(STRONG_SECRET)).toBe(false);
  });
});
