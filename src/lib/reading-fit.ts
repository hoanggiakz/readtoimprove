import { glossaryKey, tokenize } from "@/lib/glossary/tokens";

/** Levels a learner can pick for reading fit; A1 and C2 learners pick the nearest one. */
export const FIT_LEVELS = ["A2", "B1", "B2", "C1"] as const;
export type FitLevel = (typeof FIT_LEVELS)[number];

export function isFitLevel(value: unknown): value is FitLevel {
  return typeof value === "string" && (FIT_LEVELS as readonly string[]).includes(value);
}

/** Browser key of the level a signed-out reader picked. */
export const FIT_LEVEL_STORAGE_KEY = "rti:level";

/** How many times each word appears in a text, by glossary key, and the number of words in all. */
export function countWords(sentences: string[]): { total: number; byKey: Map<string, number> } {
  const byKey = new Map<string, number>();
  let total = 0;
  for (const sentence of sentences) {
    for (const token of tokenize(sentence)) {
      if (!token.isWord) continue;
      total++;
      const key = glossaryKey(token.text);
      byKey.set(key, (byKey.get(key) ?? 0) + 1);
    }
  }
  return { total, byKey };
}

/** How many times the forms of one lemma appear, from countWords. */
export function lemmaCount(forms: string[], byKey: Map<string, number>): number {
  return forms.reduce((sum, form) => sum + (byKey.get(form) ?? 0), 0);
}

/**
 * How hard an article reads, from the share of its running words the reader
 * knows. Reading research puts comfortable reading with little help at about
 * 98% and reading that teaches without tiring at about 95%.
 */
export type FitBand = "easy" | "fit" | "stretch" | "hard";

export function fitBand(coverage: number): FitBand {
  if (coverage >= 0.98) return "easy";
  if (coverage >= 0.95) return "fit";
  if (coverage >= 0.9) return "stretch";
  return "hard";
}

export const FIT_BAND_LABEL: Record<FitBand, string> = {
  easy: "Dễ đọc",
  fit: "Vừa sức",
  stretch: "Thử thách",
  hard: "Khó",
};

/** Share of running words known: 1 when the article has no words counted yet. */
export function coverageOf(totalWords: number, unknownWords: number): number {
  if (totalWords <= 0) return 1;
  return Math.max(0, Math.min(1, 1 - unknownWords / totalWords));
}

export interface ArticleFit {
  articleId: string;
  slug: string;
  titleEn: string;
  titleVi: string;
  cefrLevel: string;
  thumbnailUrl: string | null;
  readingTimeMinutes: number;
  /** 0–1. */
  coverage: number;
  band: FitBand;
  /** Different words of the article the reader does not know yet. */
  newWords: number;
  completed: boolean;
}

/** Closer to the middle of the "fit" band ranks first: 96.5% is the sweet spot. */
const SWEET_SPOT = 0.965;

/**
 * Articles to suggest: unread ones in the "fit" band first, then "stretch"
 * and "easy" ones if there are too few, nearest the sweet spot first.
 */
export function recommendArticles(fits: ArticleFit[], limit = 3): ArticleFit[] {
  const unread = fits.filter((f) => !f.completed);
  const byCloseness = (a: ArticleFit, b: ArticleFit) =>
    Math.abs(a.coverage - SWEET_SPOT) - Math.abs(b.coverage - SWEET_SPOT);
  const picked: ArticleFit[] = [];
  for (const band of ["fit", "stretch", "easy"] as const) {
    if (picked.length >= limit) break;
    picked.push(...unread.filter((f) => f.band === band).sort(byCloseness).slice(0, limit - picked.length));
  }
  return picked;
}

/** The unread articles with the most known words, for when none fits yet. */
export function easiestArticles(fits: ArticleFit[], limit = 3): ArticleFit[] {
  return fits
    .filter((f) => !f.completed)
    .sort((a, b) => b.coverage - a.coverage)
    .slice(0, limit);
}
