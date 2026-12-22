// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { mockFindFirst, mockRateLimit } = vi.hoisted(() => ({ mockFindFirst: vi.fn(), mockRateLimit: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { articleGlossary: { findFirst: mockFindFirst } } }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mockRateLimit }));

import { GET } from "@/app/api/articles/[id]/glossary/route";

const ID = "cmxx68kch000dl508xtx07fp8";
const UPDATED = new Date("2026-12-20T10:00:00Z");
const ENTRIES = { bank: { lemma: "bank", pos: "noun", kind: "word", ipa: "/bæŋk/", meaningVi: "ngân hàng" } };

function call(id: string, v?: string) {
  const url = `http://localhost/api/articles/${id}/glossary${v ? `?v=${v}` : ""}`;
  return GET(new NextRequest(url, { headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" } }), {
    params: Promise.resolve({ id }),
  });
}

describe("GET /api/articles/[id]/glossary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRateLimit.mockResolvedValue({ success: true, reset: Date.now() + 60_000 });
    mockFindFirst.mockResolvedValue({ entries: ENTRIES, updatedAt: UPDATED });
  });

  it("returns the glossary of a published article only", async () => {
    const res = await call(ID);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ version: String(UPDATED.getTime()), entries: ENTRIES });
    const where = mockFindFirst.mock.calls[0][0].where;
    expect(where.articleId).toBe(ID);
    expect(where.article.status).toBe("PUBLISHED");
    expect(where.article.publishedAt.lte).toBeInstanceOf(Date);
    expect(mockRateLimit).toHaveBeenCalledWith("glossary:203.0.113.9", 60);
  });

  it("lets browsers keep the current version for good, and anything else briefly", async () => {
    const current = await call(ID, String(UPDATED.getTime()));
    expect(current.headers.get("Cache-Control")).toContain("immutable");

    const old = await call(ID, "123");
    expect(old.headers.get("Cache-Control")).toBe("public, max-age=60, s-maxage=300");

    const none = await call(ID);
    expect(none.headers.get("Cache-Control")).not.toContain("immutable");
  });

  it("answers 404 when there is no glossary or the article is not public", async () => {
    mockFindFirst.mockResolvedValue(null);
    const res = await call(ID);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ entries: {} });
  });

  it("rejects an id that cannot be an article without touching the database", async () => {
    const res = await call("../../etc");
    expect(res.status).toBe(400);
    expect(mockFindFirst).not.toHaveBeenCalled();
    expect(mockRateLimit).not.toHaveBeenCalled();
  });

  it("slows down a client that asks too often", async () => {
    mockRateLimit.mockResolvedValue({ success: false, reset: Date.now() + 30_000 });
    const res = await call(ID);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(mockFindFirst).not.toHaveBeenCalled();
  });
});
