/**
 * Splits English text into words and the text between them. Shared by the
 * server (to list an article's words for the glossary) and the reader (to make
 * each word tappable), so both always agree on what a word is.
 *
 * A word starts with a letter of any script (café, Phạm) and may go on with
 * letters and digits (G20, B2), with inner apostrophes (don't, Vietnam's) and
 * hyphens (well-known, COVID-19) kept inside it. Numbers on their own (2027)
 * are not words, and neither is an amount after a currency code: VND21.49 is
 * the word VND and the number 21.49.
 */
const WORD_PATTERN =
  /\p{L}[\p{L}\p{M}\p{N}]*(?:['’]\p{L}[\p{L}\p{M}\p{N}]*)*(?:-[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’]\p{L}[\p{L}\p{M}\p{N}]*)*)*/gu;

export interface TextToken {
  text: string;
  /** Offset of the token in the text it came from. */
  start: number;
  isWord: boolean;
}

/** A currency code written in capitals right before an amount (VND21.49, USD500). */
const CURRENCY_AMOUNT = /^(VND|USD|EUR|GBP|JPY|CNY|KRW|SGD|THB|AUD|CAD|CHF|HKD|INR)\p{N}+$/u;

export function tokenize(text: string): TextToken[] {
  const tokens: TextToken[] = [];
  const addText = (start: number, end: number) => {
    if (end <= start) return;
    const previous = tokens.at(-1);
    if (previous && !previous.isWord) previous.text += text.slice(start, end);
    else tokens.push({ text: text.slice(start, end), start, isWord: false });
  };
  let last = 0;
  for (const match of text.matchAll(WORD_PATTERN)) {
    const start = match.index;
    addText(last, start);
    const word = match[0];
    // Only the code is a word: the digits are part of an amount such as 21.49.
    const wordEnd = start + (CURRENCY_AMOUNT.exec(word)?.[1].length ?? word.length);
    tokens.push({ text: text.slice(start, wordEnd), start, isWord: true });
    addText(wordEnd, start + word.length);
    last = start + word.length;
  }
  addText(last, text.length);
  return tokens;
}

/** The glossary key of a word as written: lower case, with a straight apostrophe. */
export function glossaryKey(word: string): string {
  return word.replace(/’/g, "'").toLowerCase();
}

/** Longest run of words looked at as one possible name. */
export const MAX_NAME_WORDS = 5;

/** A run of capitalised words that may be one name (To Lam, Donald Trump, United States). */
export interface NameRun {
  /** Glossary key of the whole run: its words in lower case, one space apart. */
  key: string;
  text: string;
  start: number;
  end: number;
}

const CAPITALISED = /^\p{Lu}/u;

/**
 * Runs of 2 to MAX_NAME_WORDS capitalised words, one space apart, in one
 * sentence. Each may be a name whose words mean nothing on their own ("To" in
 * "To Lam"); the glossary says which ones are. A run that opens the sentence
 * may owe its first capital to that ("Leader To Lam"), so the run without
 * that word is listed too. Longer runs (titles of laws, headlines) are left
 * out. Shared by the server and the reader.
 */
export function findNameRuns(text: string): NameRun[] {
  const runs: NameRun[] = [];
  const tokens = tokenize(text);
  const firstWord = tokens.find((t) => t.isWord);
  let run: TextToken[] = [];
  const add = (words: TextToken[]) => {
    if (words.length < 2 || words.length > MAX_NAME_WORDS) return;
    const first = words[0];
    const last = words[words.length - 1];
    runs.push({
      key: words.map((t) => glossaryKey(t.text)).join(" "),
      text: text.slice(first.start, last.start + last.text.length),
      start: first.start,
      end: last.start + last.text.length,
    });
  };
  const close = () => {
    add(run);
    if (run[0] && run[0] === firstWord) add(run.slice(1));
    run = [];
  };
  for (const token of tokens) {
    if (token.isWord && CAPITALISED.test(token.text)) run.push(token);
    else if (token.isWord || token.text !== " ") close();
  }
  close();
  return runs;
}

/**
 * Every distinct word of the texts, then every run that may be a name, as
 * glossary keys, in order of first appearance. A key with a space is a run.
 */
export function collectGlossaryKeys(texts: string[]): string[] {
  const keys = new Set<string>();
  for (const text of texts) {
    for (const token of tokenize(text)) {
      if (token.isWord) keys.add(glossaryKey(token.text));
    }
    for (const run of findNameRuns(text)) keys.add(run.key);
  }
  return [...keys];
}

/** Whether a glossary key is a run of words rather than one word. */
export function isNameRunKey(key: string): boolean {
  return key.includes(" ");
}

/** A lemma that can be part of a /words/ URL: lower-case letters with inner ' or -. */
const LEMMA_PATTERN = /^[a-z]+(?:['-][a-z]+)*$/;

export function isValidLemma(lemma: string): boolean {
  return lemma.length <= 40 && LEMMA_PATTERN.test(lemma);
}

/** Path of a word's dictionary page. */
export function wordHref(lemma: string): string {
  return `/words/${encodeURIComponent(lemma)}`;
}
