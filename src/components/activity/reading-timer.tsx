'use client';

import { useEffect } from 'react';
import { IDLE_AFTER_MS } from '@/lib/activity/report';
import { addReadingTime } from '@/lib/activity/client';

export const TICK_MS = 5000;
const USE_EVENTS = ['scroll', 'wheel', 'keydown', 'pointerdown', 'pointermove', 'touchstart'] as const;

/**
 * Counts the time the article is actively read: the page is visible, and it
 * was scrolled, touched or typed on in the last IDLE_AFTER_MS, or the
 * browser is reading it aloud. A tab left open in the background or a
 * screen left alone stops counting. Renders nothing.
 */
export function ReadingTimer({ articleId }: { articleId: string }) {
  useEffect(() => {
    let lastUsed = Date.now();
    let lastTick = Date.now();
    const used = () => {
      lastUsed = Date.now();
    };

    const tick = () => {
      const now = Date.now();
      // A sleeping computer or a throttled background tab must not add the time it was away.
      const elapsed = Math.min(now - lastTick, TICK_MS * 2);
      lastTick = now;
      const listening = 'speechSynthesis' in window && window.speechSynthesis.speaking;
      if (document.visibilityState === 'visible' && (now - lastUsed < IDLE_AFTER_MS || listening)) {
        addReadingTime(articleId, elapsed);
      }
    };

    const onVisibility = () => {
      // Count up to the moment the page is hidden, then start afresh when it is back.
      if (document.visibilityState === 'hidden') tick();
      else lastTick = Date.now();
    };

    USE_EVENTS.forEach((name) => window.addEventListener(name, used, { passive: true }));
    document.addEventListener('visibilitychange', onVisibility);
    const timer = setInterval(tick, TICK_MS);
    return () => {
      clearInterval(timer);
      tick();
      USE_EVENTS.forEach((name) => window.removeEventListener(name, used));
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [articleId]);

  return null;
}
