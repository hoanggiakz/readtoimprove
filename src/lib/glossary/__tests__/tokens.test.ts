import { describe, it, expect } from "vitest";
import { collectGlossaryKeys, glossaryKey, isValidLemma, tokenize, wordHref } from "@/lib/glossary/tokens";

describe("tokenize", () => {
  it("splits words from the text between them and keeps every offset", () => {
    const text = "Hanoi's well-known café, opened in 2019, doesn't close.";
    const tokens = tokenize(text);

    expect(tokens.filter((t) => t.isWord).map((t) => t.text)).toEqual([
      "Hanoi's",
      "well-known",
      "café",
      "opened",
      "in",
      "doesn't",
      "close",
    ]);
    // Joining the tokens gives back the text, and each offset points at its token.
    expect(tokens.map((t) => t.text).join("")).toBe(text);
    for (const token of tokens) expect(text.slice(token.start, token.start + token.text.length)).toBe(token.text);
  });

  it("keeps accented letters, such as Vietnamese names, inside the word", () => {
    const words = tokenize("Phạm Minh Chính met Nguyễn in Hà Nội.").filter((t) => t.isWord).map((t) => t.text);
    expect(words).toEqual(["Phạm", "Minh", "Chính", "met", "Nguyễn", "in", "Hà", "Nội"]);
  });

  it("keeps curly apostrophes inside a word and leaves numbers out", () => {
    const words = tokenize("It’s 42 o’clock").filter((t) => t.isWord).map((t) => t.text);
    expect(words).toEqual(["It’s", "o’clock"]);
  });

  it("returns nothing for empty text and a single non-word token for symbols", () => {
    expect(tokenize("")).toEqual([]);
    expect(tokenize("— 100%")).toEqual([{ text: "— 100%", start: 0, isWord: false }]);
  });
});

describe("glossary keys", () => {
  it("lower-cases and straightens apostrophes", () => {
    expect(glossaryKey("Vietnam’s")).toBe("vietnam's");
  });

  it("lists each word once, in order of first appearance", () => {
    expect(collectGlossaryKeys(["The cat saw the Cat.", "A dog’s day; the dog's bone"])).toEqual([
      "the",
      "cat",
      "saw",
      "a",
      "dog's",
      "day",
      "bone",
    ]);
  });
});

describe("isValidLemma / wordHref", () => {
  it.each(["run", "well-known", "don't", "a"])("accepts %s", (lemma) => {
    expect(isValidLemma(lemma)).toBe(true);
  });

  it.each(["Run", "take off", "", "-run", "run-", "x".repeat(41), "../etc", "café", "run2"])("rejects %j", (lemma) => {
    expect(isValidLemma(lemma)).toBe(false);
  });

  it("encodes the lemma in the path", () => {
    expect(wordHref("don't")).toBe("/words/don't");
    expect(wordHref("a b")).toBe("/words/a%20b");
  });
});
