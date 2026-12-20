'use client';

import React, { useId, useRef, useState } from 'react';
import { sliceSentenceText, HighlightMetadata } from '@/lib/sentence-slicer';
import { TranslationMode, ReaderFontSize } from '@/components/reader/reader-toolbar';
import { VocabularyPopover } from '@/components/reader/vocabulary-popover';
import { getCefrInfo } from '@/lib/cefr';
import { cn } from '@/lib/utils';
import { Eye, EyeOff } from 'lucide-react';

export interface SentenceDTO {
  id: string;
  orderIndex: number;
  startsParagraph: boolean;
  textEn: string;
  textVi: string;
  vocabularies: HighlightMetadata[];
}

interface BilingualParagraphProps {
  sentences: SentenceDTO[];
  translationMode: TranslationMode;
  fontSize: ReaderFontSize;
  isSaved: (vocabId: string) => boolean;
  onToggleSave: (vocabId: string) => Promise<void>;
  isAuthenticated: boolean;
}

const FONT_SIZE_CLASSES: Record<ReaderFontSize, string> = {
  SMALL: 'text-base leading-relaxed',
  MEDIUM: 'text-lg leading-relaxed',
  LARGE: 'text-xl leading-relaxed sm:leading-loose',
  EXTRA_LARGE: 'text-2xl leading-relaxed sm:leading-loose',
};

export function BilingualParagraph({
  sentences,
  translationMode,
  fontSize,
  isSaved,
  onToggleSave,
  isAuthenticated,
}: BilingualParagraphProps) {
  const translationId = useId();
  const [isRevealed, setIsRevealed] = useState(false);
  // The sentence under the pointer, marked in both languages so the pair is easy to find.
  const [pairedSentenceId, setPairedSentenceId] = useState<string | null>(null);
  // Which word is open, by its place in the text: the same word can occur in several sentences.
  const [openWordKey, setOpenWordKey] = useState<string | null>(null);
  const openTriggerRef = useRef<HTMLButtonElement | null>(null);

  const isTranslationVisible =
    translationMode === 'ALL' || (translationMode === 'INTERACTIVE' && isRevealed);

  const sentenceProps = (id: string) => ({
    onMouseEnter: () => setPairedSentenceId(id),
    onMouseLeave: () => setPairedSentenceId(null),
    className: cn(
      'rounded transition-colors',
      isTranslationVisible && pairedSentenceId === id && 'bg-primary/10'
    ),
  });

  return (
    <div className="space-y-3 rounded-xl border border-border/70 bg-card p-4 sm:p-5">
      <p lang="en" className={cn('font-sans font-medium text-foreground', FONT_SIZE_CLASSES[fontSize])}>
        {sentences.map((sentence, sentenceIndex) => (
          <React.Fragment key={sentence.id}>
            {sentenceIndex > 0 && ' '}
            <span {...sentenceProps(sentence.id)}>
              {sliceSentenceText(sentence.textEn, sentence.vocabularies).map((slice, idx) => {
                const highlight = slice.isHighlight ? slice.highlight : undefined;
                const vocab = highlight?.vocabulary;
                if (!highlight || !vocab) {
                  return <React.Fragment key={idx}>{slice.text}</React.Fragment>;
                }

                const cefrInfo = getCefrInfo(vocab.cefrLevel);
                const wordKey = `${sentence.id}:${highlight.startOffset}`;
                const isOpen = openWordKey === wordKey;

                return (
                  <span key={idx} className="relative inline-block">
                    <button
                      type="button"
                      ref={isOpen ? openTriggerRef : undefined}
                      onClick={() => setOpenWordKey(isOpen ? null : wordKey)}
                      aria-haspopup="dialog"
                      aria-expanded={isOpen}
                      aria-label={`Từ vựng: ${vocab.word}, cấp độ ${vocab.cefrLevel}`}
                      className={cn(
                        'relative rounded px-0.5 font-semibold underline underline-offset-4 cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                        cefrInfo.highlightClasses,
                        isOpen && 'ring-2 ring-primary/60'
                      )}
                    >
                      {slice.text}
                    </button>

                    {isOpen && (
                      <VocabularyPopover
                        vocabulary={vocab}
                        onClose={() => setOpenWordKey(null)}
                        triggerRef={openTriggerRef}
                        isSaved={isSaved(vocab.id)}
                        onToggleSave={() => onToggleSave(vocab.id)}
                        isAuthenticated={isAuthenticated}
                      />
                    )}
                  </span>
                );
              })}
            </span>
          </React.Fragment>
        ))}
      </p>

      {translationMode === 'INTERACTIVE' && (
        <button
          type="button"
          onClick={() => setIsRevealed(!isRevealed)}
          aria-expanded={isRevealed}
          aria-controls={translationId}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-primary/25 px-3 text-sm font-medium text-primary transition-colors hover:bg-primary/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {isRevealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          <span>{isRevealed ? 'Ẩn tiếng Việt' : 'Hiển thị tiếng Việt'}</span>
        </button>
      )}

      {/* Stays in the page while hidden, so search engines still index the translation. */}
      <p
        id={translationId}
        lang="vi"
        hidden={!isTranslationVisible}
        className="border-t border-dashed border-border/70 pt-3 font-serif text-base italic leading-relaxed text-muted-foreground"
      >
        {sentences.map((sentence, sentenceIndex) => (
          <React.Fragment key={sentence.id}>
            {sentenceIndex > 0 && ' '}
            <span {...sentenceProps(sentence.id)}>{sentence.textVi}</span>
          </React.Fragment>
        ))}
      </p>
    </div>
  );
}
