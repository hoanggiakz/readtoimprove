import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act } from "@testing-library/react";
import { ArticleViewTracker, READ_AFTER_MS } from "@/components/reader/article-view-tracker";

let visibility: DocumentVisibilityState = "visible";

function setVisibility(state: DocumentVisibilityState) {
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("ArticleViewTracker", () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));

  beforeEach(() => {
    vi.useFakeTimers();
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockClear();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reports a read once the article has been open for a few seconds", () => {
    render(<ArticleViewTracker articleId="art1" />);

    act(() => vi.advanceTimersByTime(READ_AFTER_MS - 1));
    expect(fetchMock).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));

    expect(fetchMock).toHaveBeenCalledWith("/api/articles/art1/view", { method: "POST", keepalive: true });
  });

  it("does not count time while the tab is hidden", () => {
    render(<ArticleViewTracker articleId="art1" />);

    act(() => vi.advanceTimersByTime(2000));
    act(() => setVisibility("hidden"));
    act(() => vi.advanceTimersByTime(60_000));
    expect(fetchMock).not.toHaveBeenCalled();

    act(() => setVisibility("visible"));
    act(() => vi.advanceTimersByTime(READ_AFTER_MS - 2000));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not report the same article twice in one tab session", () => {
    const first = render(<ArticleViewTracker articleId="art1" />);
    act(() => vi.advanceTimersByTime(READ_AFTER_MS));
    first.unmount();

    render(<ArticleViewTracker articleId="art1" />);
    act(() => vi.advanceTimersByTime(READ_AFTER_MS * 2));

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends nothing when the reader leaves early", () => {
    const view = render(<ArticleViewTracker articleId="art1" />);
    act(() => vi.advanceTimersByTime(1000));
    view.unmount();
    act(() => vi.advanceTimersByTime(READ_AFTER_MS));

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
