/**
 * Word-by-word checking for dictation: the learner hears a sentence and types
 * it, and each word of the sentence is marked right, nearly right (a small
 * spelling slip), wrong or missing, with the words typed that were not in it.
 * Case and punctuation do not count.
 */

/** A word, with digits, inner apostrophes, decimal points and a trailing %: don't, 15.5%, VND21.49. Hyphens split words. */
const WORD = /[\p{L}\p{N}]+(?:['’.,][\p{L}\p{N}]+)*%?/gu;

export interface DictationWord {
  /** As written in the sentence. */
  text: string;
  /** What is compared: lower case, straight apostrophes, no dots in U.S., no commas in 21,000. */
  key: string;
}

export function normalizeWord(word: string): string {
  return word
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/(\p{L})\.(?=\p{L})/gu, '$1')
    .replace(/(\d),(?=\d{3}\b)/g, '$1');
}

export function dictationWords(text: string): DictationWord[] {
  return [...text.matchAll(WORD)].map((m) => ({ text: m[0], key: normalizeWord(m[0]) }));
}

export type DictationMark =
  | { type: 'correct'; expected: string }
  /** One or two letters off: counted as a slip, not as right. */
  | { type: 'typo'; expected: string; typed: string }
  | { type: 'wrong'; expected: string; typed: string }
  | { type: 'missing'; expected: string }
  | { type: 'extra'; typed: string };

export interface DictationResult {
  marks: DictationMark[];
  /** Words of the sentence. */
  total: number;
  correct: number;
  typos: number;
  /** Share of the sentence's words typed exactly, 0 to 1. */
  accuracy: number;
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length];
}

/** A small spelling slip: letters only, and long enough (5+) that one letter off still names the word, so its/it's is not one. */
export function isTypo(expected: string, typed: string): boolean {
  if (expected === typed || !/^[\p{L}']+$/u.test(expected) || !/^[\p{L}']+$/u.test(typed)) return false;
  const length = Math.max(expected.length, typed.length);
  if (length < 5) return false;
  return editDistance(expected, typed) <= (length >= 8 ? 2 : 1);
}

/**
 * Lines the typed words up with the sentence's words (fewest changes first),
 * so one missing word does not make every word after it wrong.
 */
export function checkDictation(sentence: string, typed: string): DictationResult {
  const expected = dictationWords(sentence);
  const given = dictationWords(typed);
  const n = expected.length;
  const m = given.length;

  // cost[i][j]: cheapest way to match the first i expected words with the first j typed ones.
  const cost: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  const step = (a: DictationWord, b: DictationWord) => (a.key === b.key ? 0 : isTypo(a.key, b.key) ? 0.5 : 1);
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      cost[i][j] = Math.min(cost[i - 1][j - 1] + step(expected[i - 1], given[j - 1]), cost[i - 1][j] + 1, cost[i][j - 1] + 1);
    }
  }

  const marks: DictationMark[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && cost[i][j] === cost[i - 1][j - 1] + step(expected[i - 1], given[j - 1])) {
      const a = expected[i - 1];
      const b = given[j - 1];
      if (a.key === b.key) marks.push({ type: 'correct', expected: a.text });
      else if (isTypo(a.key, b.key)) marks.push({ type: 'typo', expected: a.text, typed: b.text });
      else marks.push({ type: 'wrong', expected: a.text, typed: b.text });
      i--;
      j--;
    } else if (i > 0 && cost[i][j] === cost[i - 1][j] + 1) {
      marks.push({ type: 'missing', expected: expected[i - 1].text });
      i--;
    } else {
      marks.push({ type: 'extra', typed: given[j - 1].text });
      j--;
    }
  }
  marks.reverse();

  const correct = marks.filter((mark) => mark.type === 'correct').length;
  const typos = marks.filter((mark) => mark.type === 'typo').length;
  return { marks, total: n, correct, typos, accuracy: n === 0 ? 1 : correct / n };
}
