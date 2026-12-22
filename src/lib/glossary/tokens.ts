/**
 * Splits English text into words and the text between them. Shared by the
 * server (to list an article's words for the glossary) and the reader (to make
 * each word tappable), so both always agree on what a word is.
 *
 * A word is a run of letters of any script (café, Phạm), with inner
 * apostrophes (don't, Vietnam's) and hyphens (well-known) kept inside it.
 * Numbers are not words.
 */
const WORD_PATTERN = /\p{L}[\p{L}\p{M}]*(?:['’]\p{L}[\p{L}\p{M}]*)*(?:-\p{L}[\p{L}\p{M}]*(?:['’]\p{L}[\p{L}\p{M}]*)*)*/gu;

export interface TextToken {
  text: string;
  /** Offset of the token in the text it came from. */
  start: number;
  isWord: boolean;
}

export function tokenize(text: string): TextToken[] {
  const tokens: TextToken[] = [];
  let last = 0;
  for (const match of text.matchAll(WORD_PATTERN)) {
    const start = match.index;
    if (start > last) tokens.push({ text: text.slice(last, start), start: last, isWord: false });
    tokens.push({ text: match[0], start, isWord: true });
    last = start + match[0].length;
  }
  if (last < text.length) tokens.push({ text: text.slice(last), start: last, isWord: false });
  return tokens;
}

/** The glossary key of a word as written: lower case, with a straight apostrophe. */
export function glossaryKey(word: string): string {
  return word.replace(/’/g, "'").toLowerCase();
}

/** Every distinct word of the texts, as glossary keys, in order of first appearance. */
export function collectGlossaryKeys(texts: string[]): string[] {
  const keys = new Set<string>();
  for (const text of texts) {
    for (const token of tokenize(text)) {
      if (token.isWord) keys.add(glossaryKey(token.text));
    }
  }
  return [...keys];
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
