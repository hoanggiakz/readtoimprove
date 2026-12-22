import { z } from "zod/v4";
import { GLOSSARY_KINDS } from "@/lib/glossary/types";

const CEFR_LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;

/** What Gemini returns for one batch of an article's words. */
export const glossaryBatchSchema = z.object({
  entries: z.array(
    z.object({
      word: z.string().describe("The word exactly as given in the list"),
      lemma: z.string().describe("Dictionary form in lower case (running -> run, cities -> city); names keep their spelling"),
      pos: z.string().describe("Part of speech in English: noun, verb, adjective, adverb, preposition, proper noun..."),
      kind: z.enum(GLOSSARY_KINDS),
      ipa: z.string().describe("IPA of the word as written, between slashes; empty for names you are unsure of"),
      meaningVi: z.string().describe("Short Vietnamese meaning of the word in this article's context"),
    })
  ),
});
export type GlossaryBatch = z.infer<typeof glossaryBatchSchema>;

const example = z.object({ en: z.string(), vi: z.string() });

/** What Gemini returns for one batch of dictionary entries. */
export const lexemeBatchSchema = z.object({
  entries: z.array(
    z.object({
      lemma: z.string().describe("The lemma exactly as given"),
      pos: z.string().describe("Main part of speech; several separated by ', ' when common"),
      ipa: z.string().describe("British or American IPA between slashes"),
      cefrLevel: z.enum(CEFR_LEVELS),
      meaningVi: z.string().describe("Main Vietnamese meanings, separated by '; '"),
      definitionEn: z.string().describe("A simple English learner's definition"),
      synonyms: z.array(z.string()).describe("Up to 6 single-word synonyms, lower case"),
      antonyms: z.array(z.string()).describe("Up to 4 single-word antonyms, lower case; empty when none"),
      wordFamily: z
        .array(z.object({ word: z.string(), pos: z.string(), meaningVi: z.string() }))
        .describe("Up to 6 related words of the same family (sustain, sustainable, sustainability)"),
      collocations: z.array(example).describe("Up to 5 common collocations with Vietnamese meaning"),
      examples: z.array(example).describe("3 natural example sentences with Vietnamese translation"),
      usageNoteVi: z.string().describe("One short usage note in Vietnamese, or empty"),
    })
  ),
});
export type LexemeBatch = z.infer<typeof lexemeBatchSchema>;
