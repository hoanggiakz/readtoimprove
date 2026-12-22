import { cache } from 'react';
import { ArticleStatus, type CefrLevel } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { glossaryKey, isValidLemma, tokenize } from '@/lib/glossary/tokens';
import { readEntries, type BilingualExample, type WordFamilyItem } from '@/lib/glossary/types';

export interface WordSighting {
  textEn: string;
  textVi: string;
  /** Word positions in textEn to mark: [start, end). */
  marks: [number, number][];
  articleSlug: string;
  articleTitle: string;
}

export interface WordPageData {
  lemma: string;
  /** Full dictionary entry, when one has been written. */
  lexeme: {
    pos: string | null;
    ipa: string | null;
    cefrLevel: CefrLevel | null;
    meaningVi: string;
    definitionEn: string | null;
    synonyms: string[];
    antonyms: string[];
    wordFamily: WordFamilyItem[];
    collocations: BilingualExample[];
    examples: BilingualExample[];
    usageNoteVi: string | null;
    updatedAt: Date;
  } | null;
  /** Meaning from an article glossary, shown while there is no dictionary entry. */
  glossaryMeaning: { pos: string; ipa: string | null; meaningVi: string } | null;
  sightings: WordSighting[];
  articleCount: number;
  /** Related words (synonyms, antonyms, family) that have a page of their own. */
  linkedWords: string[];
}

const MAX_ARTICLES = 6;
const MAX_SIGHTINGS = 5;
const MAX_SIGHTINGS_PER_ARTICLE = 2;

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

const publishedNow = () => ({ status: ArticleStatus.PUBLISHED, publishedAt: { lte: new Date() } });

/** Lemmas among `words` that have a page: a dictionary entry or a published article using them. */
async function wordsWithPages(words: string[]): Promise<string[]> {
  const unique = [...new Set(words.filter(isValidLemma))];
  if (unique.length === 0) return [];
  const [lexemes, used] = await Promise.all([
    prisma.lexeme.findMany({ where: { lemma: { in: unique } }, select: { lemma: true } }),
    prisma.articleLemma.findMany({
      where: { lemma: { in: unique }, article: publishedNow() },
      select: { lemma: true },
      distinct: ['lemma'],
    }),
  ]);
  return [...new Set([...lexemes.map((l) => l.lemma), ...used.map((u) => u.lemma)])];
}

/**
 * Everything the word page shows. Null when the site knows nothing about the
 * lemma, so made-up URLs are a 404 and never reach Gemini.
 */
export const getWordPageData = cache(async function getWordPageData(lemma: string): Promise<WordPageData | null> {
  if (!isValidLemma(lemma)) return null;

  const [lexeme, uses, articleCount] = await Promise.all([
    prisma.lexeme.findUnique({ where: { lemma } }),
    prisma.articleLemma.findMany({
      where: { lemma, article: publishedNow() },
      select: {
        forms: true,
        article: { select: { id: true, slug: true, titleEn: true, glossary: { select: { entries: true } } } },
      },
      orderBy: { article: { publishedAt: 'desc' } },
      take: MAX_ARTICLES,
    }),
    prisma.articleLemma.count({ where: { lemma, article: publishedNow() } }),
  ]);
  if (!lexeme && uses.length === 0) return null;

  let glossaryMeaning: WordPageData['glossaryMeaning'] = null;
  for (const use of uses) {
    const entries = readEntries(use.article.glossary?.entries);
    const entry = use.forms.map((f) => entries[f]).find(Boolean);
    if (entry) {
      glossaryMeaning = { pos: entry.pos, ipa: entry.ipa, meaningVi: entry.meaningVi };
      break;
    }
  }

  // Sentences of those articles that contain one of the lemma's forms.
  const formsByArticle = new Map(uses.map((u) => [u.article.id, new Set(u.forms)]));
  const allForms = [...new Set(uses.flatMap((u) => u.forms))];
  const candidates = allForms.length
    ? await prisma.sentence.findMany({
        where: {
          articleId: { in: uses.map((u) => u.article.id) },
          OR: allForms.map((form) => ({ textEn: { contains: form, mode: 'insensitive' as const } })),
        },
        select: { articleId: true, textEn: true, textVi: true, orderIndex: true },
        orderBy: { orderIndex: 'asc' },
        take: 60,
      })
    : [];
  const sightings: WordSighting[] = [];
  const perArticle = new Map<string, number>();
  for (const use of uses) {
    for (const sentence of candidates.filter((c) => c.articleId === use.article.id)) {
      if (sightings.length >= MAX_SIGHTINGS || (perArticle.get(use.article.id) ?? 0) >= MAX_SIGHTINGS_PER_ARTICLE) break;
      const forms = formsByArticle.get(use.article.id)!;
      const marks = tokenize(sentence.textEn)
        .filter((t) => t.isWord && forms.has(glossaryKey(t.text)))
        .map((t) => [t.start, t.start + t.text.length] as [number, number]);
      if (marks.length === 0) continue;
      sightings.push({
        textEn: sentence.textEn,
        textVi: sentence.textVi,
        marks,
        articleSlug: use.article.slug,
        articleTitle: use.article.titleEn,
      });
      perArticle.set(use.article.id, (perArticle.get(use.article.id) ?? 0) + 1);
    }
  }

  const family = lexeme ? asArray<WordFamilyItem>(lexeme.wordFamily) : [];
  const linkedWords = lexeme
    ? await wordsWithPages([...lexeme.synonyms, ...lexeme.antonyms, ...family.map((f) => f.word)])
    : [];

  return {
    lemma,
    lexeme: lexeme
      ? {
          pos: lexeme.pos,
          ipa: lexeme.ipa,
          cefrLevel: lexeme.cefrLevel,
          meaningVi: lexeme.meaningVi,
          definitionEn: lexeme.definitionEn,
          synonyms: lexeme.synonyms,
          antonyms: lexeme.antonyms,
          wordFamily: family,
          collocations: asArray<BilingualExample>(lexeme.collocations),
          examples: asArray<BilingualExample>(lexeme.examples),
          usageNoteVi: lexeme.usageNoteVi,
          updatedAt: lexeme.updatedAt,
        }
      : null,
    glossaryMeaning,
    sightings,
    articleCount,
    linkedWords,
  };
});

/** Lemmas with a dictionary entry used by a published article, for the sitemap. */
export async function getWordSitemapEntries(limit = 5000): Promise<{ lemma: string; updatedAt: Date }[]> {
  return prisma.$queryRaw<{ lemma: string; updatedAt: Date }[]>`
    SELECT l."lemma", l."updatedAt"
    FROM "Lexeme" l
    WHERE EXISTS (
      SELECT 1 FROM "ArticleLemma" al
      JOIN "Article" a ON a."id" = al."articleId"
      WHERE al."lemma" = l."lemma" AND a."status" = 'PUBLISHED' AND a."publishedAt" <= NOW()
    )
    ORDER BY l."lemma"
    LIMIT ${limit}`;
}
