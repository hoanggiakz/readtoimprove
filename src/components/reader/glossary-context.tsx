'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { GlossaryEntries, GlossaryEntry } from '@/lib/glossary/types';

export type GlossaryStatus = 'none' | 'loading' | 'ready' | 'error';

interface GlossaryContextValue {
  status: GlossaryStatus;
  lookup: (key: string) => GlossaryEntry | undefined;
  /** Starts loading now (a word was tapped before the idle-time load). */
  load: () => void;
}

const NO_GLOSSARY: GlossaryContextValue = { status: 'none', lookup: () => undefined, load: () => {} };
const GlossaryContext = createContext<GlossaryContextValue>(NO_GLOSSARY);

/**
 * Loads the article's glossary in the background once the page is idle, so a
 * tapped word shows its meaning at once. `version` is null when the article
 * has no glossary yet.
 */
export function GlossaryProvider({
  articleId,
  version,
  children,
}: {
  articleId: string;
  version: string | null;
  children: React.ReactNode;
}) {
  const [entries, setEntries] = useState<GlossaryEntries | null>(null);
  const [status, setStatus] = useState<GlossaryStatus>(version ? 'loading' : 'none');
  const requested = useRef(false);

  const load = useCallback(() => {
    if (!version || requested.current) return;
    requested.current = true;
    fetch(`/api/articles/${encodeURIComponent(articleId)}/glossary?v=${encodeURIComponent(version)}`)
      .then((res) => (res.ok ? (res.json() as Promise<{ entries?: GlossaryEntries }>) : Promise.reject(res.status)))
      .then((data) => {
        setEntries(data.entries ?? {});
        setStatus('ready');
      })
      .catch(() => {
        // Let a later tap try again.
        requested.current = false;
        setStatus('error');
      });
  }, [articleId, version]);

  useEffect(() => {
    if (!version) return;
    const idle = window.requestIdleCallback
      ? window.requestIdleCallback(load, { timeout: 3000 })
      : window.setTimeout(load, 1500);
    return () => {
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
    };
  }, [version, load]);

  const value = useMemo<GlossaryContextValue>(
    () => ({
      status,
      lookup: (key) => (entries ? entries[key] : undefined),
      load,
    }),
    [status, entries, load]
  );

  return <GlossaryContext.Provider value={value}>{children}</GlossaryContext.Provider>;
}

export function useGlossary(): GlossaryContextValue {
  return useContext(GlossaryContext);
}
