'use client';

import React from 'react';
import { Volume2 } from 'lucide-react';
import { pronounceWord } from '@/lib/pronounce';
import { cn } from '@/lib/utils';

interface SpeakWordButtonProps {
  text: string;
  label?: string;
  className?: string;
}

/** Reads `text` aloud with the browser's English voice. */
export function SpeakWordButton({ text, label, className }: SpeakWordButtonProps) {
  return (
    <button
      type="button"
      onClick={() => pronounceWord(text)}
      aria-label={label ?? `Nghe phát âm “${text}”`}
      title={label ?? 'Nghe phát âm'}
      className={cn(
        'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary',
        className,
      )}
    >
      <Volume2 className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}
