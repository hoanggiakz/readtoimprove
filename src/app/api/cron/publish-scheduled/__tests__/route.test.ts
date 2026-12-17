// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const { mockPublishDueArticles } = vi.hoisted(() => ({
  mockPublishDueArticles: vi.fn(),
}));

vi.mock("@/lib/scheduled-publishing", () => ({
  publishDueArticles: mockPublishDueArticles,
}));

import { GET } from "@/app/api/cron/publish-scheduled/route";

const SECRET = "test-cron-secret-0123456789abcdef";

function makeRequest(authorization?: string) {
  const headers = new Headers();
  if (authorization !== undefined) headers.set("authorization", authorization);
  return new NextRequest("http://localhost:3000/api/cron/publish-scheduled", { headers });
}

describe("GET /api/cron/publish-scheduled", () => {
  const originalSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = SECRET;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalSecret;
    vi.restoreAllMocks();
  });

  it("returns 503 and does not run when CRON_SECRET is not configured", async () => {
    delete process.env.CRON_SECRET;

    const res = await GET(makeRequest(`Bearer ${SECRET}`));

    expect(res.status).toBe(503);
    expect(mockPublishDueArticles).not.toHaveBeenCalled();
  });

  it.each([
    ["the .env.production.example placeholder", "REPLACE_WITH_RANDOM_CRON_SECRET_TOKEN"],
    ["a secret shorter than 32 characters", "short-cron-secret"],
  ])("returns 503 and does not run when CRON_SECRET is %s", async (_label, weak) => {
    process.env.CRON_SECRET = weak;

    const res = await GET(makeRequest(`Bearer ${weak}`));

    expect(res.status).toBe(503);
    expect(mockPublishDueArticles).not.toHaveBeenCalled();
  });

  it("returns 401 without an Authorization header", async () => {
    const res = await GET(makeRequest());

    expect(res.status).toBe(401);
    expect(mockPublishDueArticles).not.toHaveBeenCalled();
  });

  it("returns 401 with a wrong token", async () => {
    const res = await GET(makeRequest("Bearer wrong-secret"));

    expect(res.status).toBe(401);
    expect(mockPublishDueArticles).not.toHaveBeenCalled();
  });

  it("returns 401 when the secret is sent without the Bearer prefix", async () => {
    const res = await GET(makeRequest(SECRET));

    expect(res.status).toBe(401);
    expect(mockPublishDueArticles).not.toHaveBeenCalled();
  });

  it("publishes due articles with a valid token", async () => {
    mockPublishDueArticles.mockResolvedValue({ publishedCount: 2, articleIds: ["a1", "a2"] });

    const res = await GET(makeRequest(`Bearer ${SECRET}`));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body).toEqual({ success: true, data: { publishedCount: 2, articleIds: ["a1", "a2"] } });
    expect(mockPublishDueArticles).toHaveBeenCalledWith({ trigger: "CRON" });
  });

  it("returns 500 without leaking error details when publishing fails", async () => {
    mockPublishDueArticles.mockRejectedValue(new Error("db connection string secret"));

    const res = await GET(makeRequest(`Bearer ${SECRET}`));
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body).toEqual({ success: false, error: "INTERNAL_ERROR" });
  });
});
