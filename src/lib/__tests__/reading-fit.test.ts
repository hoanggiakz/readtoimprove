import { describe, expect, it } from "vitest";
import {
  countWords,
  coverageOf,
  easiestArticles,
  fitBand,
  isFitLevel,
  lemmaCount,
  recommendArticles,
  type ArticleFit,
} from "@/lib/reading-fit";

describe("countWords", () => {
  it("counts every word by glossary key, numbers left out", () => {
    const { total, byKey } = countWords(["Banks run.", "The bank’s banks ran 20 km in 2027."]);
    expect(total).toBe(8);
    expect(byKey.get("banks")).toBe(2);
    expect(byKey.get("bank's")).toBe(1);
    expect(byKey.get("km")).toBe(1);
    expect(byKey.has("2027")).toBe(false);
  });

  it("sums the forms of a lemma", () => {
    const { byKey } = countWords(["Banks run. The bank runs."]);
    expect(lemmaCount(["banks", "bank"], byKey)).toBe(2);
    expect(lemmaCount(["run", "runs", "ran"], byKey)).toBe(2);
  });
});

describe("coverage and bands", () => {
  it("bands at 98%, 95% and 90%", () => {
    expect(fitBand(0.99)).toBe("easy");
    expect(fitBand(0.98)).toBe("easy");
    expect(fitBand(0.965)).toBe("fit");
    expect(fitBand(0.95)).toBe("fit");
    expect(fitBand(0.93)).toBe("stretch");
    expect(fitBand(0.8)).toBe("hard");
  });

  it("is the share of running words known, kept in 0..1", () => {
    expect(coverageOf(200, 6)).toBeCloseTo(0.97);
    expect(coverageOf(0, 0)).toBe(1);
    expect(coverageOf(10, 20)).toBe(0);
  });

  it("accepts only the levels a learner can pick", () => {
    expect(isFitLevel("B1")).toBe(true);
    expect(isFitLevel("A1")).toBe(false);
    expect(isFitLevel("b1")).toBe(false);
    expect(isFitLevel(null)).toBe(false);
  });
});

describe("recommendArticles", () => {
  const fit = (id: string, coverage: number, completed = false): ArticleFit => ({
    articleId: id,
    slug: id,
    titleEn: id,
    titleVi: id,
    cefrLevel: "B1",
    thumbnailUrl: null,
    readingTimeMinutes: 3,
    coverage,
    band: fitBand(coverage),
    newWords: 5,
    completed,
  });

  it("puts unread fitting articles first, nearest the sweet spot", () => {
    const picks = recommendArticles([fit("a", 0.95), fit("b", 0.97), fit("c", 0.99), fit("d", 0.92), fit("e", 0.96, true)]);
    expect(picks.map((p) => p.articleId)).toEqual(["b", "a", "d"]);
  });

  it("falls back to easy articles and never suggests hard or read ones", () => {
    const picks = recommendArticles([fit("easy", 0.99), fit("hard", 0.7), fit("read", 0.96, true)]);
    expect(picks.map((p) => p.articleId)).toEqual(["easy"]);
  });
});

describe("easiestArticles", () => {
  it("orders unread articles by known words, most first", () => {
    const make = (id: string, coverage: number, completed = false): ArticleFit => ({
      articleId: id,
      slug: id,
      titleEn: id,
      titleVi: id,
      cefrLevel: "B2",
      thumbnailUrl: null,
      readingTimeMinutes: 3,
      coverage,
      band: fitBand(coverage),
      newWords: 1,
      completed,
    });
    const picks = easiestArticles([make("a", 0.8), make("b", 0.88), make("c", 0.9, true), make("d", 0.7)], 2);
    expect(picks.map((f) => f.articleId)).toEqual(["b", "a"]);
  });
});
