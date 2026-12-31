// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { tx, mockAsk } = vi.hoisted(() => ({
  tx: {
    article: { findUnique: vi.fn() },
    articleQuiz: { upsert: vi.fn(async () => ({})) },
  },
  mockAsk: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  prisma: { ...tx, $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) },
}));
vi.mock('@/lib/glossary/generate', () => ({ askStudyJson: mockAsk }));

import { QUIZ_VERSION, QUIZ_SYSTEM, type QuizOutput } from '@/lib/quiz/plan';
import { buildArticleQuiz, getQuizStatus, quizHash, quizJobInput, saveQuiz } from '@/lib/quiz/service';

const SENTENCES = [
  { id: 's1', textEn: 'Credit grew 15.5% this year.' },
  { id: 's2', textEn: 'Banks lent more to firms.' },
];
const question = (n: number, sentence = 1): QuizOutput['questions'][number] => ({
  type: 'detail',
  question: `Question ${n}?`,
  questionVi: `Câu ${n}?`,
  options: [`Right ${n}`, `B ${n}`, `C ${n}`, `D ${n}`],
  answer: 0,
  sentence,
  explanationVi: 'Vì bài nói vậy.',
});

beforeEach(() => {
  vi.clearAllMocks();
  tx.article.findUnique.mockResolvedValue({ sentences: SENTENCES });
});

describe('quizHash', () => {
  it('changes with the text and with the prompt version', () => {
    const texts = SENTENCES.map((s) => s.textEn);
    expect(quizHash(texts)).toHaveLength(32);
    expect(quizHash(texts)).toBe(quizHash(texts, QUIZ_VERSION));
    expect(quizHash(texts)).not.toBe(quizHash([...texts, 'More.']));
    expect(quizHash(texts)).not.toBe(quizHash(texts, QUIZ_VERSION + 1));
  });
});

describe('saveQuiz', () => {
  it('saves the questions that hold up against the article as it is now', async () => {
    const before = vi.fn(async () => undefined);
    const outcome = await saveQuiz('a1', { questions: [question(1), question(2, 2), question(3), question(4, 7)] }, 'queue:muse', {
      beforeSave: before,
    });

    expect(outcome).toEqual({ status: 'saved', questions: 3, dropped: ['Question 4: sentence 7 is not in the article (1-2).'] });
    expect(before).toHaveBeenCalledWith(tx);
    const call = (tx.articleQuiz.upsert.mock.calls[0] as unknown[])[0] as {
      where: { articleId: string };
      create: { questions: Array<{ sentenceId: string }>; sourceHash: string; model: string };
    };
    expect(call.where).toEqual({ articleId: 'a1' });
    expect(call.create.questions.map((x) => x.sentenceId)).toEqual(['s1', 's2', 's1']);
    expect(call.create.sourceHash).toBe(quizHash(SENTENCES.map((s) => s.textEn)));
    expect(call.create.model).toBe('queue:muse');
  });

  it('saves nothing, not even the job, when fewer than 3 questions hold up', async () => {
    const before = vi.fn(async () => undefined);
    const outcome = await saveQuiz('a1', { questions: [question(1), question(2, 9)] }, 'm', { beforeSave: before });
    expect(outcome.status).toBe('invalid');
    expect(before).not.toHaveBeenCalled();
    expect(tx.articleQuiz.upsert).not.toHaveBeenCalled();
  });

  it('marks an answer to an older prompt as out of date', async () => {
    await saveQuiz('a1', { questions: [question(1), question(2), question(3)] }, 'm', { version: 0 });
    const call = (tx.articleQuiz.upsert.mock.calls[0] as unknown[])[0] as { update: { sourceHash: string } };
    expect(call.update.sourceHash).toBe(quizHash(SENTENCES.map((s) => s.textEn), 0));
  });

  it('answers not_found for an article that is gone', async () => {
    tx.article.findUnique.mockResolvedValue(null);
    expect(await saveQuiz('gone', { questions: [question(1)] }, 'm')).toEqual({ status: 'not_found' });
  });
});

describe('asking the AI', () => {
  it('sends the numbered article and saves the answer', async () => {
    mockAsk.mockResolvedValue({ data: { questions: [question(1), question(2), question(3)] }, model: 'gemini-x' });
    const outcome = await buildArticleQuiz('a1');
    expect(outcome).toMatchObject({ status: 'saved', questions: 3 });
    expect(mockAsk).toHaveBeenCalledWith(
      expect.objectContaining({ system: QUIZ_SYSTEM, user: 'ARTICLE:\n1. Credit grew 15.5% this year.\n2. Banks lent more to firms.', schemaName: 'article_quiz' })
    );
  });

  it('does not call the AI for an article without sentences', async () => {
    tx.article.findUnique.mockResolvedValue({ sentences: [] });
    expect(await quizJobInput('a1')).toBeNull();
    expect(await buildArticleQuiz('a1')).toEqual({ status: 'not_found' });
    expect(mockAsk).not.toHaveBeenCalled();
  });
});

describe('getQuizStatus', () => {
  it('says whether the quiz exists and was made from the current text', async () => {
    const texts = SENTENCES.map((s) => s.textEn);
    tx.article.findUnique.mockResolvedValue({ sentences: [{ textEn: texts[0] }, { textEn: texts[1] }], quiz: null });
    expect(await getQuizStatus('a1')).toEqual({ hasQuiz: false, stale: false, questions: 0, updatedAt: null });

    tx.article.findUnique.mockResolvedValue({ sentences: SENTENCES });
    const stored = (await saveQuiz('a1', { questions: [question(1), question(2), question(3)] }, 'm'), (tx.articleQuiz.upsert.mock.calls[0] as unknown[])[0]) as {
      create: { questions: unknown };
    };
    const updatedAt = new Date('2026-12-31T00:00:00Z');
    tx.article.findUnique.mockResolvedValue({
      sentences: [{ textEn: texts[0] }, { textEn: texts[1] }],
      quiz: { questions: stored.create.questions, sourceHash: quizHash(texts), updatedAt },
    });
    expect(await getQuizStatus('a1')).toEqual({ hasQuiz: true, stale: false, questions: 3, updatedAt: updatedAt.toISOString() });

    tx.article.findUnique.mockResolvedValue({
      sentences: [{ textEn: 'Edited.' }],
      quiz: { questions: stored.create.questions, sourceHash: quizHash(texts), updatedAt },
    });
    expect((await getQuizStatus('a1')).stale).toBe(true);
  });
});
