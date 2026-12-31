import { describe, expect, it } from 'vitest';
import {
  MAX_QUESTIONS,
  QUIZ_SYSTEM,
  planQuiz,
  quizOutputSchema,
  quizPrompt,
  readQuizQuestions,
  shuffleOptions,
  type QuizOutput,
} from '@/lib/quiz/plan';

const SENTENCES = [{ id: 's1' }, { id: 's2' }, { id: 's3' }];

type Question = QuizOutput['questions'][number];
const q = (n: number, extra: Partial<Question> = {}): Question => ({
  type: 'detail',
  question: `What happened in part ${n}?`,
  questionVi: `Phần ${n} có gì?`,
  options: [`Right ${n}`, `Wrong A ${n}`, `Wrong B ${n}`, `Wrong C ${n}`],
  answer: 0,
  sentence: 1,
  explanationVi: `Câu 1 nói rõ điều này (${n}).`,
  ...extra,
});

describe('planQuiz', () => {
  it('keeps good questions, points each at its sentence and keeps track of the right choice after shuffling', () => {
    const plan = planQuiz({ questions: [q(1, { sentence: 2 }), q(2, { sentence: 3, type: 'main_idea' }), q(3)] }, SENTENCES);

    expect(plan.dropped).toEqual([]);
    expect(plan.questions.map((x) => x.sentenceId)).toEqual(['s2', 's3', 's1']);
    expect(plan.questions[1].type).toBe('main_idea');
    plan.questions.forEach((x, i) => {
      expect(x.options).toHaveLength(4);
      expect(x.options[x.answer]).toBe(`Right ${i + 1}`);
      expect([...x.options].sort()).toEqual([...q(i + 1).options].sort());
    });
  });

  it('tidies spacing in every text', () => {
    const plan = planQuiz(
      { questions: [q(1, { question: '  What   grew? ', options: [' A ', 'B', 'C', 'D'], explanationVi: ' Vì  vậy. ' })] },
      SENTENCES
    );
    expect(plan.questions[0].question).toBe('What grew?');
    expect(plan.questions[0].options).toContain('A');
    expect(plan.questions[0].explanationVi).toBe('Vì vậy.');
  });

  it('leaves out questions that do not hold up and says why', () => {
    const plan = planQuiz(
      {
        questions: [
          q(1, { options: ['A', 'B', 'C'] }),
          q(2, { options: ['Same', 'same', 'C', 'D'] }),
          q(3, { answer: 4 }),
          q(4, { sentence: 4 }),
          q(5, { sentence: 0 }),
          q(6, { question: '   ' }),
          q(7, { explanationVi: '' }),
          q(8, { options: ['A', '', 'C', 'D'] }),
          q(9, { question: 'x'.repeat(301) }),
          q(10),
          q(10, { options: ['E', 'F', 'G', 'H'] }),
        ],
      },
      SENTENCES
    );

    expect(plan.questions).toHaveLength(1);
    expect(plan.dropped).toEqual([
      'Question 1: needs exactly 4 options, got 3.',
      'Question 2: two options are the same.',
      'Question 3: answer must be 0-3.',
      'Question 4: sentence 4 is not in the article (1-3).',
      'Question 5: sentence 0 is not in the article (1-3).',
      'Question 6: question must be 1-300 characters.',
      'Question 7: explanationVi must be 1-800 characters.',
      'Question 8: every option must be 1-200 characters.',
      'Question 9: question must be 1-300 characters.',
      'Question 11: the same question was asked before.',
    ]);
  });

  it(`keeps at most ${MAX_QUESTIONS} questions`, () => {
    const plan = planQuiz({ questions: [1, 2, 3, 4, 5, 6, 7].map((n) => q(n)) }, SENTENCES);
    expect(plan.questions).toHaveLength(MAX_QUESTIONS);
    expect(plan.dropped).toEqual(['Question 6: only 5 questions are kept.', 'Question 7: only 5 questions are kept.']);
  });
});

describe('shuffleOptions', () => {
  it('is the same for the same question, so saving again does not reorder the choices', () => {
    const a = shuffleOptions(['w', 'x', 'y', 'z'], 2, 'What grew?');
    const b = shuffleOptions(['w', 'x', 'y', 'z'], 2, 'What grew?');
    expect(a).toEqual(b);
    expect(a.options[a.answer]).toBe('y');
  });

  it('spreads the right choice over A-D when the model always puts it first', () => {
    const positions = new Set(
      Array.from({ length: 40 }, (_, i) => shuffleOptions(['right', 'b', 'c', 'd'], 0, `Question number ${i}?`).answer)
    );
    expect(positions).toEqual(new Set([0, 1, 2, 3]));
  });
});

describe('readQuizQuestions', () => {
  it('reads stored questions and skips any that do not fit', () => {
    const good = planQuiz({ questions: [q(1)] }, SENTENCES).questions[0];
    expect(readQuizQuestions([good, { ...good, options: ['a'] }, { nope: true }])).toEqual([good]);
    expect(readQuizQuestions(null)).toEqual([]);
    expect(readQuizQuestions({ questions: [] })).toEqual([]);
  });
});

describe('prompt', () => {
  it('numbers the sentences the way questions point at them', () => {
    expect(quizPrompt(['One.', 'Two.'])).toBe('ARTICLE:\n1. One.\n2. Two.');
  });

  it('asks for the fields the schema has', () => {
    for (const field of ['questionVi', 'options', 'answer', 'sentence', 'explanationVi', 'main_idea', 'inference']) {
      expect(QUIZ_SYSTEM).toContain(field);
    }
    expect(quizOutputSchema.safeParse({ questions: [q(1)] }).success).toBe(true);
    expect(quizOutputSchema.safeParse({ questions: [{ ...q(1), type: 'essay' }] }).success).toBe(false);
  });
});
