// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockAuth } = vi.hoisted(() => ({ mockAuth: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: mockAuth }));

import { GET } from "@/app/api/me/session/route";
import { ADMIN_BASE_PATH } from "@/lib/admin-route";

const user = { id: "u1", name: "Lan", email: "lan@example.com", role: "USER" };

describe("GET /api/me/session", () => {
  beforeEach(() => vi.clearAllMocks());

  it("answers signed out without a session and is never cached", async () => {
    mockAuth.mockResolvedValue(null);
    const res = await GET();
    expect(await res.json()).toEqual({ user: null });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("returns the user without the admin link for a learner", async () => {
    mockAuth.mockResolvedValue({ user });
    const body = await (await GET()).json();
    expect(body).toEqual({ user });
    expect(JSON.stringify(body)).not.toContain(ADMIN_BASE_PATH);
  });

  it("adds the admin link only for an ADMIN session", async () => {
    mockAuth.mockResolvedValue({ user: { ...user, role: "ADMIN" } });
    const body = await (await GET()).json();
    expect(body.adminHref).toBe(ADMIN_BASE_PATH);
  });
});
