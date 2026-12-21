// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { mockRecord, mockAuth, mockRateLimit } = vi.hoisted(() => ({
  mockRecord: vi.fn(),
  mockAuth: vi.fn(),
  mockRateLimit: vi.fn(),
}));
vi.mock("@/lib/article-views", () => ({ recordArticleView: mockRecord }));
vi.mock("@/lib/auth", () => ({ auth: mockAuth }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mockRateLimit }));

import { POST } from "@/app/api/articles/[id]/view/route";

const UA = "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0";

function call(id: string) {
  const req = new NextRequest(`http://localhost/api/articles/${id}/view`, {
    method: "POST",
    headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1", "user-agent": UA },
  });
  return POST(req, { params: Promise.resolve({ id }) });
}

describe("POST /api/articles/[id]/view", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRateLimit.mockResolvedValue({ success: true });
    mockAuth.mockResolvedValue(null);
    mockRecord.mockResolvedValue("counted");
  });

  it("records the read with the client's own address and browser", async () => {
    const res = await call("cmxx68kch000dl508xtx07fp8");

    expect(res.status).toBe(204);
    expect(mockRecord).toHaveBeenCalledWith({ articleId: "cmxx68kch000dl508xtx07fp8", ip: "203.0.113.9", userAgent: UA });
  });

  it("ignores an id that cannot be an article", async () => {
    const res = await call("../../etc");

    expect(res.status).toBe(204);
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it("does not count administrators", async () => {
    mockAuth.mockResolvedValue({ user: { id: "u1", role: "ADMIN" } });

    await call("cmxx68kch000dl508xtx07fp8");

    expect(mockRecord).not.toHaveBeenCalled();
  });

  it("stops counting a client that sends too many reads", async () => {
    mockRateLimit.mockResolvedValue({ success: false });

    const res = await call("cmxx68kch000dl508xtx07fp8");

    expect(res.status).toBe(204);
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it("still answers 204 when the database fails", async () => {
    mockRecord.mockRejectedValue(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect((await call("cmxx68kch000dl508xtx07fp8")).status).toBe(204);
  });
});
