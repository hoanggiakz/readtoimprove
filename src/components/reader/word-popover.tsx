'use client';

import React, { useEffect, useRef } from 'react';
import Link from 'next/link';
import { ArrowRight, Loader2, Volume2, X } from 'lucide-react';
import { pronounceWord } from '@/lib/pronounce';
import { wordHref } from '@/lib/glossary/tokens';
import { hasWordPage, type GlossaryEntry } from '@/lib/glossary/types';
import type { GlossaryStatus } from '@/components/reader/glossary-context';
import { useAnchoredPopover } from '@/components/reader/use-anchored-popover';
import { KnownWordButton } from '@/components/learner/known-word-button';
import { countActivity } from '@/lib/activity/client';

interface WordPopoverProps {
  /** The word as written in the sentence. */
  word: string;
  entry: GlossaryEntry | undefined;
  status: GlossaryStatus;
  onClose: () => void;
  triggerRef?: React.RefObject<HTMLElement | null>;
}

const KIND_LABEL: Partial<Record<GlossaryEntry['kind'], string>> = {
  function: 'từ ngữ pháp',
  name: 'tên riêng',
};

/** The meaning of any tapped word, in this article's context. */
export function WordPopover({ word, entry, status, onClose, triggerRef }: WordPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  useAnchoredPopover(popoverRef, onClose, triggerRef);
  // One tap, one lookup: the popover is mounted for each word tapped.
  useEffect(() => {
    countActivity('wordLookups');
  }, []);

  const showLemma = entry && entry.kind === 'word' && entry.lemma !== word.toLowerCase();

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={`Nghĩa của từ ${word}`}
      className="absolute left-0 top-full z-40 mt-2 w-[280px] max-w-[calc(100vw-2rem)] rounded-xl border border-border/90 bg-popover p-3.5 text-left font-sans text-popover-foreground shadow-xl backdrop-blur-sm duration-150 animate-in fade-in-50 zoom-in-95 sm:w-[320px]"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-base font-bold tracking-tight text-foreground">{word}</span>
            {showLemma && <span className="text-xs text-muted-foreground">từ gốc: {entry.lemma}</span>}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            {entry?.ipa && <span className="font-mono font-medium text-primary/90">{entry.ipa}</span>}
            {entry?.pos && <span className="italic">({entry.pos})</span>}
            {entry && KIND_LABEL[entry.kind] && <span>· {KIND_LABEL[entry.kind]}</span>}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                pronounceWord(word);
              }}
              className="rounded-md p-1 transition-colors hover:bg-muted/80 hover:text-primary"
              title="Nghe phát âm"
              aria-label={`Nghe phát âm ${word}`}
            >
              <Volume2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
          title="Đóng (Esc)"
          aria-label="Đóng nghĩa của từ"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-2 border-t border-border/60 pt-2">
        {entry ? (
          <p className="text-sm font-semibold leading-snug text-foreground">{entry.meaningVi}</p>
        ) : status === 'loading' ? (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Đang tải nghĩa…
          </p>
        ) : status === 'error' ? (
          <p className="text-xs text-muted-foreground">Chưa tải được nghĩa. Hãy chạm lại sau giây lát.</p>
        ) : status === 'none' ? (
          <p className="text-xs text-muted-foreground">Bài này chưa có bảng tra nghĩa từ.</p>
        ) : (
          <p className="text-xs text-muted-foreground">Từ này chưa có nghĩa trong bảng tra của bài.</p>
        )}
      </div>

      {hasWordPage(entry) && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <Link
            href={wordHref(entry.lemma)}
            className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
          >
            <span>Xem chi tiết “{entry.lemma}”</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <KnownWordButton lemma={entry.lemma} />
        </div>
      )}
    </div>
  );
}
