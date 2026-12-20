import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";
import type { SentenceDTO } from "@/components/reader/bilingual-paragraph";
import { BilingualSentenceList } from "@/components/reader/bilingual-sentence-list";
import type { VocabularyDetailDTO } from "@/lib/sentence-slicer";
import { collectWordBank } from "@/lib/word-bank";

const { save, unsave } = vi.hoisted(() => ({ save: vi.fn(), unsave: vi.fn() }));
vi.mock("@/lib/actions/vocabulary", () => ({
  saveVocabularyAction: save,
  unsaveVocabularyAction: unsave,
}));

const word = (id: string, text: string): VocabularyDetailDTO => ({
  id,
  word: text,
  ipa: `/${text}/`,
  pos: "noun",
  meaningVi: `nghĩa ${text}`,
  exampleEn: null,
  exampleVi: null,
  cefrLevel: "B2",
  audioUrl: null,
});
const inflation = word("v1", "inflation");
const budget = word("v2", "budget");
const highlight = (startOffset: number, vocabulary: VocabularyDetailDTO) => ({
  id: `${vocabulary.id}-${startOffset}`,
  startOffset,
  endOffset: startOffset + vocabulary.word.length,
  vocabulary,
});

const sentences: SentenceDTO[] = [
  {
    id: "s1",
    orderIndex: 0,
    startsParagraph: true,
    textEn: "inflation hits the budget",
    textVi: "Lạm phát ảnh hưởng ngân sách",
    vocabularies: [highlight(19, budget), highlight(0, inflation)],
  },
  {
    id: "s2",
    orderIndex: 1,
    startsParagraph: false,
    textEn: "inflation slows",
    textVi: "Lạm phát chậm lại",
    vocabularies: [highlight(0, inflation)],
  },
];

const bank = () => within(screen.getByRole("region", { name: "Word Bank" }));
const saveButton = (text: string) => bank().getByRole("button", { name: `Lưu từ ${text} vào Sổ từ vựng` });

beforeEach(() => {
  save.mockReset().mockResolvedValue({ success: true });
  unsave.mockReset().mockResolvedValue({ success: true });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("collectWordBank", () => {
  it("TC-BANK-01: lists each word once, in reading order", () => {
    expect(collectWordBank(sentences).map((entry) => entry.word)).toEqual(["inflation", "budget"]);
  });

  it("TC-BANK-02: skips highlights without a vocabulary entry", () => {
    expect(collectWordBank([{ vocabularies: [{ startOffset: 0, endOffset: 1, vocabulary: null }] }])).toEqual([]);
  });
});

describe("Word Bank section", () => {
  it("TC-BANK-03: shows IPA, meaning and CEFR level of every word", () => {
    render(<BilingualSentenceList sentences={sentences} />);
    const items = bank().getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("inflation");
    expect(items[0]).toHaveTextContent("/inflation/");
    expect(items[0]).toHaveTextContent("nghĩa inflation");
    expect(items[0]).toHaveTextContent("B2");
  });

  it("TC-BANK-04: is left out when the article has no vocabulary", () => {
    render(<BilingualSentenceList sentences={[{ ...sentences[0], vocabularies: [] }]} />);
    expect(screen.queryByRole("region", { name: "Word Bank" })).toBeNull();
  });

  it("TC-BANK-05: saving here also marks the word as saved in the reader popover", async () => {
    render(<BilingualSentenceList sentences={sentences} isAuthenticated />);
    fireEvent.click(saveButton("inflation"));
    await waitFor(() => expect(saveButton("inflation")).toBeEnabled());

    expect(save).toHaveBeenCalledWith({ vocabularyId: "v1" });
    expect(saveButton("inflation")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getAllByRole("button", { name: /^Từ vựng: inflation/ })[0]);
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Bỏ lưu từ inflation" })).toBeInTheDocument();
  });

  it("TC-BANK-06: a failed save rolls back only that word", async () => {
    let failFirst!: () => void;
    save.mockImplementationOnce(() => new Promise((_, reject) => (failFirst = () => reject(new Error("offline")))));
    render(<BilingualSentenceList sentences={sentences} isAuthenticated />);

    fireEvent.click(saveButton("inflation"));
    fireEvent.click(saveButton("budget"));
    await waitFor(() => expect(saveButton("budget")).toBeEnabled());
    failFirst();

    await waitFor(() => expect(saveButton("inflation")).toHaveAttribute("aria-pressed", "false"));
    expect(saveButton("budget")).toHaveAttribute("aria-pressed", "true");
  });

  it("TC-BANK-07: a guest is asked to sign in and nothing is saved", () => {
    render(<BilingualSentenceList sentences={sentences} />);
    fireEvent.click(saveButton("budget"));
    expect(bank().getByRole("link", { name: "Đăng nhập" })).toHaveAttribute("href", "/login");
    expect(save).not.toHaveBeenCalled();
  });
});
