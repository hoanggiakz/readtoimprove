'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  ReaderToolbar,
  TranslationMode,
  ReaderFontSize,
} from '@/components/reader/reader-toolbar';
import {
  BilingualSentenceItem,
  SentenceDTO,
} from '@/components/reader/bilingual-sentence-item';
import { saveVocabularyAction, unsaveVocabularyAction } from '@/lib/actions/vocabulary';
import { WordBank } from '@/components/reader/word-bank';
import { collectWordBank } from '@/lib/word-bank';
import { BookOpen } from 'lucide-react';

interface BilingualSentenceListProps {
  sentences: SentenceDTO[];
  initialSavedVocabIds?: string[];
  isAuthenticated?: boolean;
}

const STORAGE_TRANSLATION_KEY = 'readtoimprove:translation-mode';
const STORAGE_FONT_KEY = 'readtoimprove:reader-font-size';

export function BilingualSentenceList({
  sentences,
  initialSavedVocabIds = [],
  isAuthenticated = false,
}: BilingualSentenceListProps) {
  // Initial SSR state defaults to ALL and MEDIUM to guarantee full indexability and avoid hydration mismatch
  const [translationMode, setTranslationMode] = useState<TranslationMode>('ALL');
  const [fontSize, setFontSize] = useState<ReaderFontSize>('MEDIUM');
  const [activeSentenceId, setActiveSentenceId] = useState<string | null>(null);

  // In-memory set of saved vocabulary IDs for this user
  const [savedVocabIds, setSavedVocabIds] = useState<Set<string>>(
    () => new Set(initialSavedVocabIds)
  );

  // Sync preference from localStorage after initial hydration
  useEffect(() => {
    try {
      const savedMode = localStorage.getItem(STORAGE_TRANSLATION_KEY) as TranslationMode | null;
      if (savedMode && ['ALL', 'INTERACTIVE', 'HIDE'].includes(savedMode)) {
        setTranslationMode(savedMode);
      }

      const savedFont = localStorage.getItem(STORAGE_FONT_KEY) as ReaderFontSize | null;
      if (savedFont && ['SMALL', 'MEDIUM', 'LARGE', 'EXTRA_LARGE'].includes(savedFont)) {
        setFontSize(savedFont);
      }
    } catch {
      // Ignore localStorage errors in private browsing/restricted environments
    }
  }, []);

  const handleTranslationModeChange = (mode: TranslationMode) => {
    setTranslationMode(mode);
    try {
      localStorage.setItem(STORAGE_TRANSLATION_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  };

  const handleFontSizeChange = (size: ReaderFontSize) => {
    setFontSize(size);
    try {
      localStorage.setItem(STORAGE_FONT_KEY, size);
    } catch {
      // Ignore storage errors
    }
  };

  const setSaved = (vocabularyId: string, saved: boolean) => {
    setSavedVocabIds((current) => {
      const next = new Set(current);
      if (saved) next.add(vocabularyId);
      else next.delete(vocabularyId);
      return next;
    });
  };

  const handleToggleSave = async (vocabularyId: string) => {
    const wasSaved = savedVocabIds.has(vocabularyId);

    // Optimistic UI update
    setSaved(vocabularyId, !wasSaved);

    // Dispatch explicit server action based on prior state (race-free)
    const action = wasSaved ? unsaveVocabularyAction : saveVocabularyAction;
    try {
      const result = await action({ vocabularyId });
      if (result.success) return;
      console.error('Failed to update saved vocabulary status:', result.message);
    } catch (error) {
      console.error('Failed to update saved vocabulary status:', error);
    }

    // Roll back this word only: other words may have been saved in the meantime.
    setSaved(vocabularyId, wasSaved);
  };

  const wordBank = useMemo(() => collectWordBank(sentences ?? []), [sentences]);

  if (!sentences || sentences.length === 0) {
    return (
      <div className="p-8 sm:p-12 text-center rounded-2xl border border-dashed border-border/80 bg-muted/20 my-6">
        <BookOpen className="w-8 h-8 text-muted-foreground/60 mx-auto mb-3" />
        <h3 className="text-base font-semibold text-foreground mb-1">
          Chưa có nội dung câu song ngữ
        </h3>
        <p className="text-xs text-muted-foreground max-w-sm mx-auto">
          Bài viết này đang được cập nhật các câu đối chiếu và từ vựng trọng tâm.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {/* The toolbar is sticky inside this block, so it lets go before the Word Bank. */}
      <div className="space-y-6">
        {/* Sticky Reader Controls Toolbar */}
        <ReaderToolbar
          translationMode={translationMode}
          onTranslationModeChange={handleTranslationModeChange}
          fontSize={fontSize}
          onFontSizeChange={handleFontSizeChange}
          sentenceCount={sentences.length}
        />

        {/* Sequential Bilingual Sentences */}
        <section
          aria-label="Nội dung bài báo song ngữ"
          className="space-y-4 pt-2"
        >
          {sentences.map((sentence) => (
            <BilingualSentenceItem
              key={sentence.id}
              sentence={sentence}
              translationMode={translationMode}
              fontSize={fontSize}
              isActive={activeSentenceId === sentence.id}
              onActivate={() => setActiveSentenceId(sentence.id)}
              isSaved={(vocabId) => savedVocabIds.has(vocabId)}
              onToggleSave={handleToggleSave}
              isAuthenticated={isAuthenticated}
            />
          ))}
        </section>
      </div>

      <WordBank
        words={wordBank}
        isSaved={(vocabId) => savedVocabIds.has(vocabId)}
        onToggleSave={handleToggleSave}
        isAuthenticated={isAuthenticated}
      />
    </div>
  );
}
