import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";
import type { SentenceDTO } from "@/components/reader/bilingual-paragraph";
import { BilingualSentenceList } from "@/components/reader/bilingual-sentence-list";
import { GlossaryProvider } from "@/components/reader/glossary-context";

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

describe("Tap a word for its meaning", () => {
  const glossary = {
    english: { lemma: "english", pos: "noun", kind: "word", ipa: "/ˈɪŋɡlɪʃ/", meaningVi: "tiếng Anh" },
  };

  afterEach(() => vi.unstubAllGlobals());

  it("TC-WORD-01: without a glossary, plain words are not made tappable", () => {
    const { container } = render(<BilingualSentenceList sentences={sentences} />);
    expect(container.querySelector("[data-word-key]")).toBeNull();
  });

  it("TC-WORD-02: tapping any word loads the glossary and shows its meaning with a link to the word page", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ entries: glossary }) });
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(
      <GlossaryProvider articleId="article12345" version="17">
        <BilingualSentenceList sentences={sentences} />
      </GlossaryProvider>
    );

    const word = container.querySelector<HTMLElement>('[data-word-key="t:s1:0"]')!;
    expect(word).toHaveTextContent("English");
    fireEvent.click(word);

    const dialog = await screen.findByRole("dialog", { name: "Nghĩa của từ English" });
    expect(await within(dialog).findByText("tiếng Anh")).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: /Xem chi tiết/ })).toHaveAttribute("href", "/words/english");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/articles/article12345/glossary?v=17");

    // A second tap on the same word closes it.
    fireEvent.click(container.querySelector('[data-word-key="t:s1:0"]')!);
    expect(screen.queryByRole("dialog", { name: "Nghĩa của từ English" })).toBeNull();
  });

  it("TC-WORD-04: a word inside a name shows the whole name, the same word elsewhere its own meaning", async () => {
    const names = [
      { ...sentence(1, true), textEn: "Leader To Lam came to Hanoi." },
      { ...sentence(2, false), textEn: "At APEC, he spoke." },
    ];
    const entries = {
      "leader to lam": { lemma: "leader to lam", pos: "phrase", kind: "other", ipa: "", meaningVi: "-" },
      "to lam": { lemma: "To Lam", pos: "proper noun", kind: "name", ipa: "", meaningVi: "Tô Lâm (lãnh đạo Việt Nam)" },
      "at apec": { lemma: "at apec", pos: "phrase", kind: "other", ipa: "", meaningVi: "-" },
      to: { lemma: "to", pos: "preposition", kind: "function", ipa: "/tə/", meaningVi: "đến" },
      at: { lemma: "at", pos: "preposition", kind: "function", ipa: "/æt/", meaningVi: "tại" },
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ entries }) }));
    const { container } = render(
      <GlossaryProvider articleId="article12345" version="17">
        <BilingualSentenceList sentences={names} />
      </GlossaryProvider>
    );

    // "Lam" in "Leader To Lam" starts at 10.
    fireEvent.click(container.querySelector('[data-word-key="t:s1:10"]')!);
    const dialog = await screen.findByRole("dialog", { name: "Nghĩa của từ To Lam" });
    expect(await within(dialog).findByText("Tô Lâm (lãnh đạo Việt Nam)")).toBeInTheDocument();
    expect(container.querySelector('[data-word-key="t:s1:7"]')).toHaveClass("bg-primary/15");

    // "to" in "came to" is the ordinary word.
    fireEvent.click(container.querySelector('[data-word-key="t:s1:19"]')!);
    expect(await screen.findByRole("dialog", { name: "Nghĩa của từ to" })).toHaveTextContent("đến");

    // A run the glossary says is not a name leaves its words alone.
    fireEvent.click(container.querySelector('[data-word-key="t:s2:0"]')!);
    expect(await screen.findByRole("dialog", { name: "Nghĩa của từ At" })).toHaveTextContent("tại");
  });

  it("TC-WORD-03: a failed load says so and a later tap tries again", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(
      <GlossaryProvider articleId="article12345" version="17">
        <BilingualSentenceList sentences={sentences} />
      </GlossaryProvider>
    );

    fireEvent.click(container.querySelector('[data-word-key="t:s2:0"]')!);
    expect(await screen.findByText(/Chưa tải được nghĩa/)).toBeInTheDocument();

    fireEvent.click(container.querySelector('[data-word-key="t:s2:0"]')!);
    fireEvent.click(container.querySelector('[data-word-key="t:s2:0"]')!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });
});

describe("Read aloud", () => {
  let spoken: FakeUtterance[];
  const synth = {
    getVoices: () => [
      { voiceURI: "gb", name: "UK voice", lang: "en-GB" },
      { voiceURI: "us", name: "US voice", lang: "en-US" },
      { voiceURI: "fr", name: "French", lang: "fr-FR" },
    ],
    speak: vi.fn((u: FakeUtterance) => spoken.push(u)),
    cancel: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };

  class FakeUtterance {
    text: string;
    voice: unknown = null;
    lang = "";
    rate = 1;
    onend: (() => void) | null = null;
    onerror: ((e: { error: string }) => void) | null = null;
    constructor(text: string) {
      this.text = text;
    }
  }

  beforeEach(() => {
    spoken = [];
    vi.clearAllMocks();
    // jsdom does not lay out pages, so it has no scrollIntoView.
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal("speechSynthesis", synth);
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
  });
  afterEach(() => vi.unstubAllGlobals());

  const sentenceEl = (container: HTMLElement, id: string) =>
    container.querySelector<HTMLElement>(`[data-sentence-id="${id}"]`)!;

  it("TC-TTS-01: reads the article sentence by sentence with an English voice and marks the sentence being read", () => {
    const { container } = render(<BilingualSentenceList sentences={sentences} />);
    fireEvent.click(screen.getByRole("button", { name: /Nghe bài/ }));

    expect(spoken.map((u) => u.text)).toEqual(["English 1."]);
    expect(spoken[0].voice).toMatchObject({ voiceURI: "us" });
    expect(sentenceEl(container, "s1").className).toContain("bg-amber-200/70");
    expect(screen.getByText("Câu 1/3")).toBeInTheDocument();

    act(() => spoken[0].onend!());
    expect(spoken.map((u) => u.text)).toEqual(["English 1.", "English 2."]);
    expect(sentenceEl(container, "s1").className).not.toContain("bg-amber-200/70");
    expect(sentenceEl(container, "s2").className).toContain("bg-amber-200/70");

    // The end event of a sentence that was stopped does not move on.
    fireEvent.click(screen.getByRole("button", { name: "Dừng đọc" }));
    act(() => spoken[1].onend!());
    expect(spoken).toHaveLength(2);
    expect(screen.getByRole("button", { name: /Nghe bài/ })).toBeInTheDocument();
  });

  it("TC-TTS-02: 'Nghe đoạn này' starts at that paragraph, and the speed is remembered", () => {
    render(<BilingualSentenceList sentences={sentences} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Nghe đoạn này" })[1]);
    expect(spoken.map((u) => u.text)).toEqual(["English 3."]);

    fireEvent.change(screen.getByRole("combobox", { name: /Tốc độ/ }), { target: { value: "0.75" } });
    expect(localStorage.getItem("rti:tts-rate")).toBe("0.75");
    expect(spoken.at(-1)).toMatchObject({ text: "English 3.", rate: 0.75 });

    act(() => spoken.at(-1)!.onend!());
    expect(screen.getByRole("button", { name: /Nghe bài/ })).toBeInTheDocument();
  });

  it("TC-TTS-03: shows no read-aloud button when the browser has no English voice", () => {
    vi.stubGlobal("speechSynthesis", { ...synth, getVoices: () => [] });
    render(<BilingualSentenceList sentences={sentences} />);
    expect(screen.queryByRole("button", { name: /Nghe bài/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Nghe đoạn này" })).toBeNull();
  });
});
