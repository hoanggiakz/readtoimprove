// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Role } from "@prisma/client";

const { mockPrisma, cookieJar } = vi.hoisted(() => ({
  mockPrisma: { user: { findUnique: vi.fn() } },
  cookieJar: { token: undefined as string | undefined },
}));

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => (cookieJar.token ? { value: cookieJar.token } : undefined),
  }),
}));

import { auth, isIssuedBeforePasswordChange, signSessionToken } from "@/lib/auth";

const user = { id: "usr-1", email: "learner@example.com", name: "Learner", role: Role.USER };

function dbUser(passwordChangedAt: Date | null) {
  return { ...user, isActive: true, passwordChangedAt };
}

async function signAt(iso: string) {
  vi.setSystemTime(new Date(iso));
  cookieJar.token = await signSessionToken(user);
}

describe("isIssuedBeforePasswordChange", () => {
  const changedAt = new Date("2026-12-17T12:00:00.700Z");
  const sec = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);

  it("never rejects when the password was never changed", () => {
    expect(isIssuedBeforePasswordChange(sec("2020-01-01T00:00:00Z"), null)).toBe(false);
  });

  it("rejects a token issued in an earlier second", () => {
    expect(isIssuedBeforePasswordChange(sec("2026-12-17T11:59:59Z"), changedAt)).toBe(true);
  });

  it("keeps a token issued in the same second (iat has 1s resolution)", () => {
    expect(isIssuedBeforePasswordChange(sec("2026-12-17T12:00:00Z"), changedAt)).toBe(false);
  });

  it("keeps a token issued after the change", () => {
    expect(isIssuedBeforePasswordChange(sec("2026-12-17T12:05:00Z"), changedAt)).toBe(false);
  });

  it("rejects a token without a numeric iat once a change exists", () => {
    expect(isIssuedBeforePasswordChange(undefined, changedAt)).toBe(true);
    expect(isIssuedBeforePasswordChange("1734436800", changedAt)).toBe(true);
  });
});

describe("auth() with passwordChangedAt", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    cookieJar.token = undefined;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("accepts a session when the password was never changed", async () => {
    await signAt("2026-12-17T10:00:00Z");
    mockPrisma.user.findUnique.mockResolvedValue(dbUser(null));

    vi.setSystemTime(new Date("2026-12-17T13:00:00Z"));
    await expect(auth()).resolves.toEqual({ user });
  });

  it("logs out a session issued before the password change", async () => {
    await signAt("2026-12-17T10:00:00Z");
    mockPrisma.user.findUnique.mockResolvedValue(dbUser(new Date("2026-12-17T12:00:00.700Z")));

    vi.setSystemTime(new Date("2026-12-17T13:00:00Z"));
    await expect(auth()).resolves.toBeNull();
  });

  it("keeps the session re-issued right after the change, even within the same second", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(dbUser(new Date("2026-12-17T12:00:00.700Z")));
    await signAt("2026-12-17T12:00:00.900Z");

    vi.setSystemTime(new Date("2026-12-17T13:00:00Z"));
    await expect(auth()).resolves.toEqual({ user });
  });

  it("selects passwordChangedAt from the database", async () => {
    await signAt("2026-12-17T10:00:00Z");
    mockPrisma.user.findUnique.mockResolvedValue(dbUser(null));

    await auth();

    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ passwordChangedAt: true }),
      })
    );
  });
});
