import { describe, expect, it, vi } from "vitest";

vi.mock("@prisma/client", () => ({ PrismaClient: class {} }));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));

import { withVerifiedSsl } from "../prisma";

describe("withVerifiedSsl", () => {
  it.each(["require", "prefer", "verify-ca"])("turns sslmode=%s into verify-full", (mode) => {
    const out = withVerifiedSsl(
      `postgresql://u:p@ep-x-pooler.neon.tech/db?sslmode=${mode}&channel_binding=require`,
    );
    const url = new URL(out!);
    expect(url.searchParams.get("sslmode")).toBe("verify-full");
    expect(url.searchParams.get("channel_binding")).toBe("require");
    expect(url.username).toBe("u");
    expect(url.password).toBe("p");
  });

  it("leaves URLs without sslmode, with verify-full or disable unchanged", () => {
    for (const value of [
      "postgresql://postgres:postgres@localhost:5432/readtoimprove?schema=public",
      "postgresql://u:p@host/db?sslmode=verify-full",
      "postgresql://u:p@host/db?sslmode=disable",
    ]) {
      expect(withVerifiedSsl(value)).toBe(value);
    }
  });

  it("passes through empty and unparseable values", () => {
    expect(withVerifiedSsl(undefined)).toBeUndefined();
    expect(withVerifiedSsl("")).toBe("");
    expect(withVerifiedSsl("not a url")).toBe("not a url");
  });
});
