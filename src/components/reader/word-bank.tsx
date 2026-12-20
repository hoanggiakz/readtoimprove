'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Bookmark, BookmarkCheck, Loader2, LogIn, Volume2 } from 'lucide-react';
import { CefrBadge } from '@/components/ui/cefr-badge';
import { pronounceWord } from '@/lib/pronounce';
import type { VocabularyDetailDTO } from '@/lib/sentence-slicer';
import { cn } from '@/lib/utils';

interface WordBankProps {
  words: VocabularyDetailDTO[];
  isSaved: (vocabularyId: string) => boolean;
  onToggleSave: (vocabularyId: string) => Promise<void>;
  isAuthenticated: boolean;
}

const iconButtonClass =
  'inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60';

export function WordBank({ words, isSaved, onToggleSave, isAuthenticated }: WordBankProps) {
  if (words.length === 0) return null;

  return (
    <section aria-labelledby="word-bank-heading" className="space-y-4 border-t border-border/60 pt-8">
      <div className="space-y-1">
        <h2 id="word-bank-heading" className="text-xl font-bold tracking-tight text-foreground">
          Word Bank
        </h2>
        <p className="text-sm text-muted-foreground">{words.length} từ vựng trọng tâm trong bài</p>
      </div>

      <ul className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
        {words.map((word) => (
          <WordBankEntry
            key={word.id}
            word={word}
            isSaved={isSaved(word.id)}
            onToggleSave={onToggleSave}
            isAuthenticated={isAuthenticated}
          />
        ))}
      </ul>
    </section>
  );
}

interface WordBankEntryProps {
  word: VocabularyDetailDTO;
  isSaved: boolean;
  onToggleSave: (vocabularyId: string) => Promise<void>;
  isAuthenticated: boolean;
}

function WordBankEntry({ word, isSaved, onToggleSave, isAuthenticated }: WordBankEntryProps) {
  const [isSaving, setIsSaving] = useState(false);
  const [showAuthNotice, setShowAuthNotice] = useState(false);

  const handleSave = async () => {
    if (!isAuthenticated) {
      setShowAuthNotice(true);
      return;
    }
    setIsSaving(true);
    try {
      await onToggleSave(word.id);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <li className="space-y-2 rounded-xl border border-border/70 bg-card p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span lang="en" className="break-words text-base font-bold text-foreground">
              {word.word}
            </span>
            <CefrBadge level={word.cefrLevel} />
          </div>
          {(word.ipa || word.pos) && (
            <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
              {word.ipa && <span className="font-mono font-medium text-primary/90">{word.ipa}</span>}
              {word.pos && <span className="italic">({word.pos})</span>}
            </p>
          )}
        </div>

        <div className="-mr-1.5 -mt-1.5 flex shrink-0">
          <button
            type="button"
            onClick={() => pronounceWord(word.word, word.audioUrl)}
            title="Nghe phát âm"
            aria-label={`Nghe phát âm ${word.word}`}
            className={iconButtonClass}
          >
            <Volume2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving}
            aria-pressed={isSaved}
            title={isSaved ? 'Bỏ lưu khỏi Sổ từ' : 'Lưu vào Sổ từ'}
            aria-label={`Lưu từ ${word.word} vào Sổ từ vựng`}
            className={cn(iconButtonClass, isSaved && 'text-amber-600 dark:text-amber-400')}
          >
            {isSaving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isSaved ? (
              <BookmarkCheck className="h-4 w-4" />
            ) : (
              <Bookmark className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      <p className="text-sm font-semibold leading-snug text-foreground">{word.meaningVi}</p>

      {(word.exampleEn || word.exampleVi) && (
        <div className="space-y-0.5 text-xs leading-relaxed">
          {word.exampleEn && (
            <p lang="en" className="italic text-foreground/90">
              &ldquo;{word.exampleEn}&rdquo;
            </p>
          )}
          {word.exampleVi && <p className="text-muted-foreground">{word.exampleVi}</p>}
        </div>
      )}

      {showAuthNotice && (
        <p
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/20 bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-300"
        >
          <span>Đăng nhập để lưu từ này vào Sổ từ</span>
          <Link
            href="/login"
            className="inline-flex shrink-0 items-center gap-1 font-semibold text-primary hover:underline"
          >
            <LogIn className="h-3 w-3" aria-hidden="true" />
            <span>Đăng nhập</span>
          </Link>
        </p>
      )}
    </li>
  );
}
