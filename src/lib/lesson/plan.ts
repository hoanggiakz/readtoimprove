import { z } from 'zod/v4';
import type { VocabularyKind } from '@prisma/client';

/**
 * A lesson of an article: one or two grammar structures it uses, explained in
 * Vietnamese, and the phrasal verbs and fixed expressions it uses, added to
 * its Word Bank. Written by AI (Muse through the job queue, or Meta/Gemini),
 * then checked against the article's own sentences here.
 */

/** Bump to make every article's lesson out of date (for a new prompt). */
export const LESSON_VERSION = 4;
export const MAX_GRAMMAR_POINTS = 2;
export const MAX_PHRASES = 12;

const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;

/** Phrases a B1 learner already knows; left out even when the AI picks them. */
export const BASIC_PHRASES = [
  'according to',
  'as well as',
  'rather than',
  'instead of',
  'because of',
  'such as',
  'in order to',
  'more than',
  'at the end of',
  'come from',
  'ask for',
  'focus on',
  'based on',
  'up to',
  'look for',
  'a lot of',
  'at the same time',
  'for example',
  'so far',
  'in addition',
];
const BASIC = new Set(BASIC_PHRASES);
export const LESSON_PHRASE_KINDS = ['phrasal_verb', 'fixed_expression'] as const;

const example = {
  exampleEn: z.string().describe('A new short example sentence (not from the article)'),
  exampleVi: z.string().describe('Its faithful Vietnamese translation'),
};

/** What the AI returns for one article. */
export const lessonOutputSchema = z.object({
  grammarPoints: z
    .array(
      z.object({
        sentence: z.number().int().describe('Number of the sentence in ARTICLE that uses the structure'),
        quote: z.string().describe('The words of that sentence that show the structure, copied exactly'),
        title: z.string().describe('Short Vietnamese name of the structure'),
        pattern: z.string().describe('The structure as a formula, e.g. "S + have/has been + V3"'),
        explanationVi: z.string().describe('2-4 short Vietnamese sentences explaining the structure'),
        ...example,
      })
    )
    .describe(`1-${MAX_GRAMMAR_POINTS} grammar structures`),
  phrases: z
    .array(
      z.object({
        sentence: z.number().int().describe('Number of the sentence in ARTICLE that uses the phrase'),
        text: z.string().describe('The phrase exactly as written in that sentence, one unbroken run of words'),
        lemma: z.string().describe('Dictionary form in lower case: "took over" -> "take over"'),
        kind: z.enum(LESSON_PHRASE_KINDS),
        meaningVi: z.string().describe('Short Vietnamese meaning as used in the article'),
        ipa: z.string().describe('IPA of the lemma between slashes'),
        cefrLevel: z.enum(CEFR_LEVELS),
        ...example,
      })
    )
    .describe(`Up to ${MAX_PHRASES} phrasal verbs and fixed expressions`),
});
export type LessonOutput = z.infer<typeof lessonOutputSchema>;

export const LESSON_SYSTEM = `You prepare a short lesson for Vietnamese learners of English who read the news article below.

1. grammarPoints: pick the ${MAX_GRAMMAR_POINTS} (at least 1) most useful grammar structures the article actually uses, e.g. a passive form, a reduced relative clause, a participle clause, a conditional, inversion, a cleft sentence, reported speech, "the more ... the more". Prefer structures a B1-B2 learner finds hard and can reuse; skip trivial ones (plain present simple, articles, plurals).
- sentence: the number of the sentence in ARTICLE. quote: the words of that sentence that show the structure, copied exactly (same spelling, case and punctuation), no longer than needed.
- Name and explain the structure the way grammar books do, and be exact: e.g. "Should + S + V" inversion is the first conditional, not the second.
- title: a short Vietnamese name of the structure (e.g. "Mệnh đề quan hệ rút gọn"). pattern: the structure as a formula (e.g. "N + V-ing/V3 (thay cho who/which + V)").
- explanationVi: 2-4 short Vietnamese sentences: what the structure does, when it is used and how it is built, pointing to the quote.
- exampleEn / exampleVi: one new short example sentence using the structure, with a faithful Vietnamese translation.

2. phrases: up to ${MAX_PHRASES} phrasal verbs (take over, hinge on, push back) and fixed expressions (in charge of, strike a balance, on the sidelines of, in line with) that the article uses and a learner should learn as a whole.
- Pick only units a learner's dictionary lists as one entry or a set phrase: phrasal verbs (result in, call for), prepositional phrases (in response to, as of, until further notice), idioms, and strong fixed collocations (take effect, raise concerns).
- Leave out free combinations whose words keep their ordinary meaning and that only fit this article: "per transaction", "across the city", "on the import side", "rank near the top", "set thresholds for", "face penalties". Also leave out single words and names.
- Leave out noun phrases and terms (noun + noun, adjective + noun), even common or technical ones: "press conference", "trading session", "administrative procedures", "open market operations", "economic growth", "at reasonable costs". Those belong in the word list, not here. A phrase here works like a verb, a preposition, a linking word or an idiom.
- Leave out basic phrases a B1 learner already knows (${BASIC_PHRASES.slice(0, 12).join(', ')}…) and plain combinations that are not set phrases ("keep working", "made from", "hundreds of thousands of"). Choose phrases at B1-C1 level; a phrase you would rate A1 or A2 does not belong here.
- Fewer good phrases are better than twelve weak ones.
- Leave out phrases listed under ALREADY IN THE WORD BANK.
- text: the phrase exactly as written in that sentence, one unbroken run of words (leave out a phrasal verb split by its object, like "pushed the plan back").
- lemma: dictionary form in lower case ("took over" -> "take over", "was in charge of" -> "in charge of").
- kind: "phrasal_verb" for a verb with its particle(s), in any form ("Looking ahead," -> look ahead, phrasal_verb); "fixed_expression" for every other fixed phrase or idiom.
- meaningVi: short natural Vietnamese meaning of the phrase IN THIS SENTENCE (a phrase with several senses gets the one used here, e.g. "turned to begging" -> "sa vào, đành phải"), starting in lower case unless it starts with a name. ipa: IPA of the lemma between slashes. cefrLevel: the usual CEFR level of the phrase.
- exampleEn / exampleVi: one new short example sentence with its Vietnamese translation.

Vietnamese must have full diacritics and read naturally.`;

/** The user message: the numbered article, then the Word Bank items it already has. */
export function lessonPrompt(sentences: string[], known: string[]): string {
  const article = sentences.map((s, i) => `${i + 1}. ${s}`).join('\n');
  const bank = known.length > 0 ? known.map((k) => `- ${k}`).join('\n') : '(none)';
  return `ARTICLE:\n${article}\n\nALREADY IN THE WORD BANK:\n${bank}`;
}

/** A grammar point as stored and shown. */
export const storedGrammarPointSchema = z.object({
  sentenceId: z.string(),
  /** Exact slice of the sentence, from start to end. */
  quote: z.string(),
  start: z.number().int(),
  end: z.number().int(),
  title: z.string(),
  pattern: z.string(),
  explanationVi: z.string(),
  exampleEn: z.string(),
  exampleVi: z.string(),
});
export type StoredGrammarPoint = z.infer<typeof storedGrammarPointSchema>;

/** Stored grammar points, without any that do not read (written by an older version). */
export function readGrammarPoints(raw: unknown): StoredGrammarPoint[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const parsed = storedGrammarPointSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

export interface LessonSentence {
  id: string;
  textEn: string;
  /** Word Bank items marked in it that stay. */
  highlights: Array<{ startOffset: number; endOffset: number }>;
}

export interface PlannedPhrase {
  sentenceId: string;
  startOffset: number;
  endOffset: number;
  highlightedText: string;
  lemma: string;
  kind: Extract<VocabularyKind, 'PHRASAL_VERB' | 'FIXED_EXPRESSION'>;
  meaningVi: string;
  ipa: string | null;
  cefrLevel: (typeof CEFR_LEVELS)[number];
  exampleEn: string | null;
  exampleVi: string | null;
}

export interface LessonPlan {
  grammar: StoredGrammarPoint[];
  phrases: PlannedPhrase[];
  /** Grammar quotes and phrases left out, with why, for the worker's answer. */
  dropped: string[];
}

/** Same length as the input, so an index found in it is an index of the original. */
function fold(text: string): string {
  return text.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s/g, ' ');
}

const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * Where `quote` is in `text`, ignoring case and curly quotes; with `wholeWords`
 * only a match that does not start or end inside a word. The first match that
 * `free` accepts.
 */
export function findQuote(
  text: string,
  quote: string,
  { wholeWords = false, free = () => true }: { wholeWords?: boolean; free?: (start: number, end: number) => boolean } = {}
): { start: number; end: number } | null {
  const haystack = fold(text);
  const tries = [quote.trim(), quote.trim().replace(/[\s.,;:!?"'”’]+$/u, '')].filter(Boolean);
  for (const needle of new Set(tries.map(fold))) {
    for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
      const end = at + needle.length;
      if (wholeWords && ((at > 0 && WORD_CHAR.test(text[at - 1])) || (end < text.length && WORD_CHAR.test(text[end])))) continue;
      if (free(at, end)) return { start: at, end };
    }
  }
  return null;
}

function clip(value: string, max: number): string {
  return value.trim().replace(/\s+/g, ' ').slice(0, max);
}

/** The sentence the AI named first, then the others, so a wrong number does not lose a good quote. */
function sentencesFrom(sentences: LessonSentence[], number: number): LessonSentence[] {
  const named = sentences[number - 1];
  return named ? [named, ...sentences.filter((s) => s !== named)] : sentences;
}

/**
 * Checks an AI lesson against the article as it is now: each grammar quote
 * must be in the article, and each phrase must be found as whole words that
 * no Word Bank item covers, once per lemma and not already in the Word Bank.
 */
export function planLesson(output: LessonOutput, sentences: LessonSentence[], knownLemmas: Iterable<string>): LessonPlan {
  const dropped: string[] = [];
  const grammar: StoredGrammarPoint[] = [];

  for (const point of output.grammarPoints) {
    if (grammar.length >= MAX_GRAMMAR_POINTS) break;
    const title = clip(point.title, 120);
    const explanationVi = clip(point.explanationVi, 1500);
    if (!title || !explanationVi || !point.quote.trim()) {
      dropped.push(`grammar "${clip(point.quote, 60)}": title, quote and explanationVi are required`);
      continue;
    }
    let found: { sentence: LessonSentence; start: number; end: number } | null = null;
    for (const sentence of sentencesFrom(sentences, point.sentence)) {
      const at = findQuote(sentence.textEn, point.quote);
      if (at) {
        found = { sentence, ...at };
        break;
      }
    }
    if (!found) {
      dropped.push(`grammar "${clip(point.quote, 60)}": quote is not in the article`);
      continue;
    }
    grammar.push({
      sentenceId: found.sentence.id,
      quote: found.sentence.textEn.slice(found.start, found.end),
      start: found.start,
      end: found.end,
      title,
      pattern: clip(point.pattern, 200),
      explanationVi,
      exampleEn: clip(point.exampleEn, 500),
      exampleVi: clip(point.exampleVi, 500),
    });
  }

  const known = new Set([...knownLemmas].map((l) => l.trim().toLowerCase()));
  const taken = new Map(sentences.map((s) => [s.id, s.highlights.map((h) => [h.startOffset, h.endOffset] as const)]));
  const phrases: PlannedPhrase[] = [];

  for (const phrase of output.phrases) {
    if (phrases.length >= MAX_PHRASES) break;
    const lemma = clip(phrase.lemma, 100).toLowerCase();
    const meaningVi = clip(phrase.meaningVi, 500);
    const label = `phrase "${clip(phrase.text, 60)}"`;
    if (!lemma || !meaningVi || !/\s/.test(lemma)) {
      dropped.push(`${label}: needs a lemma of two or more words and a meaningVi`);
      continue;
    }
    if (BASIC.has(lemma) || phrase.cefrLevel === 'A1' || phrase.cefrLevel === 'A2') {
      dropped.push(`${label}: too basic for this list`);
      continue;
    }
    if (known.has(lemma)) {
      dropped.push(`${label}: already in the Word Bank`);
      continue;
    }
    let found: { sentence: LessonSentence; start: number; end: number } | null = null;
    for (const sentence of sentencesFrom(sentences, phrase.sentence)) {
      const spans = taken.get(sentence.id) ?? [];
      const at = findQuote(sentence.textEn, phrase.text, {
        wholeWords: true,
        free: (start, end) => spans.every(([s, e]) => end <= s || start >= e),
      });
      if (at) {
        found = { sentence, ...at };
        break;
      }
    }
    if (!found) {
      dropped.push(`${label}: not in the article as written, or a Word Bank item already covers it`);
      continue;
    }
    known.add(lemma);
    taken.get(found.sentence.id)?.push([found.start, found.end]);
    phrases.push({
      sentenceId: found.sentence.id,
      startOffset: found.start,
      endOffset: found.end,
      highlightedText: found.sentence.textEn.slice(found.start, found.end),
      lemma,
      kind: phrase.kind === 'phrasal_verb' ? 'PHRASAL_VERB' : 'FIXED_EXPRESSION',
      meaningVi,
      ipa: phrase.ipa.trim() ? clip(phrase.ipa, 100) : null,
      cefrLevel: phrase.cefrLevel,
      exampleEn: phrase.exampleEn.trim() ? clip(phrase.exampleEn, 1000) : null,
      exampleVi: phrase.exampleVi.trim() ? clip(phrase.exampleVi, 1000) : null,
    });
  }

  return { grammar, phrases, dropped };
}
