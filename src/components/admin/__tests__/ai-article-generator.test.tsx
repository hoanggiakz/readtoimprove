import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const { mockAction } = vi.hoisted(() => ({ mockAction: vi.fn() }));
vi.mock("@/lib/actions/ai-article", () => ({ generateAiArticleAction: mockAction }));

import { AiArticleGenerator } from "@/components/admin/ai-article-generator";

function submitForm() {
  fireEvent.submit(screen.getByRole("button", { name: /Tạo bản nháp bằng AI/ }).closest("form")!);
}

describe("AiArticleGenerator", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows a connection message instead of crashing when the request fails", async () => {
    mockAction.mockRejectedValue(new Error("Failed to fetch"));
    render(<AiArticleGenerator aiConfigured />);

    submitForm();

    expect(await screen.findByRole("alert")).toHaveTextContent(/Mất kết nối với máy chủ hoặc quá thời gian chờ/);
  });

  it("warns about a duplicate source and creates a new article only after confirmation", async () => {
    mockAction
      .mockResolvedValueOnce({
        success: false,
        error: "duplicate",
        duplicateOf: { id: "art-old", slug: "old", titleEn: "Old article" },
      })
      .mockResolvedValueOnce({
        success: true,
        data: { id: "art-new", slug: "new-article", vocabularyCount: 9, droppedVocabulary: [] },
      });
    render(<AiArticleGenerator aiConfigured />);

    submitForm();

    expect(await screen.findByText("Old article")).toBeInTheDocument();
    expect(mockAction.mock.calls[0][0]).toMatchObject({ allowDuplicate: false });
    expect(screen.getByRole("link", { name: "Mở bài hiện có" })).toHaveAttribute(
      "href",
      "/secure-console-x7/articles/art-old/edit"
    );

    const confirm = screen.getByRole("button", { name: "Vẫn tạo bài mới" });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);

    await waitFor(() => expect(mockAction).toHaveBeenCalledTimes(2));
    expect(mockAction.mock.calls[1][0]).toMatchObject({ allowDuplicate: true });
    expect(await screen.findByRole("status")).toHaveTextContent("new-article");
  });
});
