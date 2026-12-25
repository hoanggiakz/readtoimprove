'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { useClientSession } from '@/components/session/session-provider';
import type { ReadingFitResponse } from '@/app/api/reading-fit/route';
import { FIT_LEVEL_STORAGE_KEY, isFitLevel, type ArticleFit, type FitLevel } from '@/lib/reading-fit';

export type FitStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface FitState {
  status: FitStatus;
  /** Who the data is for: a user id, or 'guest'. */
  owner: string | null;
  level: FitLevel | null;
  loggedIn: boolean;
  fits: ArticleFit[];
  byId: Map<string, ArticleFit>;
}

const INITIAL: FitState = {
  status: 'idle',
  owner: null,
  level: null,
  loggedIn: false,
  fits: [],
  byId: new Map(),
};

// One store for the page: the recommendations panel and every article card's
// badge read the same answer, fetched once.
let state: FitState = INITIAL;
let request = 0;
const listeners = new Set<() => void>();

function emit(next: FitState) {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readStoredLevel(): FitLevel | null {
  try {
    const value = window.localStorage.getItem(FIT_LEVEL_STORAGE_KEY);
    return isFitLevel(value) ? value : null;
  } catch {
    return null;
  }
}

function storeLevel(level: FitLevel) {
  try {
    window.localStorage.setItem(FIT_LEVEL_STORAGE_KEY, level);
  } catch {
    // Private mode: the level lasts for this page only.
  }
}

async function saveLevel(level: FitLevel) {
  await fetch('/api/me/vocab-level', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ level }),
  }).catch(() => null);
}

/**
 * Asks the server. A signed-in reader's saved level wins over the browser's;
 * `level` set means the reader just picked it.
 */
async function load(owner: string, signedIn: boolean, level: FitLevel | null) {
  const id = ++request;
  const stored = readStoredLevel();
  const params = new URLSearchParams();
  if (level) params.set('level', level);
  else if (!signedIn && stored) params.set('level', stored);
  else if (stored) params.set('fallback', stored);

  if (!signedIn && !params.has('level')) {
    // Nothing to work it out from yet: wait for the reader to pick a level.
    emit({ ...INITIAL, status: 'ready', owner });
    return;
  }

  emit({ ...state, status: 'loading', owner });
  try {
    const res = await fetch(`/api/reading-fit?${params}`, { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) throw new Error(String(res.status));
    const data = (await res.json()) as ReadingFitResponse;
    if (id !== request) return;
    // A level picked before signing in, now kept on the account.
    if (data.loggedIn && data.level && data.savedLevel !== data.level) void saveLevel(data.level);
    if (data.level) storeLevel(data.level);
    emit({
      status: 'ready',
      owner,
      level: data.level,
      loggedIn: data.loggedIn,
      fits: data.fits,
      byId: new Map(data.fits.map((f) => [f.articleId, f])),
    });
  } catch {
    if (id === request) emit({ ...state, status: 'error', owner });
  }
}

/** Works the fits out again, e.g. after a word was marked known. */
export function refreshReadingFit() {
  if (state.owner === null) return;
  void load(state.owner, state.loggedIn, state.level);
}

export interface ReadingFit extends FitState {
  /** False until the session is known. */
  sessionReady: boolean;
  setLevel: (level: FitLevel) => void;
}

export function useReadingFit(): ReadingFit {
  const session = useClientSession();
  const snapshot = useSyncExternalStore(subscribe, () => state, () => INITIAL);
  const sessionReady = session.status === 'ready';
  const owner = sessionReady ? (session.user?.id ?? 'guest') : null;

  useEffect(() => {
    if (owner === null || state.owner === owner) return;
    void load(owner, owner !== 'guest', null);
  }, [owner]);

  return {
    ...snapshot,
    sessionReady,
    setLevel: (level) => {
      if (owner === null) return;
      storeLevel(level);
      void load(owner, owner !== 'guest', level);
    },
  };
}
