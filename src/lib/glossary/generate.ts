import { FinishReason } from "@google/genai";
import { fastModels, generateGeminiJson, toResponseSchema } from "@/lib/ai/gemini";
import { glossaryKey } from "@/lib/glossary/tokens";
import { glossaryBatchSchema, lexemeBatchSchema, type GlossaryBatch, type LexemeBatch } from "@/lib/glossary/schemas";
import type { BilingualExample, GlossaryEntries, GlossaryEntry, WordFamilyItem } from "@/lib/glossary/types";

/** Words per Gemini request: the answer stays far below the output limit. */
export const GLOSSARY_BATCH_SIZE = 80;
/** Dictionary entries per Gemini request; each one is much longer than a glossary line. */
export const LEXEME_BATCH_SIZE = 12;
/** Requests in flight at once, to stay inside per-minute quotas. */
const CONCURRENCY = 3;

// Short, so an overloaded fast model hands over to the main one in time.
const FIRST_MODEL_TIMEOUT_MS = 30_000;
/** The longest one request can take; a batch is only started if it can finish before the caller's deadline. */
export const GEMINI_REQUEST_MAX_MS = 110_000;
const TOTAL_TIMEOUT_MS = GEMINI_REQUEST_MAX_MS;

const STOP_MESSAGES: Partial<Record<FinishReason, string>> = {
  [FinishReason.MAX_TOKENS]: "Câu trả lời của Gemini bị cắt giữa chừng. Vui lòng thử lại.",
  [FinishReason.SAFETY]: "Gemini chặn nội dung này vì lý do an toàn.",
  [FinishReason.PROHIBITED_CONTENT]: "Gemini chặn nội dung này vì lý do an toàn.",
};
const TIMEOUT_MESSAGE = "Gemini phản hồi quá chậm nên đã dừng chờ. Vui lòng thử lại sau ít phút.";
const BLOCKED_MESSAGE = "Gemini từ chối xử lý nội dung này.";

const glossaryResponseSchema = toResponseSchema(glossaryBatchSchema);
const lexemeResponseSchema = toResponseSchema(lexemeBatchSchema);

const GLOSSARY_SYSTEM = `You write a pop-up glossary for Vietnamese learners of English reading a news article.
For every word in the list, give its meaning AS USED IN THIS ARTICLE, not a list of dictionary senses.

Rules:
- Return exactly one entry per listed word, with "word" copied exactly from the list.
- lemma: the dictionary form in lower case (running -> run, cities -> city, Vietnam's -> vietnam, better -> good only when it means "good"). For names keep the usual spelling (Vietnam, Hanoi, BYD).
- kind: "word" for nouns, verbs, adjectives and adverbs a learner would look up; "function" for articles, pronouns, prepositions, conjunctions, auxiliaries and other grammar words; "name" for people, places, organisations, brands and abbreviations; "other" for anything else.
- meaningVi: short natural Vietnamese (2-8 words) that fits the sentence. For a "function" word, give the meaning or role it has here (e.g. "của", "đã (thì quá khứ)"). For a "name", say who or what it is in a few words (e.g. "Hà Nội (thủ đô Việt Nam)"). Do not invent facts beyond the article.
- ipa: IPA of the word as written, between slashes. Empty string for names you are not sure how to say.
- pos: part of speech in English, as used here.`;

const LEXEME_SYSTEM = `You write entries of an English learner's dictionary for Vietnamese speakers.
Each entry is for one lemma. Be accurate, simple and natural; Vietnamese must read like a good bilingual dictionary.

Rules:
- Return exactly one entry per listed lemma, with "lemma" copied exactly.
- Cover the common senses, starting with the senses given as "seen in articles".
- synonyms and antonyms: single common words in lower case; antonyms empty when there is no real opposite.
- wordFamily: other words built on the same root, not the lemma itself.
- examples: three short, natural sentences at B1-B2 level, each with a faithful Vietnamese translation.
- cefrLevel: the usual CEFR level of the lemma's main sense.
- usageNoteVi: one practical tip in Vietnamese (common mistake, preposition, register), or an empty string.`;

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

const clip = (value: string, max: number) => value.trim().replace(/\s+/g, " ").slice(0, max);

/** Turns one batch answer into glossary entries, keeping only words that were asked for. */
export function toGlossaryEntries(batch: GlossaryBatch, requested: string[]): GlossaryEntries {
  const wanted = new Set(requested);
  const entries: GlossaryEntries = {};
  for (const raw of batch.entries) {
    const key = glossaryKey(raw.word.trim());
    const meaningVi = clip(raw.meaningVi, 160);
    if (!wanted.has(key) || entries[key] || !meaningVi) continue;
    const lemma = clip(raw.lemma, 60) || key;
    const ipa = clip(raw.ipa, 60);
    entries[key] = {
      lemma: raw.kind === "name" ? lemma : glossaryKey(lemma),
      pos: clip(raw.pos, 40).toLowerCase(),
      kind: raw.kind,
      ipa: ipa ? ipa : null,
      meaningVi,
    };
  }
  return entries;
}

export interface GeneratedGlossary {
  entries: GlossaryEntries;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** First error of a batch that failed; the other batches are still kept. */
  error?: Error;
}

export interface GenerateOptions {
  /** Epoch ms. Batches that could not finish by then are not started, and their words stay missing. */
  deadline?: number;
}

/** Asks Gemini for the in-context meaning of each word (glossary keys) of an article. */
export async function generateGlossary(
  sentences: string[],
  keys: string[],
  { deadline = Infinity }: GenerateOptions = {}
): Promise<GeneratedGlossary> {
  const article = sentences.map((s, i) => `${i + 1}. ${s}`).join("\n");
  const result: GeneratedGlossary = { entries: {}, model: "", inputTokens: 0, outputTokens: 0 };

  const ask = async (words: string[]) => {
    const answer = await generateGeminiJson({
      models: fastModels(),
      systemInstruction: GLOSSARY_SYSTEM,
      contents: `ARTICLE:\n${article}\n\nWORDS:\n${words.join("\n")}`,
      schema: glossaryBatchSchema,
      responseJsonSchema: glossaryResponseSchema,
      maxOutputTokens: 16384,
      firstModelTimeoutMs: FIRST_MODEL_TIMEOUT_MS,
      totalTimeoutMs: TOTAL_TIMEOUT_MS,
      stopMessages: STOP_MESSAGES,
      timeoutMessage: TIMEOUT_MESSAGE,
      blockedMessage: BLOCKED_MESSAGE,
    });
    Object.assign(result.entries, toGlossaryEntries(answer.data, words));
    result.model ||= answer.model;
    result.inputTokens += answer.inputTokens;
    result.outputTokens += answer.outputTokens;
  };

  const tryAsk = async (words: string[]) => {
    if (Date.now() + TOTAL_TIMEOUT_MS > deadline) return;
    try {
      await ask(words);
    } catch (error) {
      result.error ??= error instanceof Error ? error : new Error(String(error));
    }
  };

  await mapLimit(chunk(keys, GLOSSARY_BATCH_SIZE), CONCURRENCY, tryAsk);
  // Models now and then skip a word or two; ask once more for those.
  const missing = keys.filter((k) => !result.entries[k]);
  if (missing.length > 0 && missing.length < keys.length) {
    await mapLimit(chunk(missing, GLOSSARY_BATCH_SIZE), CONCURRENCY, tryAsk);
  }
  if (Object.keys(result.entries).length === 0 && result.error) throw result.error;
  return result;
}

export interface LexemeDraft {
  lemma: string;
  pos: string | null;
  ipa: string | null;
  cefrLevel: "A1" | "A2" | "B1" | "B2" | "C1" | "C2";
  meaningVi: string;
  definitionEn: string | null;
  synonyms: string[];
  antonyms: string[];
  wordFamily: WordFamilyItem[];
  collocations: BilingualExample[];
  examples: BilingualExample[];
  usageNoteVi: string | null;
}

const SINGLE_WORD = /^[a-z]+(?:['-][a-z]+)*$/;
function wordList(values: string[], exclude: string, max: number): string[] {
  const out = new Set<string>();
  for (const value of values) {
    const word = glossaryKey(value.trim());
    if (word !== exclude && SINGLE_WORD.test(word)) out.add(word);
  }
  return [...out].slice(0, max);
}
function examples(values: BilingualExample[], max: number): BilingualExample[] {
  return values
    .map((e) => ({ en: clip(e.en, 300), vi: clip(e.vi, 300) }))
    .filter((e) => e.en && e.vi)
    .slice(0, max);
}

/** Turns one batch answer into dictionary entries, keeping only lemmas that were asked for. */
export function toLexemeDrafts(batch: LexemeBatch, requested: string[]): LexemeDraft[] {
  const wanted = new Set(requested);
  const seen = new Set<string>();
  const drafts: LexemeDraft[] = [];
  for (const raw of batch.entries) {
    const lemma = glossaryKey(raw.lemma.trim());
    const meaningVi = clip(raw.meaningVi, 300);
    if (!wanted.has(lemma) || seen.has(lemma) || !meaningVi) continue;
    seen.add(lemma);
    drafts.push({
      lemma,
      pos: clip(raw.pos, 60).toLowerCase() || null,
      ipa: clip(raw.ipa, 80) || null,
      cefrLevel: raw.cefrLevel,
      meaningVi,
      definitionEn: clip(raw.definitionEn, 400) || null,
      synonyms: wordList(raw.synonyms, lemma, 6),
      antonyms: wordList(raw.antonyms, lemma, 4),
      wordFamily: raw.wordFamily
        .map((f) => ({ word: glossaryKey(clip(f.word, 40)), pos: clip(f.pos, 40).toLowerCase(), meaningVi: clip(f.meaningVi, 160) }))
        .filter((f) => SINGLE_WORD.test(f.word) && f.word !== lemma && f.meaningVi)
        .slice(0, 6),
      collocations: examples(raw.collocations, 5),
      examples: examples(raw.examples, 3),
      usageNoteVi: clip(raw.usageNoteVi, 400) || null,
    });
  }
  return drafts;
}

export interface LexemeRequest {
  lemma: string;
  /** Meanings this lemma had in the site's articles, to start with the right sense. */
  seen: Pick<GlossaryEntry, "pos" | "meaningVi">[];
}

export interface GeneratedLexemes {
  drafts: LexemeDraft[];
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** First error of a batch that failed; the other batches are still kept. */
  error?: Error;
}

/** Asks Gemini for full dictionary entries of the given lemmas. */
export async function generateLexemes(requests: LexemeRequest[]): Promise<GeneratedLexemes> {
  const result: GeneratedLexemes = { drafts: [], model: "", inputTokens: 0, outputTokens: 0 };
  await mapLimit(chunk(requests, LEXEME_BATCH_SIZE), CONCURRENCY, async (batch) => {
    try {
      await askBatch(batch);
    } catch (error) {
      result.error ??= error instanceof Error ? error : new Error(String(error));
    }
  });
  if (result.drafts.length === 0 && result.error) throw result.error;
  return result;

  async function askBatch(batch: LexemeRequest[]) {
    const lines = batch.map(({ lemma, seen }) => {
      const senses = seen
        .slice(0, 3)
        .map((s) => `${s.pos}: ${s.meaningVi}`)
        .join(" | ");
      return senses ? `${lemma} (seen in articles: ${senses})` : lemma;
    });
    const answer = await generateGeminiJson({
      models: fastModels(),
      systemInstruction: LEXEME_SYSTEM,
      contents: `LEMMAS:\n${lines.join("\n")}`,
      schema: lexemeBatchSchema,
      responseJsonSchema: lexemeResponseSchema,
      maxOutputTokens: 16384,
      firstModelTimeoutMs: FIRST_MODEL_TIMEOUT_MS,
      totalTimeoutMs: TOTAL_TIMEOUT_MS,
      stopMessages: STOP_MESSAGES,
      timeoutMessage: TIMEOUT_MESSAGE,
      blockedMessage: BLOCKED_MESSAGE,
    });
    result.drafts.push(...toLexemeDrafts(answer.data, batch.map((b) => b.lemma)));
    result.model ||= answer.model;
    result.inputTokens += answer.inputTokens;
    result.outputTokens += answer.outputTokens;
  }
}
