import { describe, expect, it } from 'vitest';
import { checkDictation, dictationWords, isTypo, normalizeWord } from '@/lib/dictation';

const types = (sentence: string, typed: string) => checkDictation(sentence, typed).marks.map((m) => m.type);

describe('dictationWords', () => {
  it('keeps numbers, amounts and contractions whole and splits on hyphens', () => {
    expect(dictationWords("Credit hit VND21.49 quadrillion, up 15.5%; it's non-performing.").map((w) => w.text)).toEqual([
      'Credit',
      'hit',
      'VND21.49',
      'quadrillion',
      'up',
      '15.5%',
      "it's",
      'non',
      'performing',
    ]);
  });

  it('compares without case, curly apostrophes, dots in abbreviations or thousands commas', () => {
    expect(normalizeWord('Vietnam’s')).toBe("vietnam's");
    expect(normalizeWord('U.S')).toBe('us');
    expect(normalizeWord('21,000')).toBe('21000');
    expect(normalizeWord('21.49')).toBe('21.49');
  });
});

describe('checkDictation', () => {
  it('accepts a sentence typed right, whatever the case and punctuation', () => {
    const result = checkDictation('The State Bank of Vietnam kept its rates unchanged.', 'the state bank of vietnam kept its rates unchanged');
    expect(result).toMatchObject({ total: 9, correct: 9, typos: 0, accuracy: 1 });
  });

  it('marks one missing word without making the words after it wrong', () => {
    expect(types('Banks kept rates unchanged this year.', 'Banks kept unchanged this year')).toEqual([
      'correct',
      'correct',
      'missing',
      'correct',
      'correct',
      'correct',
    ]);
  });

  it('marks a wrong word, an extra word and a small spelling slip', () => {
    const result = checkDictation('Credit growth reached a record.', 'Credit grouth has reached the record');
    expect(result.marks).toEqual([
      { type: 'correct', expected: 'Credit' },
      { type: 'typo', expected: 'growth', typed: 'grouth' },
      { type: 'extra', typed: 'has' },
      { type: 'correct', expected: 'reached' },
      { type: 'wrong', expected: 'a', typed: 'the' },
      { type: 'correct', expected: 'record' },
    ]);
    expect(result).toMatchObject({ total: 5, correct: 3, typos: 1, accuracy: 0.6 });
  });

  it('counts everything missing when nothing is typed', () => {
    expect(checkDictation('Two words.', '')).toMatchObject({ total: 2, correct: 0, accuracy: 0 });
    expect(types('Two words.', '   ')).toEqual(['missing', 'missing']);
  });

  it('treats numbers as exact', () => {
    expect(types('It rose 15.5%.', 'It rose 15.6%')).toEqual(['correct', 'correct', 'wrong']);
  });
});

describe('isTypo', () => {
  it('allows one letter off in a word of 5 to 7 letters and two in a longer one', () => {
    expect(isTypo('growth', 'grouth')).toBe(true);
    expect(isTypo('liquidity', 'liqudty')).toBe(true);
    expect(isTypo('rate', 'rates')).toBe(true);
  });

  it('never calls a short word, a different number or a word far off a typo', () => {
    expect(isTypo('a', 'the')).toBe(false);
    expect(isTypo('its', "it's")).toBe(false);
    expect(isTypo('2026', '2027')).toBe(false);
    expect(isTypo('growth', 'rates')).toBe(false);
  });
});
