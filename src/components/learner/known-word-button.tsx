'use client';

import React, { useEffect, useSyncExternalStore } from 'react';
import { Check, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useClientSession } from '@/components/session/session-provider';
import { refreshReadingFit } from '@/components/learner/reading-fit-store';
import type { KnownWordsResponse } from '@/app/api/me/known-words/route';

// The words the signed-in reader marked known, loaded once per page.
let owner: string | null = null;
let known: Set<string> | null = null;
const pending = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version++;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function load(userId: string) {
  if (owner === userId) return;
  owner = userId;
  known = null;
  fetch('/api/me/known-words', { cache: 'no-store', credentials: 'same-origin' })
    .then((res) => (res.ok ? (res.json() as Promise<KnownWordsResponse>) : { lemmas: [] }))
    .catch(() => ({ lemmas: [] }))
    .then((data) => {
      if (owner !== userId) return;
      known = new Set(data.lemmas);
      emit();
    });
}

async function toggle(lemma: string) {
  if (!known || pending.has(lemma)) return;
  const wasKnown = known.has(lemma);
  if (wasKnown) known.delete(lemma);
  else known.add(lemma);
  pending.add(lemma);
  emit();
  const ok = await fetch('/api/me/known-words', {
    method: wasKnown ? 'DELETE' : 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lemma }),
  })
    .then((res) => res.ok)
    .catch(() => false);
  pending.delete(lemma);
  if (!ok) {
    if (wasKnown) known?.add(lemma);
    else known?.delete(lemma);
  } else {
    refreshReadingFit();
  }
  emit();
}

/**
 * "Đã biết" toggle for one dictionary word: a known word no longer counts as
 * new in reading fit. Shown only to signed-in readers.
 */
export function KnownWordButton({ lemma, className }: { lemma: string; className?: string }) {
  const session = useClientSession();
  const userId = session.status === 'ready' ? (session.user?.id ?? null) : null;
  useSyncExternalStore(subscribe, () => version, () => 0);

  useEffect(() => {
    if (userId) load(userId);
  }, [userId]);

  if (!userId) return null;
  const key = lemma.toLowerCase();
  const isKnown = owner === userId && known?.has(key) === true;
  const ready = owner === userId && known !== null;

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        void toggle(key);
      }}
      disabled={!ready || pending.has(key)}
      aria-pressed={isKnown}
      title={isKnown ? 'Bỏ đánh dấu: tính lại là từ mới' : 'Đánh dấu đã biết: không tính là từ mới khi gợi ý bài'}
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors disabled:opacity-60',
        isKnown
          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
          : 'border-border bg-background text-muted-foreground hover:border-primary/50 hover:text-primary',
        className
      )}
    >
      {isKnown ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
      {isKnown ? 'Đã biết' : 'Đánh dấu đã biết'}
    </button>
  );
}
