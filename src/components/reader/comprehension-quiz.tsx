'use client';

import React, { useState } from 'react';
import { Check, ListChecks, Languages, RotateCcw, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { countActivity } from '@/lib/activity/client';
import type { QuestionType, StoredQuizQuestion } from '@/lib/quiz/plan';

interface ComprehensionQuizProps {
  questions: StoredQuizQuestion[];
  sentences: Array<{ id: string; textEn: string }>;
}

const TYPE_LABEL: Record<QuestionType, string> = {
  main_idea: 'Ý chính',
  detail: 'Chi tiết',
  vocabulary: 'Từ vựng',
  inference: 'Suy luận',
};

const LETTERS = ['A', 'B', 'C', 'D'];

/** Scrolls to a sentence of the article and marks it for a moment. */
function showSentence(sentenceId: string) {
  const element = document.querySelector<HTMLElement>(`[data-sentence-id="${sentenceId}"]`);
  if (!element) return;
  element.scrollIntoView({ behavior: 'smooth', block: 'center' });
  element.classList.add('bg-amber-200/60', 'dark:bg-amber-500/30', 'rounded');
  window.setTimeout(() => element.classList.remove('bg-amber-200/60', 'dark:bg-amber-500/30', 'rounded'), 2500);
}

function Question({
  index,
  question,
  sentenceText,
  chosen,
  onChoose,
}: {
  index: number;
  question: StoredQuizQuestion;
  sentenceText?: string;
  chosen: number | null;
  onChoose: (option: number) => void;
}) {
  const [showVi, setShowVi] = useState(false);
  const answered = chosen !== null;
  const right = chosen === question.answer;
  const headingId = `quiz-q${index}`;

  return (
    <li className="space-y-3 rounded-2xl border border-border/80 bg-card p-4 sm:p-5">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-muted-foreground">Câu {index + 1}</span>
          <span className="rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">{TYPE_LABEL[question.type]}</span>
        </div>
        <h3 id={headingId} lang="en" className="text-base font-semibold leading-snug text-foreground">
          {question.question}
        </h3>
        {question.questionVi && (
          <div>
            {showVi ? (
              <p className="text-sm text-muted-foreground">{question.questionVi}</p>
            ) : (
              <button
                type="button"
                onClick={() => setShowVi(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
              >
                <Languages className="h-3.5 w-3.5" aria-hidden="true" />
                Xem câu hỏi tiếng Việt
              </button>
            )}
          </div>
        )}
      </div>

      <div role="group" aria-labelledby={headingId} className="grid gap-2">
        {question.options.map((option, i) => {
          const isAnswer = i === question.answer;
          const isChosen = i === chosen;
          return (
            <button
              key={i}
              type="button"
              lang="en"
              disabled={answered}
              aria-pressed={isChosen}
              onClick={() => onChoose(i)}
              className={cn(
                'flex w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                !answered && 'border-border hover:border-primary/50 hover:bg-primary/5',
                answered && isAnswer && 'border-emerald-500 bg-emerald-50 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-100',
                answered && isChosen && !isAnswer && 'border-rose-500 bg-rose-50 text-rose-900 dark:bg-rose-500/15 dark:text-rose-100',
                answered && !isAnswer && !isChosen && 'border-border/60 text-muted-foreground'
              )}
            >
              <span
                className={cn(
                  'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold',
                  answered && isAnswer ? 'border-emerald-600 bg-emerald-600 text-white' : '',
                  answered && isChosen && !isAnswer ? 'border-rose-600 bg-rose-600 text-white' : '',
                  !(answered && (isAnswer || isChosen)) ? 'border-border text-muted-foreground' : ''
                )}
                aria-hidden="true"
              >
                {answered && isAnswer ? <Check className="h-3.5 w-3.5" /> : answered && isChosen ? <X className="h-3.5 w-3.5" /> : LETTERS[i]}
              </span>
              <span className="min-w-0 flex-1 pt-0.5">{option}</span>
            </button>
          );
        })}
      </div>

      <div aria-live="polite">
        {answered && (
          <div className="space-y-2 rounded-xl bg-muted/40 p-3 text-sm">
            <p className={cn('font-semibold', right ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400')}>
              {right ? 'Chính xác!' : `Chưa đúng. Đáp án là ${LETTERS[question.answer]}.`}
            </p>
            <p className="leading-relaxed text-foreground">{question.explanationVi}</p>
            {sentenceText && (
              <div className="space-y-1">
                <blockquote lang="en" className="border-l-4 border-primary/40 pl-3 italic text-foreground/90">
                  {sentenceText}
                </blockquote>
                <button
                  type="button"
                  onClick={() => showSentence(question.sentenceId)}
                  className="text-xs font-medium text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
                >
                  Xem câu này trong bài
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * Multiple-choice questions under the article. The first choice of each
 * question counts: it is shown right or wrong with the explanation, and the
 * score is given once every question is answered.
 */
export function ComprehensionQuiz({ questions, sentences }: ComprehensionQuizProps) {
  const [chosen, setChosen] = useState<Array<number | null>>(() => questions.map(() => null));
  const [round, setRound] = useState(0);
  if (questions.length === 0) return null;

  const textOf = new Map(sentences.map((s) => [s.id, s.textEn]));
  const answered = chosen.filter((c) => c !== null).length;
  const correct = chosen.filter((c, i) => c === questions[i].answer).length;
  const finished = answered === questions.length;

  const choose = (index: number, option: number) => {
    if (chosen[index] !== null) return;
    setChosen((prev) => prev.map((c, i) => (i === index ? option : c)));
    countActivity('quizAnswers');
    if (option === questions[index].answer) countActivity('quizCorrect');
  };

  const restart = () => {
    setChosen(questions.map(() => null));
    setRound((r) => r + 1);
  };

  return (
    <section aria-labelledby="comprehension-quiz-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="space-y-1">
          <h2 id="comprehension-quiz-heading" className="flex items-center gap-2 text-xl font-bold tracking-tight text-foreground">
            <ListChecks className="h-5 w-5 text-primary" aria-hidden="true" />
            Kiểm tra đọc hiểu
          </h2>
          <p className="text-sm text-muted-foreground">
            {questions.length} câu trắc nghiệm về bài vừa đọc. Chọn một đáp án để xem giải thích.
          </p>
        </div>
        {answered > 0 && !finished && (
          <span className="text-sm text-muted-foreground tabular-nums">
            Đã làm {answered}/{questions.length}
          </span>
        )}
      </div>

      <ol key={round} className="space-y-4">
        {questions.map((question, i) => (
          <Question
            key={`${round}:${i}`}
            index={i}
            question={question}
            sentenceText={textOf.get(question.sentenceId)}
            chosen={chosen[i]}
            onChoose={(option) => choose(i, option)}
          />
        ))}
      </ol>

      {finished && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/20 bg-primary/5 p-4 sm:p-5"
        >
          <p className="font-semibold text-foreground">
            Bạn trả lời đúng {correct}/{questions.length} câu.{' '}
            <span className="font-normal text-muted-foreground">
              {correct === questions.length
                ? 'Bạn đã hiểu bài rất tốt!'
                : correct * 2 >= questions.length
                  ? 'Khá tốt. Đọc lại các câu sai để nắm chắc hơn.'
                  : 'Thử đọc lại bài rồi làm lại nhé.'}
            </span>
          </p>
          <button
            type="button"
            onClick={restart}
            className="inline-flex items-center gap-1.5 rounded-lg border border-primary/30 bg-background px-3 py-1.5 text-sm font-medium text-primary hover:bg-primary/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Làm lại
          </button>
        </div>
      )}
    </section>
  );
}
