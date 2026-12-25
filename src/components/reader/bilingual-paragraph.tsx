'use client';

import React, { useId, useRef, useState } from 'react';
import { sliceSentenceText, HighlightMetadata } from '@/lib/sentence-slicer';
import { TranslationMode, ReaderFontSize } from '@/components/reader/reader-toolbar';
import { VocabularyPopover } from '@/components/reader/vocabulary-popover';
import { WordPopover } from '@/components/reader/word-popover';
import { useGlossary } from '@/components/reader/glossary-context';
import { findNameRuns, glossaryKey, tokenize, wordHref, type NameRun } from '@/lib/glossary/tokens';
import { hasWordPage, type GlossaryEntry } from '@/lib/glossary/types';
import { getCefrInfo } from '@/lib/cefr';
import { cn } from '@/lib/utils';
import { isPhraseKind, VOCABULARY_KIND_LABELS } from '@/lib/vocabulary-kind';
import { Eye, EyeOff, Headphones } from 'lucide-react';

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
  /** The sentence being read aloud, marked in the text. */
  activeSentenceId?: string | null;
  /** Reads the article aloud from this paragraph; absent when the browser has no voice. */
  onListen?: () => void;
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
  activeSentenceId = null,
  onListen,
}: BilingualParagraphProps) {
  const glossary = useGlossary();
  const translationId = useId();
  const [isRevealed, setIsRevealed] = useState(false);
  // The sentence under the pointer, marked in both languages so the pair is easy to find.
  const [pairedSentenceId, setPairedSentenceId] = useState<string | null>(null);
  // Which word is open, by its place in the text: the same word can occur in several sentences.
  // Word Bank words use "sentenceId:offset", any other tapped word "t:sentenceId:offset".
  const [openWordKey, setOpenWordKey] = useState<string | null>(null);
  const openTriggerRef = useRef<HTMLElement | null>(null);
  const closeWord = React.useCallback(() => setOpenWordKey(null), []);

  const isTranslationVisible =
    translationMode === 'ALL' || (translationMode === 'INTERACTIVE' && isRevealed);

  // One listener for every plain word of the paragraph, instead of one per word.
  const handleWordTap = (event: React.MouseEvent<HTMLParagraphElement>) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-word-key]');
    if (!target || !event.currentTarget.contains(target)) return;
    // Selecting text to copy it is not a tap.
    if (window.getSelection()?.toString()) return;
    const key = target.dataset.wordKey!;
    glossary.load();
    setOpenWordKey((current) => (current === key ? null : key));
  };

  const sentenceProps = (id: string) => ({
    onMouseEnter: () => setPairedSentenceId(id),
    onMouseLeave: () => setPairedSentenceId(null),
    className: cn(
      'rounded transition-colors',
      isTranslationVisible && pairedSentenceId === id && 'bg-primary/10',
      activeSentenceId === id && 'bg-amber-200/70 dark:bg-amber-500/25'
    ),
  });

  /** The longest name a word at `position` of the sentence belongs to, among the runs the glossary says are one name. */
  const nameAt = (runs: NameRun[], position: number) => {
    let best: { run: NameRun; entry: GlossaryEntry } | null = null;
    for (const run of runs) {
      if (position < run.start || position >= run.end) continue;
      const entry = glossary.lookup(run.key);
      if (entry?.kind === 'name' && (!best || run.end - run.start > best.run.end - best.run.start)) best = { run, entry };
    }
    return best;
  };

  const renderPlainText = (sentenceId: string, text: string, offset: number, runs: NameRun[]): React.ReactNode => {
    // Without a glossary there is nothing to show for a plain word.
    if (glossary.status === 'none') return text;
    const prefix = `t:${sentenceId}:`;
    // A tapped word inside a name opens the whole name, so its other words are marked too.
    const openName = openWordKey?.startsWith(prefix) ? nameAt(runs, Number(openWordKey.slice(prefix.length))) : null;
    return tokenize(text).map((token) => {
      if (!token.isWord) return <React.Fragment key={token.start}>{token.text}</React.Fragment>;
      const position = offset + token.start;
      const key = `${prefix}${position}`;
      if (openWordKey !== key) {
        const inOpenName = openName && position >= openName.run.start && position < openName.run.end;
        return (
          <span
            key={token.start}
            data-word-key={key}
            className={cn('cursor-pointer rounded-sm transition-colors hover:bg-primary/10', inOpenName && 'bg-primary/15')}
          >
            {token.text}
          </span>
        );
      }
      return (
        <span key={token.start} className="relative inline-block">
          <span
            data-word-key={key}
            ref={openTriggerRef}
            className="cursor-pointer rounded-sm bg-primary/15 ring-2 ring-primary/40"
          >
            {token.text}
          </span>
          <WordPopover
            word={openName ? openName.run.text : token.text}
            entry={openName ? openName.entry : glossary.lookup(glossaryKey(token.text))}
            status={glossary.status}
            onClose={closeWord}
            triggerRef={openTriggerRef}
          />
        </span>
      );
    });
  };

  const renderSentence = (sentence: SentenceDTO) => {
    let offset = 0;
    const runs = glossary.status === 'none' ? [] : findNameRuns(sentence.textEn);
    return sliceSentenceText(sentence.textEn, sentence.vocabularies).map((slice, idx) => {
      const sliceOffset = offset;
      offset += slice.text.length;
      const highlight = slice.isHighlight ? slice.highlight : undefined;
      const vocab = highlight?.vocabulary;
      if (!highlight || !vocab) {
        return <React.Fragment key={idx}>{renderPlainText(sentence.id, slice.text, sliceOffset, runs)}</React.Fragment>;
      }

      const cefrInfo = getCefrInfo(vocab.cefrLevel);
      const wordKey = `${sentence.id}:${highlight.startOffset}`;
      const isOpen = openWordKey === wordKey;
      const entry = isOpen ? glossary.lookup(glossaryKey(slice.text)) : undefined;

      return (
        <span key={idx} className="relative inline-block">
          <button
            type="button"
            ref={
              isOpen
                ? (el) => {
                    openTriggerRef.current = el;
                  }
                : undefined
            }
            onClick={() => {
              glossary.load();
              setOpenWordKey(isOpen ? null : wordKey);
            }}
            aria-haspopup="dialog"
            aria-expanded={isOpen}
            aria-label={`${VOCABULARY_KIND_LABELS[vocab.kind ?? 'WORD']}: ${vocab.word}, cấp độ ${vocab.cefrLevel}`}
            className={cn(
              'relative rounded px-0.5 font-semibold underline underline-offset-4 cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary',
              cefrInfo.highlightClasses,
              // A phrase is marked as one unit: dashed, so it reads apart from single words.
              isPhraseKind(vocab.kind) && 'decoration-dashed decoration-2',
              isOpen && 'ring-2 ring-primary/60'
            )}
          >
            {slice.text}
          </button>

          {isOpen && (
            <VocabularyPopover
              vocabulary={vocab}
              onClose={closeWord}
              triggerRef={openTriggerRef}
              isSaved={isSaved(vocab.id)}
              onToggleSave={() => onToggleSave(vocab.id)}
              isAuthenticated={isAuthenticated}
              detailHref={hasWordPage(entry) ? wordHref(entry.lemma) : undefined}
            />
          )}
        </span>
      );
    });
  };

  return (
    <div className="space-y-3 rounded-xl border border-border/70 bg-card p-4 sm:p-5">
      {/* Plain words are a pointer shortcut; keyboard users reach meanings through the Word Bank and word pages. */}
      <p
        lang="en"
        onClick={handleWordTap}
        className={cn('font-sans font-medium text-foreground', FONT_SIZE_CLASSES[fontSize])}
      >
        {sentences.map((sentence, sentenceIndex) => (
          <React.Fragment key={sentence.id}>
            {sentenceIndex > 0 && ' '}
            <span data-sentence-id={sentence.id} {...sentenceProps(sentence.id)}>
              {renderSentence(sentence)}
            </span>
          </React.Fragment>
        ))}
      </p>

      {(translationMode === 'INTERACTIVE' || onListen) && (
        <div className="flex flex-wrap items-center gap-2">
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
          {onListen && (
            <button
              type="button"
              onClick={onListen}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium text-foreground/80 transition-colors hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Headphones className="h-4 w-4" />
              <span>Nghe đoạn này</span>
            </button>
          )}
        </div>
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
