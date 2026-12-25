import { FinishReason } from "@google/genai";
import type { z } from "zod/v4";
import { AiGenerationError, fastModels, generateGeminiJson, isAiConfigured, toResponseSchema } from "@/lib/ai/gemini";
import { generateMetaJson, isMetaConfigured, metaStudyModel, type MetaReasoningEffort } from "@/lib/ai/meta";
import { glossaryKey } from "@/lib/glossary/tokens";
import { glossaryBatchSchema, lexemeBatchSchema, type GlossaryBatch, type LexemeBatch } from "@/lib/glossary/schemas";
import type { BilingualExample, GlossaryEntries, GlossaryEntry, WordFamilyItem } from "@/lib/glossary/types";

/** Words per AI request: the answer stays far below the output limit. */
export const GLOSSARY_BATCH_SIZE = 80;
/** Dictionary entries per AI request; each one is much longer than a glossary line. */
export const LEXEME_BATCH_SIZE = 12;
/** Requests in flight at once, to stay inside per-minute quotas. */
const CONCURRENCY = 3;

// Short, so an overloaded fast model hands over to the main one in time.
const FIRST_MODEL_TIMEOUT_MS = 30_000;
/** The longest one request can take; a batch is only started if it can finish before the caller's deadline. */
export const AI_REQUEST_MAX_MS = 110_000;
const TOTAL_TIMEOUT_MS = AI_REQUEST_MAX_MS;

/** Time Meta gets before Gemini takes over; what is left of AI_REQUEST_MAX_MS goes to Gemini. */
const META_TIMEOUT_MS = 80_000;
/** Gemini is not worth starting with less time than this. */
const MIN_FALLBACK_MS = 25_000;
/** Reasoning tokens are billed as output; a glossary needs little thought. */
const META_REASONING_EFFORT: MetaReasoningEffort = "low";
/** Room for the answer plus the model's reasoning, which counts towards the limit. */
const META_MAX_COMPLETION_TOKENS = 32_768;

export type StudyDataProvider = "meta" | "gemini" | "queue";

/**
 * Who writes glossaries and dictionary entries. STUDY_DATA_AI picks one;
 * unset, Meta when MODEL_API_KEY is there, otherwise Gemini. "queue" hands the
 * background work to an outside worker through /api/ai-jobs (src/lib/ai-jobs).
 */
export function studyDataProvider(): StudyDataProvider {
  const chosen = process.env.STUDY_DATA_AI?.trim().toLowerCase();
  if (chosen === "meta" || chosen === "gemini" || chosen === "queue") return chosen;
  return isMetaConfigured() ? "meta" : "gemini";
}

/**
 * The AI this server calls itself. In queue mode that is still needed for an
 * admin's "make it now" buttons: Meta when it has a key, otherwise Gemini.
 */
function directProvider(): "meta" | "gemini" {
  const provider = studyDataProvider();
  if (provider !== "queue") return provider;
  return isMetaConfigured() ? "meta" : "gemini";
}

const STOP_MESSAGES: Partial<Record<FinishReason, string>> = {
  [FinishReason.MAX_TOKENS]: "Câu trả lời của Gemini bị cắt giữa chừng. Vui lòng thử lại.",
  [FinishReason.SAFETY]: "Gemini chặn nội dung này vì lý do an toàn.",
  [FinishReason.PROHIBITED_CONTENT]: "Gemini chặn nội dung này vì lý do an toàn.",
};
const TIMEOUT_MESSAGE = "Gemini phản hồi quá chậm nên đã dừng chờ. Vui lòng thử lại sau ít phút.";
const BLOCKED_MESSAGE = "Gemini từ chối xử lý nội dung này.";

export const glossaryResponseSchema = toResponseSchema(glossaryBatchSchema);
export const lexemeResponseSchema = toResponseSchema(lexemeBatchSchema);

interface StudyJsonRequest<T> {
  system: string;
  user: string;
  schema: z.ZodType<T>;
  responseJsonSchema: Record<string, unknown>;
  schemaName: string;
}

interface StudyJsonResult<T> {
  data: T;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

function askGemini<T>(req: StudyJsonRequest<T>, totalTimeoutMs: number): Promise<StudyJsonResult<T>> {
  return generateGeminiJson({
    models: fastModels(),
    systemInstruction: req.system,
    contents: req.user,
    schema: req.schema,
    responseJsonSchema: req.responseJsonSchema,
    maxOutputTokens: 16384,
    firstModelTimeoutMs: Math.min(FIRST_MODEL_TIMEOUT_MS, totalTimeoutMs),
    totalTimeoutMs,
    stopMessages: STOP_MESSAGES,
    timeoutMessage: TIMEOUT_MESSAGE,
    blockedMessage: BLOCKED_MESSAGE,
  });
}

/**
 * One JSON request to the study-data AI, finished within AI_REQUEST_MAX_MS.
 * When Meta is overloaded, rate limited, slow or answers badly, Gemini gets the
 * time that is left. A wrong Meta key or used-up credit is not hidden that way:
 * it needs a person. When Gemini fails too, Meta's error is the one returned,
 * because Meta's state is what decides whether the job should go on.
 */
export async function askStudyJson<T>(req: StudyJsonRequest<T>): Promise<StudyJsonResult<T>> {
  if (directProvider() === "gemini") return askGemini(req, TOTAL_TIMEOUT_MS);

  const started = Date.now();
  try {
    return await generateMetaJson({
      model: metaStudyModel(),
      system: req.system,
      user: req.user,
      schema: req.schema,
      responseJsonSchema: req.responseJsonSchema,
      schemaName: req.schemaName,
      maxCompletionTokens: META_MAX_COMPLETION_TOKENS,
      reasoningEffort: META_REASONING_EFFORT,
      timeoutMs: META_TIMEOUT_MS,
    });
  } catch (error) {
    const kind = error instanceof AiGenerationError ? error.kind : "unavailable";
    const left = TOTAL_TIMEOUT_MS - (Date.now() - started);
    if (kind === "config" || !isAiConfigured() || left < MIN_FALLBACK_MS) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`[study-data] Meta failed (${kind}: ${reason}); trying Gemini`);
    try {
      return await askGemini(req, left);
    } catch (fallbackError) {
      const fallbackReason = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
      console.warn(`[study-data] Gemini fallback failed too: ${fallbackReason}`);
      throw error;
    }
  }
}

export const GLOSSARY_SYSTEM = `You write a pop-up glossary for Vietnamese learners of English reading a news article.
For every word in the list, give its meaning AS USED IN THIS ARTICLE, not a list of dictionary senses.

Rules:
- Return exactly one entry per listed word, with "word" copied exactly from the list.
- lemma: the dictionary form in lower case (running -> run, cities -> city, Vietnam's -> vietnam, better -> good only when it means "good"). For names keep the usual spelling (Vietnam, Hanoi, BYD).
- kind: "word" for nouns, verbs, adjectives and adverbs a learner would look up; "function" for articles, pronouns, prepositions, conjunctions, auxiliaries and other grammar words; "name" for people, places, organisations, brands and abbreviations; "other" for anything else.
- meaningVi: short natural Vietnamese (2-8 words) that fits the sentence. For a "function" word, give the meaning or role it has here (e.g. "của", "đã (thì quá khứ)"). For a "name", say who or what it is in a few words (e.g. "Hà Nội (thủ đô Việt Nam)"). Do not invent facts beyond the article.
- ipa: IPA of the word as written, between slashes. Empty string for names you are not sure how to say.
- pos: part of speech in English, as used here.
- An item with spaces is a run of capitalised words from the article (e.g. "to lam", "united states", "at apec"). If the run is ONE name of a person, place, organisation, event or thing (a title with the name counts, e.g. "president donald trump's"), give kind "name", the name in its usual spelling as lemma, "proper noun" as pos, and say who or what it is in meaningVi. If it is not one name (e.g. "at apec", "for vietnam"), give kind "other", the item itself as lemma, "phrase" as pos, an empty ipa and "-" as meaningVi.
- A single word that also appears inside a name: explain its ordinary use elsewhere in the article ("to" in "to attend"), or the name part when it only appears in the name ("lam" -> "Lâm (tên riêng)").`;

export const LEXEME_SYSTEM = `You write entries of an English learner's dictionary for Vietnamese speakers.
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
    const key = glossaryKey(raw.word.trim().replace(/\s+/g, " "));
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

/** The user message of a glossary request: the numbered article, then the words to explain. */
export function glossaryPrompt(sentences: string[], words: string[]): string {
  const article = sentences.map((s, i) => `${i + 1}. ${s}`).join("\n");
  return `ARTICLE:\n${article}\n\nWORDS:\n${words.join("\n")}`;
}

/** The user message of a dictionary request: one line per lemma, with the senses the site's articles use. */
export function lexemePrompt(batch: LexemeRequest[]): string {
  const lines = batch.map(({ lemma, seen }) => {
    const senses = seen
      .slice(0, 3)
      .map((s) => `${s.pos}: ${s.meaningVi}`)
      .join(" | ");
    return senses ? `${lemma} (seen in articles: ${senses})` : lemma;
  });
  return `LEMMAS:\n${lines.join("\n")}`;
}

/** Asks the study-data AI for the in-context meaning of each word (glossary keys) of an article. */
export async function generateGlossary(
  sentences: string[],
  keys: string[],
  { deadline = Infinity }: GenerateOptions = {}
): Promise<GeneratedGlossary> {
  const result: GeneratedGlossary = { entries: {}, model: "", inputTokens: 0, outputTokens: 0 };

  const ask = async (words: string[]) => {
    const answer = await askStudyJson({
      system: GLOSSARY_SYSTEM,
      user: glossaryPrompt(sentences, words),
      schema: glossaryBatchSchema,
      responseJsonSchema: glossaryResponseSchema,
      schemaName: "glossary_batch",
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

/** Asks the study-data AI for full dictionary entries of the given lemmas. */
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
    const answer = await askStudyJson({
      system: LEXEME_SYSTEM,
      user: lexemePrompt(batch),
      schema: lexemeBatchSchema,
      responseJsonSchema: lexemeResponseSchema,
      schemaName: "lexeme_batch",
    });
    result.drafts.push(...toLexemeDrafts(answer.data, batch.map((b) => b.lemma)));
    result.model ||= answer.model;
    result.inputTokens += answer.inputTokens;
    result.outputTokens += answer.outputTokens;
  }
}
