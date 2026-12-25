'use client';

import React from 'react';
import Link from 'next/link';
import { Gauge, Loader2, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CefrBadge } from '@/components/ui/cefr-badge';
import { useReadingFit } from '@/components/learner/reading-fit-store';
import {
  FIT_BAND_LABEL,
  FIT_LEVELS,
  easiestArticles,
  recommendArticles,
  type ArticleFit,
  type FitBand,
} from '@/lib/reading-fit';

const BAND_STYLE: Record<FitBand, string> = {
  easy: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
  fit: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800',
  stretch: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800',
  hard: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800',
};

function percent(coverage: number): string {
  // Floor, so 97.96% does not read as 98% and land in the wrong band.
  return `${Math.floor(coverage * 1000) / 10}%`;
}

function fitTitle(fit: ArticleFit): string {
  return `Bạn đã biết khoảng ${percent(fit.coverage)} số từ trong bài · ${fit.newWords} từ mới`;
}

/** Share of known words of one article, on its card. Nothing until a level is picked. */
export function FitBadge({ articleId, className }: { articleId: string; className?: string }) {
  const { byId } = useReadingFit();
  const fit = byId.get(articleId);
  if (!fit) return null;
  return (
    <span
      title={fitTitle(fit)}
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold',
        BAND_STYLE[fit.band],
        className
      )}
    >
      <Gauge className="h-3 w-3" aria-hidden="true" />
      {percent(fit.coverage)} · {FIT_BAND_LABEL[fit.band]}
    </span>
  );
}

/**
 * Level picker and the unread articles that fit the reader best; with
 * `articleLevel` (the CEFR filter of the list), only articles of that level.
 */
export function ReadingFitPanel({ articleLevel }: { articleLevel?: string }) {
  const { status, level, loggedIn, fits, sessionReady, setLevel } = useReadingFit();
  const candidates = articleLevel ? fits.filter((f) => f.cefrLevel === articleLevel) : fits;
  const fitting = recommendArticles(candidates);
  // Nothing fits yet (news is hard at A2–B1): the easiest ones, said plainly.
  const picks = fitting.length > 0 ? fitting : easiestArticles(candidates);
  const onlyHard = fitting.length === 0 && picks.length > 0;
  const loading = !sessionReady || status === 'idle' || status === 'loading';

  return (
    <section
      aria-labelledby="reading-fit-heading"
      className="space-y-4 rounded-2xl border border-primary/20 bg-primary/[0.03] p-5 sm:p-6"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 id="reading-fit-heading" className="flex items-center gap-2 text-base font-bold text-foreground">
            <Sparkles className="h-4 w-4 text-primary" />
            Gợi ý bài vừa sức
          </h2>
          <p className="max-w-2xl text-xs text-muted-foreground">
            Bài vừa sức là bài bạn đã biết 95–98% số từ: đủ để hiểu mạch bài mà vẫn gặp từ mới để học.
            {loggedIn
              ? ' Từ đã thuộc trong Sổ từ và từ bạn đánh dấu “Đã biết” cũng được tính; từ đang học thì chưa.'
              : ' Đăng nhập để tính cả từ đã thuộc trong Sổ từ và từ bạn đánh dấu “Đã biết”.'}
          </p>
        </div>
        <div role="radiogroup" aria-label="Trình độ từ vựng của bạn" className="flex shrink-0 items-center gap-1.5">
          <span className="mr-1 text-xs font-medium text-muted-foreground">Trình độ của bạn:</span>
          {FIT_LEVELS.map((l) => (
            <button
              key={l}
              type="button"
              role="radio"
              aria-checked={level === l}
              disabled={!sessionReady}
              onClick={() => setLevel(l)}
              className={cn(
                'rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors',
                level === l
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-background text-foreground hover:border-primary/50 hover:text-primary'
              )}
            >
              {l}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Đang tính độ vừa sức…
        </p>
      ) : status === 'error' ? (
        <p className="text-xs text-muted-foreground">Chưa tính được độ vừa sức. Hãy thử tải lại trang.</p>
      ) : !level ? (
        <p className="text-xs text-muted-foreground">
          Chọn trình độ để xem bạn đã biết bao nhiêu phần trăm từ trong mỗi bài.
        </p>
      ) : picks.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Bạn đã đọc hết các bài {articleLevel ? `cấp ${articleLevel} ` : ''}hiện có. Hãy quay lại khi có bài mới.
        </p>
      ) : (
        <div className="space-y-3">
          {onlyHard && (
            <p className="text-xs text-muted-foreground">
              Chưa có bài vừa sức với trình độ {level}. Đây là những bài dễ nhất với bạn: đọc chậm và tra từ mới nhé.
            </p>
          )}
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {picks.map((fit) => (
              <li key={fit.articleId}>
                <Link
                  href={`/articles/${fit.slug}`}
                  title={fitTitle(fit)}
                  className="flex h-full flex-col gap-2 rounded-xl border border-border/70 bg-card p-3.5 transition-colors hover:border-primary/50"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <CefrBadge level={fit.cefrLevel} showLabel={false} />
                    <FitBadge articleId={fit.articleId} />
                  </div>
                  <span className="line-clamp-2 text-sm font-semibold leading-snug text-foreground">{fit.titleEn}</span>
                  <span className="line-clamp-1 font-serif text-xs italic text-muted-foreground">{fit.titleVi}</span>
                  <span className="mt-auto text-[11px] text-muted-foreground">
                    {fit.newWords} từ mới · {fit.readingTimeMinutes} phút đọc
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
