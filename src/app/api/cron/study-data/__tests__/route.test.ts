// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const { mockRun } = vi.hoisted(() => ({ mockRun: vi.fn() }));
vi.mock("@/lib/glossary/auto", () => ({ runStudyDataJob: mockRun }));

import { GET } from "@/app/api/cron/study-data/route";

const SECRET = "s".repeat(24) + "-study-data-cron-secret";
const call = (auth?: string) =>
  GET(new NextRequest("http://localhost/api/cron/study-data", { headers: auth ? { authorization: auth } : {} }));
const run = (extra = {}) => ({
  glossaries: [],
  lexemesCreated: 0,
  articlesLeft: 0,
  lexemesLeft: 0,
  stoppedBy: "done",
  ...extra,
});

describe("GET /api/cron/study-data", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CRON_SECRET", SECRET);
    mockRun.mockResolvedValue(run());
    vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("refuses to run without a usable CRON_SECRET", async () => {
    vi.stubEnv("CRON_SECRET", "short");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call(`Bearer short`);
    expect(res.status).toBe(503);
    expect(mockRun).not.toHaveBeenCalled();
  });

  it.each([undefined, "Bearer wrong", `Bearer ${SECRET}x`, SECRET])("rejects the header %j", async (auth) => {
    const res = await call(auth);
    expect(res.status).toBe(401);
    expect(mockRun).not.toHaveBeenCalled();
  });

  it("runs the job inside the function's time limit and is never cached", async () => {
    const before = Date.now();
    const res = await call(`Bearer ${SECRET}`);

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const { deadline } = mockRun.mock.calls[0][0];
    expect(deadline - before).toBeGreaterThan(200_000);
    expect(deadline - before).toBeLessThanOrEqual(280_000);
    expect(await res.json()).toMatchObject({ success: true, more: false });
  });

  it("asks to be called again only when it ran out of time with work left", async () => {
    mockRun.mockResolvedValueOnce(run({ stoppedBy: "time", lexemesLeft: 40 }));
    expect((await (await call(`Bearer ${SECRET}`)).json()).more).toBe(true);

    mockRun.mockResolvedValueOnce(run({ stoppedBy: "quota", lexemesLeft: 40 }));
    expect((await (await call(`Bearer ${SECRET}`)).json()).more).toBe(false);
  });

  it("answers 500 without details when the job crashes", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockRun.mockRejectedValueOnce(new Error("connect ECONNREFUSED postgres://secret"));
    const res = await call(`Bearer ${SECRET}`);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("secret");
  });
});
