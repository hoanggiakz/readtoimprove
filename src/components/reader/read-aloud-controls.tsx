'use client';

import React from 'react';
import { Headphones, Pause, Play, SkipBack, SkipForward, Square } from 'lucide-react';
import { cn } from '@/lib/utils';
import { READ_ALOUD_RATES, type ReadAloud } from '@/components/reader/use-read-aloud';

const iconButton =
  'inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-card text-foreground/80 transition-colors hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40';

/** Listen bar of the reader toolbar. Hidden when the browser has no English voice. */
export function ReadAloudControls({ readAloud, sentenceCount }: { readAloud: ReadAloud; sentenceCount: number }) {
  if (!readAloud.supported) return null;
  const { status, index } = readAloud;

  if (status === 'idle') {
    return (
      <button
        type="button"
        onClick={() => readAloud.playFrom(0)}
        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-1 text-xs font-semibold text-primary transition-colors hover:bg-primary/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        title="Nghe giọng đọc tiếng Anh của cả bài, câu đang đọc được tô sáng"
      >
        <Headphones className="h-3.5 w-3.5" />
        <span>Nghe bài</span>
      </button>
    );
  }

  return (
    <div role="group" aria-label="Điều khiển giọng đọc" className="flex w-full flex-wrap items-center gap-2 border-t border-border/60 pt-2">
      <Headphones className="h-4 w-4 text-primary" aria-hidden="true" />
      <button type="button" className={iconButton} onClick={readAloud.previous} disabled={index <= 0} aria-label="Câu trước">
        <SkipBack className="h-3.5 w-3.5" />
      </button>
      {status === 'playing' ? (
        <button type="button" className={cn(iconButton, 'border-primary text-primary')} onClick={readAloud.pause} aria-label="Tạm dừng">
          <Pause className="h-3.5 w-3.5" />
        </button>
      ) : (
        <button type="button" className={cn(iconButton, 'border-primary text-primary')} onClick={readAloud.resume} aria-label="Đọc tiếp">
          <Play className="h-3.5 w-3.5" />
        </button>
      )}
      <button
        type="button"
        className={iconButton}
        onClick={readAloud.next}
        disabled={index >= sentenceCount - 1}
        aria-label="Câu sau"
      >
        <SkipForward className="h-3.5 w-3.5" />
      </button>
      <button type="button" className={iconButton} onClick={readAloud.stop} aria-label="Dừng đọc">
        <Square className="h-3 w-3" />
      </button>
      <span className="text-xs tabular-nums text-muted-foreground" aria-live="polite">
        Câu {index + 1}/{sentenceCount}
      </span>

      <label className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
        <span>Tốc độ</span>
        <select
          value={readAloud.rate}
          onChange={(e) => readAloud.setRate(Number(e.target.value))}
          className="rounded-md border border-border bg-card px-1.5 py-1 text-xs text-foreground"
        >
          {READ_ALOUD_RATES.map((r) => (
            <option key={r} value={r}>
              {r}×
            </option>
          ))}
        </select>
      </label>
      {readAloud.voices.length > 1 && (
        <label className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <span>Giọng</span>
          <select
            value={readAloud.voiceUri ?? ''}
            onChange={(e) => readAloud.setVoice(e.target.value)}
            className="max-w-[11rem] truncate rounded-md border border-border bg-card px-1.5 py-1 text-xs text-foreground"
          >
            {readAloud.voices.map((v) => (
              <option key={v.uri} value={v.uri}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
