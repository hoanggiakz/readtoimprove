import React from 'react';
import { GraduationCap } from 'lucide-react';
import type { StoredGrammarPoint } from '@/lib/lesson/plan';

interface GrammarPointsProps {
  points: StoredGrammarPoint[];
  sentences: Array<{ id: string; textEn: string }>;
}

/** The sentence with the quote marked, or the quote alone when the sentence changed since. */
function QuotedSentence({ point, text }: { point: StoredGrammarPoint; text?: string }) {
  if (!text || text.slice(point.start, point.end) !== point.quote) {
    return <mark className="rounded bg-primary/15 px-0.5 text-foreground">{point.quote}</mark>;
  }
  return (
    <>
      {text.slice(0, point.start)}
      <mark className="rounded bg-primary/15 px-0.5 font-semibold text-foreground">{point.quote}</mark>
      {text.slice(point.end)}
    </>
  );
}

/** One or two grammar structures of the article, explained in Vietnamese. */
export function GrammarPoints({ points, sentences }: GrammarPointsProps) {
  if (points.length === 0) return null;
  const textOf = new Map(sentences.map((s) => [s.id, s.textEn]));

  return (
    <section aria-labelledby="grammar-points-heading" className="space-y-4">
      <div className="space-y-1">
        <h2 id="grammar-points-heading" className="flex items-center gap-2 text-xl font-bold tracking-tight text-foreground">
          <GraduationCap className="h-5 w-5 text-primary" aria-hidden="true" />
          Điểm ngữ pháp trong bài
        </h2>
        <p className="text-sm text-muted-foreground">Những cấu trúc đáng học mà bài báo dùng, giải thích ngắn bằng tiếng Việt.</p>
      </div>

      <ol className="space-y-4">
        {points.map((point, i) => (
          <li key={`${point.sentenceId}:${point.start}`} className="space-y-3 rounded-2xl border border-border/80 bg-card p-4 sm:p-5">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="text-base font-bold text-foreground">
                {i + 1}. {point.title}
              </h3>
              {point.pattern && (
                <code lang="en" className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs text-foreground/90 sm:text-sm">
                  {point.pattern}
                </code>
              )}
            </div>

            <blockquote lang="en" className="border-l-4 border-primary/40 pl-3 text-sm leading-relaxed text-foreground/90 sm:text-base">
              <QuotedSentence point={point} text={textOf.get(point.sentenceId)} />
            </blockquote>

            <p className="text-sm leading-relaxed text-foreground">{point.explanationVi}</p>

            {point.exampleEn && (
              <div className="space-y-0.5 rounded-xl bg-muted/40 p-3 text-sm">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Ví dụ</p>
                <p lang="en" className="italic text-foreground/90">
                  {point.exampleEn}
                </p>
                {point.exampleVi && <p className="text-muted-foreground">{point.exampleVi}</p>}
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
