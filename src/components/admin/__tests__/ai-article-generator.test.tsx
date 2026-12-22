import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const { mockGenerate, mockFetch, mockSetStatus, mockDelete } = vi.hoisted(() => ({
  mockGenerate: vi.fn(),
  mockFetch: vi.fn(),
  mockSetStatus: vi.fn(),
  mockDelete: vi.fn(),
}));
vi.mock("@/lib/actions/ai-article", () => ({
  generateAiArticleAction: mockGenerate,
  fetchSourceArticleAction: mockFetch,
}));
// The study-data panel under the preview calls these; they are tested on their own.
vi.mock("@/lib/actions/study-data", () => ({
  getStudyDataStatusAction: vi.fn().mockResolvedValue({ success: false, error: "test" }),
  generateGlossaryAction: vi.fn().mockResolvedValue({ success: false, error: "test" }),
  generateLexemesAction: vi.fn().mockResolvedValue({ success: false, error: "test" }),
}));
vi.mock("@/lib/actions/admin", () => ({
  setArticleStatusAction: mockSetStatus,
  deleteArticleAction: mockDelete,
}));

import { AiArticleGenerator } from "@/components/admin/ai-article-generator";

const LINK = "https://e.vnexpress.net/news/business/johor-123.html";

const fetched = {
  success: true,
  data: {
    url: LINK,
    title: "Johor malls busy",
    sourceName: "VnExpress International",
    publishedAt: "2026-12-20T20:28:25.000Z",
    imageUrl: "https://vcdn.example.com/johor.jpg",
    text: "Body text. ".repeat(50).trim(),
  },
};

const generated = {
  success: true,
  data: {
    id: "art-new",
    slug: "johor-malls-busy",
    vocabularyCount: 2,
    droppedVocabulary: [],
    preview: {
      titleEn: "Johor Malls Get Busy",
      titleVi: "Trung tâm thương mại Johor đông khách",
      excerptVi: "Người Singapore sang mua sắm.",
      cefrLevel: "B1",
      thumbnailUrl: "https://vcdn.example.com/johor.jpg",
      sourceName: "VnExpress International",
      categories: ["Kinh tế"],
      paragraphs: [{ en: "Shops are busy.", vi: "Cửa hàng đông khách." }],
      words: ["busy", "cross the border"],
    },
  },
};

function enterLink(url = LINK) {
  fireEvent.change(screen.getByLabelText(/Link bài báo gốc/), { target: { value: url } });
}

function submitForm() {
  fireEvent.submit(screen.getByRole("button", { name: /Tạo bài bằng AI/ }).closest("form")!);
}

describe("AiArticleGenerator", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetch.mockResolvedValue(fetched);
    mockGenerate.mockResolvedValue(generated);
    mockSetStatus.mockResolvedValue({ success: true, data: { id: "art-new", status: "PUBLISHED" } });
    mockDelete.mockResolvedValue({ success: true, data: { id: "art-new" } });
  });

  it("reads the link, then writes the article with the source's name, date and image", async () => {
    render(<AiArticleGenerator aiConfigured />);
    enterLink();
    fireEvent.click(screen.getByLabelText(/B1/));

    submitForm();

    expect(await screen.findByText("Johor Malls Get Busy")).toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledWith(LINK);
    expect(mockGenerate.mock.calls[0][0]).toMatchObject({
      sourceUrl: LINK,
      sourceName: "VnExpress International",
      sourceText: fetched.data.text,
      targetLevel: "B1",
      thumbnailUrl: "https://vcdn.example.com/johor.jpg",
      // 20:28 UTC on the 20th is already the 21st in Vietnam.
      originalPublishedAt: new Date("2026-12-21T00:00:00+07:00").toISOString(),
      allowDuplicate: false,
    });
  });

  it("shows why a link could not be read, opens the manual fields and does not call the AI", async () => {
    mockFetch.mockResolvedValue({ success: false, error: "Trang gốc từ chối truy cập tự động (mã 403)." });
    render(<AiArticleGenerator aiConfigured />);
    enterLink();

    submitForm();

    expect(await screen.findByRole("alert")).toHaveTextContent("mã 403");
    expect(mockGenerate).not.toHaveBeenCalled();
    expect(screen.getByText("Tuỳ chọn thêm (không bắt buộc)").closest("details")).toHaveAttribute("open");
  });

  it("uses text pasted by hand instead of reading the link", async () => {
    render(<AiArticleGenerator aiConfigured />);
    enterLink();
    const pasted = "Pasted text. ".repeat(40).trim();
    fireEvent.change(screen.getByLabelText("Nội dung bài gốc"), { target: { value: pasted } });

    submitForm();

    await waitFor(() => expect(mockGenerate).toHaveBeenCalled());
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockGenerate.mock.calls[0][0]).toMatchObject({ sourceText: pasted, sourceName: "e.vnexpress.net" });
  });

  it("shows a connection message instead of crashing when the request fails", async () => {
    mockGenerate.mockRejectedValue(new Error("Failed to fetch"));
    render(<AiArticleGenerator aiConfigured />);
    enterLink();

    submitForm();

    expect(await screen.findByRole("alert")).toHaveTextContent(/Mất kết nối với máy chủ hoặc quá thời gian chờ/);
  });

  it("warns about a duplicate source and creates a new article only after confirmation, reading the link once", async () => {
    mockGenerate
      .mockResolvedValueOnce({
        success: false,
        error: "duplicate",
        duplicateOf: { id: "art-old", slug: "old", titleEn: "Old article" },
      })
      .mockResolvedValueOnce(generated);
    render(<AiArticleGenerator aiConfigured />);
    enterLink();

    submitForm();

    expect(await screen.findByText("Old article")).toBeInTheDocument();
    expect(mockGenerate.mock.calls[0][0]).toMatchObject({ allowDuplicate: false });
    expect(screen.getByRole("link", { name: "Mở bài hiện có" })).toHaveAttribute(
      "href",
      "/secure-console-x7/articles/art-old/edit"
    );

    const confirm = screen.getByRole("button", { name: "Vẫn tạo bài mới" });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);

    await waitFor(() => expect(mockGenerate).toHaveBeenCalledTimes(2));
    expect(mockGenerate.mock.calls[1][0]).toMatchObject({ allowDuplicate: true });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("status")).toHaveTextContent("johor-malls-busy");
  });

  it("previews the draft and publishes it when the admin confirms", async () => {
    render(<AiArticleGenerator aiConfigured />);
    enterLink();
    submitForm();

    expect(await screen.findByText("Shops are busy.")).toBeInTheDocument();
    expect(screen.getByText("Kinh tế")).toBeInTheDocument();
    expect(screen.getByText("cross the border")).toBeInTheDocument();
    expect(mockSetStatus).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Xuất bản ngay/ }));

    expect(await screen.findByText(/Đã xuất bản bài/)).toBeInTheDocument();
    expect(mockSetStatus).toHaveBeenCalledWith("art-new", "PUBLISHED");
    expect(screen.getByRole("link", { name: /Xem bài trên trang/ })).toHaveAttribute("href", "/articles/johor-malls-busy");
  });

  it("deletes the draft only on the second click", async () => {
    render(<AiArticleGenerator aiConfigured />);
    enterLink();
    submitForm();
    await screen.findByText("Shops are busy.");

    fireEvent.click(screen.getByRole("button", { name: /Xoá bản nháp/ }));
    expect(mockDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Bấm lần nữa để xoá/ }));

    expect(await screen.findByText(/Đã xoá bản nháp/)).toBeInTheDocument();
    expect(mockDelete).toHaveBeenCalledWith("art-new");
  });

  it("starts over with an empty form", async () => {
    render(<AiArticleGenerator aiConfigured />);
    enterLink();
    submitForm();
    await screen.findByText("Shops are busy.");

    fireEvent.click(screen.getByRole("button", { name: /Tạo bài khác/ }));

    expect(screen.getByLabelText(/Link bài báo gốc/)).toHaveValue("");
  });
});
