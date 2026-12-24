import { describe, it, expect } from "vitest";
import { collectGlossaryKeys, findNameRuns, glossaryKey, isNameRunKey, isValidLemma, tokenize, wordHref } from "@/lib/glossary/tokens";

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

  it("keeps digits after the first letter, so G20 and COVID-19 stay whole, but leaves numbers alone out", () => {
    const words = tokenize("The G20 met in 2027 about COVID-19 and B2 levels.").filter((t) => t.isWord).map((t) => t.text);
    expect(words).toEqual(["The", "G20", "met", "in", "about", "COVID-19", "and", "B2", "levels"]);
  });

  it("keeps only the currency code of an amount as a word, so VND21.49 does not become VND21", () => {
    const text = "Credit hit VND21.49 quadrillion, or US$826.5 billion, and USD500 more; G20 and B2 stay whole.";
    const tokens = tokenize(text);
    expect(tokens.filter((t) => t.isWord).map((t) => t.text)).toEqual([
      "Credit", "hit", "VND", "quadrillion", "or", "US", "billion", "and", "USD", "more", "G20", "and", "B2", "stay", "whole",
    ]);
    expect(tokens.find((t) => t.text.startsWith("21.49"))).toEqual({ text: "21.49 ", start: 14, isWord: false });
    expect(tokens.map((t) => t.text).join("")).toBe(text);
    for (const token of tokens) expect(text.slice(token.start, token.start + token.text.length)).toBe(token.text);
    // Text between words is one token, never two in a row.
    tokens.slice(1).forEach((t, i) => expect(t.isWord || tokens[i].isWord).toBe(true));
  });

  it("leaves a lower-case or unknown code with its digits", () => {
    const words = tokenize("vnd21 and ABC21 and VNDX2").filter((t) => t.isWord).map((t) => t.text);
    expect(words).toEqual(["vnd21", "and", "ABC21", "and", "VNDX2"]);
  });

  it("returns nothing for empty text and a single non-word token for symbols", () => {
    expect(tokenize("")).toEqual([]);
    expect(tokenize("— 100%")).toEqual([{ text: "— 100%", start: 0, isWord: false }]);
  });
});

describe("findNameRuns", () => {
  const keys = (text: string) => findNameRuns(text).map((r) => r.key);

  it("finds runs of capitalised words one space apart, with their place in the text", () => {
    const text = "Vietnamese leader To Lam met President Donald Trump's team in the United States.";
    expect(keys(text)).toEqual(["to lam", "president donald trump's", "united states"]);
    const [first] = findNameRuns(text);
    expect(first).toEqual({ key: "to lam", text: "To Lam", start: 18, end: 24 });
  });

  it("ends a run at punctuation, a lower-case word or a number", () => {
    expect(keys("During the trip, To Lam met Gaza Peace Board members.")).toEqual(["to lam", "gaza peace board"]);
    expect(keys("At APEC 2027, Vietnam, China and India met.")).toEqual(["at apec"]);
    expect(keys("Hanoi  City")).toEqual([]);
  });

  it("also lists a run that opens the sentence without its first word", () => {
    expect(keys("Leader To Lam spoke.")).toEqual(["leader to lam", "to lam"]);
    expect(keys("At APEC, he spoke.")).toEqual(["at apec"]);
    // Mid-sentence, the capital is the name's own.
    expect(keys("He met Leader To Lam.")).toEqual(["leader to lam"]);
  });

  it("leaves out single words and runs longer than a name", () => {
    expect(keys("Vietnam grows.")).toEqual([]);
    expect(keys("The Agreement On Reciprocal Fair Balanced Trade was signed.")).toEqual([]);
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

  it("adds the runs that may be names after the words", () => {
    expect(collectGlossaryKeys(["To Lam came to the G20 Summit."])).toEqual([
      "to",
      "lam",
      "came",
      "the",
      "g20",
      "summit",
      "to lam",
      "g20 summit",
    ]);
    expect(isNameRunKey("to lam")).toBe(true);
    expect(isNameRunKey("to")).toBe(false);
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
