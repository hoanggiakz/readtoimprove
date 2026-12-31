// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockAuth, mockTouch, afterTasks } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockTouch: vi.fn(),
  afterTasks: [] as Array<() => unknown>,
}));
vi.mock("@/lib/auth", () => ({ auth: mockAuth }));
vi.mock("@/lib/activity/server", () => ({ touchLastActive: mockTouch }));
vi.mock("next/server", async (importActual) => ({
  ...(await importActual<typeof import("next/server")>()),
  after: (task: () => unknown) => afterTasks.push(task),
}));

import { GET } from "@/app/api/me/session/route";
import { ADMIN_BASE_PATH } from "@/lib/admin-route";

const user = { id: "u1", name: "Lan", email: "lan@example.com", role: "USER" };

describe("GET /api/me/session", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    afterTasks.length = 0;
    mockTouch.mockResolvedValue(undefined);
  });

  it("answers signed out without a session and is never cached", async () => {
    mockAuth.mockResolvedValue(null);
    const res = await GET();
    expect(await res.json()).toEqual({ user: null });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(afterTasks).toHaveLength(0);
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

  it("notes the visit after answering, for the signed-in user only", async () => {
    mockAuth.mockResolvedValue({ user });
    await GET();
    expect(mockTouch).not.toHaveBeenCalled();
    expect(afterTasks).toHaveLength(1);
    await afterTasks[0]();
    expect(mockTouch).toHaveBeenCalledWith("u1");
  });

  it("still answers when noting the visit fails", async () => {
    mockAuth.mockResolvedValue({ user });
    mockTouch.mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await GET();
    expect(res.status).toBe(200);
    await expect(afterTasks[0]()).resolves.toBeUndefined();
    spy.mockRestore();
  });
});
