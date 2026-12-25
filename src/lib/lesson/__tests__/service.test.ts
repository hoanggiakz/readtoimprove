// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { tx } = vi.hoisted(() => {
  const tx = {
    article: { findUnique: vi.fn() },
    vocabulary: {
      findFirst: vi.fn(async () => null as { id: string } | null),
      create: vi.fn(async () => ({ id: 'vocab-new' })),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    sentenceVocabulary: {
      create: vi.fn(async () => ({ id: 'link-new' })),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    articleLesson: { upsert: vi.fn(async () => ({})) },
  };
  return { tx };
});
vi.mock('@/lib/prisma', () => ({
  prisma: { ...tx, $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) },
}));

import { lessonHash, saveLesson } from '@/lib/lesson/service';
import type { LessonOutput } from '@/lib/lesson/plan';

const TEXT = 'A remorseful man spent all his money and turned to begging.';
const output: LessonOutput = {
  grammarPoints: [
    {
      sentence: 1,
      quote: 'spent all his money',
      title: 'Quá khứ đơn',
      pattern: 'S + V2',
      explanationVi: 'Việc đã xong trong quá khứ.',
      exampleEn: 'He left early.',
      exampleVi: 'Anh ấy về sớm.',
    },
  ],
  phrases: [
    {
      sentence: 1,
      text: 'turned to',
      lemma: 'turn to',
      kind: 'phrasal_verb',
      meaningVi: 'sa vào, đành phải',
      ipa: '/tɜːn tuː/',
      cefrLevel: 'B2',
      exampleEn: 'He turned to drinking.',
      exampleVi: 'Anh ta sa vào rượu chè.',
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  tx.article.findUnique.mockResolvedValue({
    sentences: [
      {
        id: 's1',
        textEn: TEXT,
        vocabularies: [
          // Added by the lesson before; replaced now.
          { id: 'link-old', vocabularyId: 'vocab-old', startOffset: 41, endOffset: 50, vocabulary: { word: 'turn to', normalizedLemma: 'turn to' } },
        ],
      },
    ],
    lesson: { phraseLinkIds: ['link-old'] },
  });
});

describe('saveLesson', () => {
  it('reuses a Word Bank item only when its meaning is the same', async () => {
    await saveLesson('article-1', output, 'queue:muse');
    expect(tx.vocabulary.findFirst).toHaveBeenCalledWith({
      where: { normalizedLemma: 'turn to', kind: 'PHRASAL_VERB', meaningVi: { equals: 'sa vào, đành phải', mode: 'insensitive' } },
      select: { id: true },
    });
    expect(tx.vocabulary.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ word: 'turn to', kind: 'PHRASAL_VERB', pos: 'phrasal verb' }) })
    );
  });

  it('replaces the phrases of the lesson before and deletes the items nothing uses any more', async () => {
    const outcome = await saveLesson('article-1', output, 'queue:muse');

    expect(outcome).toEqual({ status: 'saved', grammar: 1, phrases: 1, dropped: [] });
    expect(tx.sentenceVocabulary.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['link-old'] } } });
    expect(tx.sentenceVocabulary.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ sentenceId: 's1', startOffset: 41, endOffset: 50, highlightedText: 'turned to' }) })
    );
    expect(tx.vocabulary.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['vocab-old'] }, kind: { not: 'WORD' }, sentenceInstances: { none: {} }, userSaves: { none: {} } },
    });
    expect(tx.articleLesson.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: expect.objectContaining({ phraseLinkIds: ['link-new'], sourceHash: lessonHash([TEXT]) }) })
    );
  });

  it('an answer to an older prompt is saved but stays out of date', async () => {
    await saveLesson('article-1', output, 'queue:muse', { version: 0 });
    const hash = (tx.articleLesson.upsert.mock.calls[0] as unknown as [{ update: { sourceHash: string } }])[0].update.sourceHash;
    expect(hash).toBe(lessonHash([TEXT], 0));
    expect(hash).not.toBe(lessonHash([TEXT]));
  });

  it('writes nothing when no grammar quote is in the article', async () => {
    const bad = { ...output, grammarPoints: [{ ...output.grammarPoints[0], quote: 'never said' }] };
    const beforeSave = vi.fn();
    expect((await saveLesson('article-1', bad, 'm', { beforeSave })).status).toBe('invalid');
    expect(beforeSave).not.toHaveBeenCalled();
    expect(tx.sentenceVocabulary.deleteMany).not.toHaveBeenCalled();
    expect(tx.articleLesson.upsert).not.toHaveBeenCalled();
  });
});
