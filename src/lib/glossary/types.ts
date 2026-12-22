import type { Prisma } from "@prisma/client";
import { isValidLemma } from "@/lib/glossary/tokens";

/**
 * - word: a content word (noun, verb, adjective, adverb...) with a dictionary page
 * - function: a grammar word (the, of, is, and...); meaning only
 * - name: a person, place, organisation, brand or abbreviation; meaning only
 * - other: anything else (foreign words, symbols spelled out)
 */
export const GLOSSARY_KINDS = ["word", "function", "name", "other"] as const;
export type GlossaryKind = (typeof GLOSSARY_KINDS)[number];

/** The meaning of one word as it is used in one article. */
export interface GlossaryEntry {
  lemma: string;
  pos: string;
  kind: GlossaryKind;
  ipa: string | null;
  meaningVi: string;
}

/** Keyed by glossaryKey(word). */
export type GlossaryEntries = Record<string, GlossaryEntry>;

/** The stored JSON of a glossary, as entries. */
export function readEntries(value: Prisma.JsonValue | null | undefined): GlossaryEntries {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as unknown as GlossaryEntries) : {};
}

/** Whether a glossary entry links to /words/[lemma]. */
export function hasWordPage(entry: GlossaryEntry | undefined): entry is GlossaryEntry {
  return Boolean(entry && entry.kind === "word" && isValidLemma(entry.lemma));
}

export interface WordFamilyItem {
  word: string;
  pos: string;
  meaningVi: string;
}

export interface BilingualExample {
  en: string;
  vi: string;
}
