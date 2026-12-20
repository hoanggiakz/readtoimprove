import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import type { SentenceDTO } from "@/components/reader/bilingual-paragraph";
import { BilingualSentenceList } from "@/components/reader/bilingual-sentence-list";

vi.mock("@/lib/actions/vocabulary", () => ({ saveVocabularyAction: vi.fn(), unsaveVocabularyAction: vi.fn() }));

const sentence = (n: number, startsParagraph: boolean): SentenceDTO => ({
  id: `s${n}`,
  orderIndex: n,
  startsParagraph,
  textEn: `English ${n}.`,
  textVi: `Tiếng Việt ${n}.`,
  vocabularies: [],
});
const sentences = [sentence(1, true), sentence(2, false), sentence(3, true)];
const paragraph = (text: string) => screen.getByText((_, el) => el?.tagName === "P" && el.textContent === text);

beforeEach(() => localStorage.clear());

describe("Paragraph reading", () => {
  it("TC-PARA-05: joins the sentences of a paragraph and hides its translation at first", () => {
    render(<BilingualSentenceList sentences={sentences} />);
    expect(paragraph("English 1. English 2.")).toBeVisible();
    expect(paragraph("English 3.")).toBeVisible();
    expect(paragraph("Tiếng Việt 1. Tiếng Việt 2.")).not.toBeVisible();
  });

  it("TC-PARA-06: the button opens and closes only its own paragraph", () => {
    render(<BilingualSentenceList sentences={sentences} />);
    const [first] = screen.getAllByRole("button", { name: "Hiển thị tiếng Việt" });
    fireEvent.click(first);
    expect(paragraph("Tiếng Việt 1. Tiếng Việt 2.")).toBeVisible();
    expect(paragraph("Tiếng Việt 3.")).not.toBeVisible();
    expect(first).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(screen.getByRole("button", { name: "Ẩn tiếng Việt" }));
    expect(paragraph("Tiếng Việt 1. Tiếng Việt 2.")).not.toBeVisible();
  });

  it("TC-PARA-07: the toolbar shows or hides every translation at once", () => {
    render(<BilingualSentenceList sentences={sentences} />);
    fireEvent.click(screen.getByRole("button", { name: /Hiện tất cả/ }));
    expect(paragraph("Tiếng Việt 3.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Hiển thị tiếng Việt" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Ẩn dịch" }));
    expect(paragraph("Tiếng Việt 3.")).not.toBeVisible();
    expect(screen.queryByRole("button", { name: "Hiển thị tiếng Việt" })).toBeNull();
  });

  it("TC-PARA-08: pointing at a sentence marks its translation", () => {
    render(<BilingualSentenceList sentences={sentences} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Hiển thị tiếng Việt" })[0]);
    fireEvent.mouseEnter(screen.getByText("English 2."));
    expect(screen.getByText("Tiếng Việt 2.")).toHaveClass("bg-primary/10");
    expect(screen.getByText("Tiếng Việt 1.")).not.toHaveClass("bg-primary/10");
  });
});
