import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const { mockSession } = vi.hoisted(() => ({ mockSession: vi.fn() }));
vi.mock("@/components/session/session-provider", () => ({ useClientSession: mockSession }));
vi.mock("@/components/public/favorite-button", () => ({
  FavoriteButton: ({ initialFavorited, isLoggedIn }: { initialFavorited: boolean; isLoggedIn: boolean }) => (
    <div data-testid="fav">{`fav:${initialFavorited} in:${isLoggedIn}`}</div>
  ),
}));
vi.mock("@/components/reader/reading-progress-bar", () => ({
  ReadingProgressBar: ({ initialProgress, isLoggedIn }: { initialProgress: number; isLoggedIn: boolean }) => (
    <div data-testid="bar">{`p:${initialProgress} in:${isLoggedIn}`}</div>
  ),
}));
vi.mock("@/components/reader/resume-reading-banner", () => ({
  ResumeReadingBanner: ({ initialProgress }: { initialProgress: number }) => <div data-testid="resume">{initialProgress}</div>,
}));
vi.mock("@/components/reader/bilingual-sentence-list", () => ({
  BilingualSentenceList: ({ initialSavedVocabIds, isAuthenticated }: { initialSavedVocabIds: string[]; isAuthenticated: boolean }) => (
    <div data-testid="list">{`saved:${initialSavedVocabIds.join(",")} in:${isAuthenticated}`}</div>
  ),
}));

import {
  ArticleEditButton,
  ArticleFavoriteButton,
  ArticlePersonalProvider,
  ArticleProgressBar,
  ArticleResumeBanner,
  ArticleSentenceList,
} from "@/components/reader/article-personal";

const ARTICLE = "cmxx68kch000dl508xtx07fp8";

function renderPage() {
  return render(
    <ArticlePersonalProvider articleId={ARTICLE}>
      <ArticleProgressBar articleId={ARTICLE} slug="s" titleEn="T" titleVi="V" />
      <ArticleResumeBanner />
      <ArticleFavoriteButton articleId={ARTICLE} />
      <ArticleEditButton />
      <ArticleSentenceList sentences={[]} />
    </ArticlePersonalProvider>
  );
}

describe("ArticlePersonalProvider", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("renders the text at once but waits for the session before the personal parts", () => {
    mockSession.mockReturnValue({ status: "loading", user: null });
    renderPage();
    expect(screen.getByTestId("list")).toHaveTextContent("saved: in:false");
    expect(screen.queryByTestId("bar")).toBeNull();
    expect(screen.queryByTestId("fav")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("treats visitors as guests without asking the server", () => {
    mockSession.mockReturnValue({ status: "ready", user: null });
    renderPage();
    expect(screen.getByTestId("bar")).toHaveTextContent("p:0 in:false");
    expect(screen.getByTestId("fav")).toHaveTextContent("fav:false in:false");
    expect(screen.queryByTestId("resume")).toBeNull();
    expect(screen.queryByRole("link", { name: /Sửa bài này/ })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("loads a signed-in reader's own state, with the edit link for admins", async () => {
    mockSession.mockReturnValue({ status: "ready", user: { id: "a1", name: "G", email: "g@x.com", role: "ADMIN" } });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ loggedIn: true, savedVocabIds: ["v1", "v2"], progress: 40, favorited: true, editHref: "/c/edit" }),
    });
    renderPage();

    await waitFor(() => expect(screen.getByTestId("bar")).toHaveTextContent("p:40 in:true"));
    expect(fetchMock).toHaveBeenCalledWith(`/api/me/article-state?articleId=${ARTICLE}`, expect.objectContaining({ cache: "no-store" }));
    expect(screen.getByTestId("resume")).toHaveTextContent("40");
    expect(screen.getByTestId("fav")).toHaveTextContent("fav:true in:true");
    expect(screen.getByTestId("list")).toHaveTextContent("saved:v1,v2 in:true");
    expect(screen.getByRole("link", { name: /Sửa bài này/ })).toHaveAttribute("href", "/c/edit");
  });

  it("still lets a signed-in reader read and save when the state request fails", async () => {
    mockSession.mockReturnValue({ status: "ready", user: { id: "u1", name: "L", email: "l@x.com", role: "USER" } });
    fetchMock.mockRejectedValue(new Error("offline"));
    renderPage();
    await waitFor(() => expect(screen.getByTestId("fav")).toHaveTextContent("fav:false in:true"));
    expect(screen.queryByRole("link", { name: /Sửa bài này/ })).toBeNull();
  });
});
