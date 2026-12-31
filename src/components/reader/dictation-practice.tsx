'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Eye, EyeOff, Headphones, RotateCcw, Turtle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { checkDictation, dictationWords, type DictationMark, type DictationResult } from '@/lib/dictation';
import { englishVoices, RATE_KEY, readStored, VOICE_KEY } from '@/components/reader/use-read-aloud';
import { countActivity } from '@/lib/activity/client';

export interface DictationSentence {
  id: string;
  textEn: string;
  textVi: string;
}

interface Progress {
  index: number;
  /** Best accuracy (0 to 1) per sentence id. */
  best: Record<string, number>;
}

const SLOW_RATE = 0.7;

function storageKey(articleId: string) {
  return `rti:dictation:${articleId}`;
}

function loadProgress(articleId: string): Progress {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(articleId)) ?? 'null');
    if (raw && typeof raw.index === 'number' && raw.best && typeof raw.best === 'object') return raw;
  } catch {
    // Unreadable or no storage: start over.
  }
  return { index: 0, best: {} };
}

function saveProgress(articleId: string, progress: Progress) {
  try {
    localStorage.setItem(storageKey(articleId), JSON.stringify(progress));
  } catch {
    // Private browsing: progress lasts for this page only.
  }
}

function percent(value: number) {
  return `${Math.round(value * 100)}%`;
}

function Mark({ mark }: { mark: DictationMark }) {
  switch (mark.type) {
    case 'correct':
      return <span className="text-emerald-700 dark:text-emerald-400">{mark.expected}</span>;
    case 'typo':
      return (
        <span className="inline-flex flex-col items-center leading-tight" title={`Bạn gõ: ${mark.typed}`}>
          <span className="text-amber-700 underline decoration-wavy decoration-amber-500/70 underline-offset-4 dark:text-amber-400">
            {mark.expected}
          </span>
          <span className="text-[11px] text-muted-foreground">gần đúng: {mark.typed}</span>
        </span>
      );
    case 'wrong':
      return (
        <span className="inline-flex flex-col items-center leading-tight">
          <span className="font-semibold text-red-700 dark:text-red-400">{mark.expected}</span>
          <span className="text-[11px] text-muted-foreground line-through">{mark.typed}</span>
        </span>
      );
    case 'missing':
      return (
        <span
          className="rounded border border-dashed border-red-500/70 px-1 text-red-700 dark:text-red-400"
          title="Bạn bỏ sót từ này"
        >
          {mark.expected}
        </span>
      );
    case 'extra':
      return (
        <span className="text-muted-foreground/70 line-through" title="Từ này không có trong câu">
          {mark.typed}
        </span>
      );
  }
}

/**
 * Dictation: the sentence is hidden, the learner listens to it (normal or
 * slow, with the voice chosen in the reader) and types it, then each word is
 * marked. Progress is kept in this browser only.
 */
export function DictationPractice({ articleId, sentences: allSentences }: { articleId: string; sentences: DictationSentence[] }) {
  // A sentence with no word in it (a lone dash or number list marker) has nothing to dictate.
  const sentences = useMemo(() => allSentences.filter((s) => dictationWords(s.textEn).length > 0), [allSentences]);

  const [supported, setSupported] = useState<boolean | null>(null);
  const [progress, setProgress] = useState<Progress>({ index: 0, best: {} });
  const [typed, setTyped] = useState('');
  const [result, setResult] = useState<DictationResult | null>(null);
  const [showVi, setShowVi] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const index = Math.min(progress.index, Math.max(sentences.length - 1, 0));
  const sentence = sentences[index];

  useEffect(() => {
    // Stored progress and the voice list only exist in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setProgress(loadProgress(articleId));
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setSupported(false);
      return;
    }
    const synth = window.speechSynthesis;
    const update = () => setSupported(englishVoices().length > 0);
    update();
    synth.addEventListener('voiceschanged', update);
    return () => {
      synth.removeEventListener('voiceschanged', update);
      synth.cancel();
    };
  }, [articleId]);

  const speak = useCallback((text: string, slow = false) => {
    const synth = window.speechSynthesis;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = englishVoices();
    const voice = voices.find((v) => v.voiceURI === readStored(VOICE_KEY)) ?? voices[0];
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang ?? 'en-US';
    const storedRate = Number(readStored(RATE_KEY));
    const rate = storedRate > 0 && storedRate <= 2 ? storedRate : 1;
    utterance.rate = slow ? Math.min(rate, SLOW_RATE) : rate;
    utterance.onstart = () => setSpeaking(true);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    synth.speak(utterance);
  }, []);

  const goTo = useCallback(
    (next: number, play: boolean) => {
      const target = Math.max(0, Math.min(next, sentences.length - 1));
      const updated = { ...progress, index: target };
      setProgress(updated);
      saveProgress(articleId, updated);
      setTyped('');
      setResult(null);
      if (play && supported && sentences[target]) speak(sentences[target].textEn);
      inputRef.current?.focus();
    },
    [articleId, progress, sentences, speak, supported]
  );

  const check = useCallback(() => {
    if (!sentence || !typed.trim()) return;
    const checked = checkDictation(sentence.textEn, typed);
    setResult(checked);
    countActivity('dictationChecks');
    if (checked.accuracy === 1) countActivity('dictationCorrect');
    const best = Math.max(progress.best[sentence.id] ?? 0, checked.accuracy);
    const updated = { ...progress, best: { ...progress.best, [sentence.id]: best } };
    setProgress(updated);
    saveProgress(articleId, updated);
  }, [articleId, progress, sentence, typed]);

  const retry = useCallback(() => {
    setResult(null);
    setTyped('');
    inputRef.current?.focus();
  }, []);

  const reset = useCallback(() => {
    const fresh = { index: 0, best: {} };
    setProgress(fresh);
    saveProgress(articleId, fresh);
    setTyped('');
    setResult(null);
  }, [articleId]);

  if (sentences.length === 0) {
    return <p className="text-sm text-muted-foreground">Bài này chưa có câu nào để luyện chép chính tả.</p>;
  }

  const done = sentences.filter((s) => progress.best[s.id] !== undefined);
  const average = done.length ? done.reduce((sum, s) => sum + progress.best[s.id], 0) / done.length : 0;
  const isLast = index === sentences.length - 1;

  return (
    <div className="space-y-5">
      {/* Progress */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground sm:text-sm">
        <span className="font-medium text-foreground">
          Câu {index + 1}/{sentences.length}
        </span>
        <span aria-live="polite">
          Đã làm {done.length}/{sentences.length} câu
          {done.length > 0 && <> · Độ chính xác trung bình {percent(average)}</>}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className="h-full bg-primary transition-all" style={{ width: `${(done.length / sentences.length) * 100}%` }} />
      </div>

      {supported === false && (
        <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-300">
          Trình duyệt này không có giọng đọc tiếng Anh nên không phát được câu. Hãy thử Chrome, Edge hoặc Safari, hoặc cài thêm
          giọng tiếng Anh trong cài đặt của máy.
        </p>
      )}

      <div className="space-y-4 rounded-2xl border border-border/80 bg-card p-4 shadow-sm sm:p-6">
        {/* Listen */}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" onClick={() => speak(sentence.textEn)} disabled={!supported} className="gap-1.5">
            <Headphones className="h-4 w-4" />
            <span>{speaking ? 'Đang đọc…' : 'Nghe câu'}</span>
          </Button>
          <Button type="button" variant="outline" onClick={() => speak(sentence.textEn, true)} disabled={!supported} className="gap-1.5">
            <Turtle className="h-4 w-4" />
            <span>Nghe chậm</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowVi((v) => !v)}
            className="ml-auto gap-1.5 text-muted-foreground"
            aria-pressed={showVi}
          >
            {showVi ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            <span>{showVi ? 'Ẩn gợi ý' : 'Gợi ý tiếng Việt'}</span>
          </Button>
        </div>

        {showVi && !result && <p className="text-sm italic text-muted-foreground">{sentence.textVi}</p>}

        {/* Type */}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (result) {
              if (!isLast) goTo(index + 1, true);
            } else check();
          }}
          className="space-y-3"
        >
          <label htmlFor="dictation-input" className="sr-only">
            Gõ lại câu bạn nghe được
          </label>
          <textarea
            id="dictation-input"
            ref={inputRef}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            readOnly={result !== null}
            rows={3}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="Nghe rồi gõ lại câu tiếng Anh ở đây, nhấn Enter để kiểm tra"
            className="w-full resize-y rounded-xl border border-border bg-background px-3 py-2 text-base leading-relaxed focus:outline-none focus-visible:ring-2 focus-visible:ring-primary read-only:bg-muted/40"
          />

          {!result ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={!typed.trim()} className="gap-1.5">
                <Check className="h-4 w-4" />
                <span>Kiểm tra</span>
              </Button>
              <span className="text-xs text-muted-foreground">Không tính chữ hoa và dấu câu.</span>
            </div>
          ) : (
            <div className="space-y-4">
              <div
                className={cn(
                  'rounded-xl border p-4',
                  result.accuracy === 1 ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-border bg-muted/30'
                )}
              >
                <p className="mb-3 text-sm font-semibold">
                  {result.accuracy === 1
                    ? 'Chính xác hoàn toàn!'
                    : `Đúng ${result.correct}/${result.total} từ (${percent(result.accuracy)})${result.typos ? `, ${result.typos} từ gần đúng` : ''}`}
                </p>
                <p className="flex flex-wrap items-start gap-x-2 gap-y-2 text-base leading-relaxed" aria-label="Kết quả từng từ">
                  {result.marks.map((mark, i) => (
                    <Mark key={i} mark={mark} />
                  ))}
                </p>
                <div className="mt-4 space-y-1 border-t border-border/60 pt-3">
                  <p className="text-sm font-medium text-foreground">{sentence.textEn}</p>
                  <p className="text-sm italic text-muted-foreground">{sentence.textVi}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!isLast && (
                  <Button type="submit" className="gap-1.5">
                    <span>Câu tiếp</span>
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                )}
                <Button type="button" variant="outline" onClick={retry} className="gap-1.5">
                  <RotateCcw className="h-4 w-4" />
                  <span>Làm lại câu này</span>
                </Button>
              </div>
            </div>
          )}
        </form>

        <div className="flex items-center justify-between border-t border-border/60 pt-3">
          <Button type="button" variant="ghost" size="sm" onClick={() => goTo(index - 1, false)} disabled={index === 0} className="gap-1">
            <ChevronLeft className="h-4 w-4" />
            <span>Câu trước</span>
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => goTo(index + 1, false)} disabled={isLast} className="gap-1">
            <span>Bỏ qua</span>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {isLast && result && (
        <div className="space-y-3 rounded-2xl border border-primary/20 bg-primary/5 p-5">
          <p className="font-semibold text-foreground">Bạn đã đi hết bài!</p>
          <p className="text-sm text-muted-foreground">
            Đã làm {done.length}/{sentences.length} câu, độ chính xác trung bình {percent(average)}.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={reset} className="gap-1.5">
            <RotateCcw className="h-4 w-4" />
            <span>Luyện lại từ đầu</span>
          </Button>
        </div>
      )}
    </div>
  );
}
