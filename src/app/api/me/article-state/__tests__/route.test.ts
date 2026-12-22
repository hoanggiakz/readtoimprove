// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { mockAuth, mockSaved, mockHistory, mockFavorite } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockSaved: vi.fn(),
  mockHistory: vi.fn(),
  mockFavorite: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: mockAuth }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    userSavedVocabulary: { findMany: mockSaved },
    readingHistory: { findUnique: mockHistory },
    favorite: { findUnique: mockFavorite },
  },
}));

import { GET } from "@/app/api/me/article-state/route";
import { ADMIN_BASE_PATH } from "@/lib/admin-route";

const ARTICLE = "cmxx68kch000dl508xtx07fp8";
const call = (id: string) => GET(new NextRequest(`http://localhost/api/me/article-state?articleId=${encodeURIComponent(id)}`));

describe("GET /api/me/article-state", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSaved.mockResolvedValue([{ vocabularyId: "v1" }, { vocabularyId: "v2" }]);
    mockHistory.mockResolvedValue({ readPercentage: 42 });
    mockFavorite.mockResolvedValue({ id: "f1" });
  });

  it("rejects a malformed article id before touching the session", async () => {
    const res = await call("../../etc");
    expect(res.status).toBe(400);
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("returns an empty signed-out state without querying", async () => {
    mockAuth.mockResolvedValue(null);
    const res = await call(ARTICLE);
    expect(await res.json()).toEqual({ loggedIn: false, savedVocabIds: [], progress: 0, favorited: false });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(mockSaved).not.toHaveBeenCalled();
  });

  it("scopes every query to the session's own user", async () => {
    mockAuth.mockResolvedValue({ user: { id: "u1", role: "USER" } });
    const body = await (await call(ARTICLE)).json();

    expect(body).toEqual({ loggedIn: true, savedVocabIds: ["v1", "v2"], progress: 42, favorited: true });
    expect(mockSaved.mock.calls[0][0].where.userId).toBe("u1");
    expect(mockHistory.mock.calls[0][0].where).toEqual({ userId_articleId: { userId: "u1", articleId: ARTICLE } });
    expect(mockFavorite.mock.calls[0][0].where).toEqual({ userId_articleId: { userId: "u1", articleId: ARTICLE } });
  });

  it("sends the edit link to admins only", async () => {
    mockAuth.mockResolvedValue({ user: { id: "a1", role: "ADMIN" } });
    const body = await (await call(ARTICLE)).json();
    expect(body.editHref).toBe(`${ADMIN_BASE_PATH}/articles/${ARTICLE}/edit`);
  });
});
