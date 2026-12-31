import { z } from 'zod/v4';

/**
 * Reading comprehension questions of an article: 3-5 multiple-choice
 * questions in English, each with a Vietnamese translation and a Vietnamese
 * explanation of the answer. Written by AI (Muse through the job queue, or
 * Meta/Gemini), then checked here against the article's own sentences.
 * No server-only import: the reader's quiz component uses the types.
 */

/** Bump to make every article's quiz out of date (for a new prompt). */
export const QUIZ_VERSION = 1;
export const MIN_QUESTIONS = 3;
export const MAX_QUESTIONS = 5;
export const OPTION_COUNT = 4;

const MAX_QUESTION_CHARS = 300;
const MAX_OPTION_CHARS = 200;
const MAX_EXPLANATION_CHARS = 800;

export const QUESTION_TYPES = ['main_idea', 'detail', 'vocabulary', 'inference'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

/** What the AI returns for one article. Limits are checked by planQuiz, so a near miss is fixed rather than refused. */
export const quizOutputSchema = z.object({
  questions: z
    .array(
      z.object({
        type: z.enum(QUESTION_TYPES),
        question: z.string().describe('The question in short, simple English'),
        questionVi: z.string().describe('Natural Vietnamese translation of the question'),
        options: z.array(z.string()).describe(`Exactly ${OPTION_COUNT} answer choices in English`),
        answer: z.number().int().describe(`Index (0-${OPTION_COUNT - 1}) of the one correct choice in options`),
        sentence: z.number().int().describe('Number of the sentence in ARTICLE that best supports the correct answer'),
        explanationVi: z.string().describe('1-3 short Vietnamese sentences explaining the answer'),
      })
    )
    .describe(`${MIN_QUESTIONS}-${MAX_QUESTIONS} questions`),
});
export type QuizOutput = z.infer<typeof quizOutputSchema>;

export const QUIZ_SYSTEM = `You write reading comprehension questions for Vietnamese learners of English (B1-B2) who have just read the news article below.

Write ${MIN_QUESTIONS}-${MAX_QUESTIONS} multiple-choice questions: ${MAX_QUESTIONS} for a long article, ${MIN_QUESTIONS} for a short one.
- Cover the whole article, in its order: first one "main_idea" question (what the article is mainly about), then "detail" questions about its most important facts, at most one "vocabulary" question (what a word or phrase means in its sentence) and at most one "inference" question (what the article suggests without saying it directly).
- Every question must be answered by the article alone, not by general knowledge or by what happened later. sentence: the number of the ARTICLE sentence that best supports the correct answer.
- question: short, clear English a B1 learner understands. questionVi: its natural Vietnamese translation.
- options: exactly ${OPTION_COUNT} choices in English, alike in length and style, with exactly one correct. Make wrong choices believable: details of the article that answer another question, a number or name from the article in the wrong place, or a likely misreading. Never joke choices, never "All of the above" or "None of the above", never two choices that mean the same.
- Paraphrase the correct choice instead of copying the sentence word for word, so the learner has to understand rather than match words.
- answer: the index (0-${OPTION_COUNT - 1}) of the correct choice in options.
- explanationVi: 1-3 short Vietnamese sentences: why the correct choice is right, pointing to what the article says, and, when useful, why a tempting wrong choice is wrong.

Vietnamese must have full diacritics and read naturally.`;

/** The user message: the numbered article. */
export function quizPrompt(sentences: string[]): string {
  return `ARTICLE:\n${sentences.map((s, i) => `${i + 1}. ${s}`).join('\n')}`;
}

/** A question as stored and shown. */
export const storedQuizQuestionSchema = z.object({
  type: z.enum(QUESTION_TYPES),
  question: z.string().min(1),
  questionVi: z.string(),
  options: z.array(z.string().min(1)).length(OPTION_COUNT),
  answer: z.number().int().min(0).max(OPTION_COUNT - 1),
  sentenceId: z.string(),
  explanationVi: z.string().min(1),
});
export type StoredQuizQuestion = z.infer<typeof storedQuizQuestionSchema>;

/** Stored questions, without any that do not read (written by an older version). */
export function readQuizQuestions(raw: unknown): StoredQuizQuestion[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const parsed = storedQuizQuestionSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

/** FNV-1a: a small, stable hash, so the same question is always shuffled the same way. */
function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Mulberry32: numbers in [0, 1) from a seed. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The choices in a new order and where the correct one went. Models tend to
 * put the answer first; a stable shuffle spreads it over A-D, and the same
 * question keeps its order when the quiz is saved again.
 */
export function shuffleOptions(options: string[], answer: number, seed: string): { options: string[]; answer: number } {
  const next = random(hashString(seed));
  const order = options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return { options: order.map((i) => options[i]), answer: order.indexOf(answer) };
}

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();

export interface QuizPlan {
  questions: StoredQuizQuestion[];
  /** Why each left-out question was left out, for the worker and the admin. */
  dropped: string[];
}

/**
 * The AI's questions that hold up: four different non-empty choices, an
 * answer among them, a supporting sentence that exists, and text within
 * bounds. At most MAX_QUESTIONS are kept; the caller refuses fewer than
 * MIN_QUESTIONS.
 */
export function planQuiz(output: QuizOutput, sentences: Array<{ id: string }>): QuizPlan {
  const questions: StoredQuizQuestion[] = [];
  const dropped: string[] = [];
  const seen = new Set<string>();

  output.questions.forEach((q, i) => {
    const label = `Question ${i + 1}`;
    const question = clean(q.question);
    const questionVi = clean(q.questionVi);
    const options = q.options.map(clean);
    const explanationVi = clean(q.explanationVi);

    let problem: string | null = null;
    if (!question || question.length > MAX_QUESTION_CHARS) problem = `question must be 1-${MAX_QUESTION_CHARS} characters`;
    else if (questionVi.length > MAX_QUESTION_CHARS) problem = `questionVi must be at most ${MAX_QUESTION_CHARS} characters`;
    else if (options.length !== OPTION_COUNT) problem = `needs exactly ${OPTION_COUNT} options, got ${options.length}`;
    else if (options.some((o) => !o || o.length > MAX_OPTION_CHARS)) problem = `every option must be 1-${MAX_OPTION_CHARS} characters`;
    else if (new Set(options.map((o) => o.toLowerCase())).size !== OPTION_COUNT) problem = 'two options are the same';
    else if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= OPTION_COUNT) problem = `answer must be 0-${OPTION_COUNT - 1}`;
    else if (!Number.isInteger(q.sentence) || q.sentence < 1 || q.sentence > sentences.length) {
      problem = `sentence ${q.sentence} is not in the article (1-${sentences.length})`;
    } else if (!explanationVi || explanationVi.length > MAX_EXPLANATION_CHARS) {
      problem = `explanationVi must be 1-${MAX_EXPLANATION_CHARS} characters`;
    } else if (seen.has(question.toLowerCase())) problem = 'the same question was asked before';
    else if (questions.length >= MAX_QUESTIONS) problem = `only ${MAX_QUESTIONS} questions are kept`;

    if (problem) {
      dropped.push(`${label}: ${problem}.`);
      return;
    }
    seen.add(question.toLowerCase());
    const shuffled = shuffleOptions(options, q.answer, question);
    questions.push({
      type: q.type,
      question,
      questionVi,
      options: shuffled.options,
      answer: shuffled.answer,
      sentenceId: sentences[q.sentence - 1].id,
      explanationVi,
    });
  });

  return { questions, dropped };
}
