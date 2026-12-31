'use client';

import { useEffect } from 'react';
import { useClientSession } from '@/components/session/session-provider';
import { REPORT_EVERY_MS } from '@/lib/activity/report';
import { sendActivity, setActivityReporting } from '@/lib/activity/client';

/**
 * Sends the signed-in user's reading time and learning actions to the site
 * every minute and when the page is hidden or closed (src/lib/activity).
 * For visitors who are not signed in it only drops what was gathered.
 * Renders nothing.
 */
export function ActivityReporter() {
  const { status, user } = useClientSession();
  const userId = user?.id ?? null;

  useEffect(() => {
    if (status !== 'ready') return;
    setActivityReporting(Boolean(userId));
    if (!userId) return;

    // Hidden or closing: the page may be gone before a normal request finishes, so send a beacon.
    const onLeave = () => sendActivity({ leaving: true });
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onLeave();
    };
    const timer = setInterval(() => sendActivity(), REPORT_EVERY_MS);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onLeave);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onLeave);
      // Signing out or switching accounts: what was gathered belongs to this user.
      sendActivity();
    };
  }, [status, userId]);

  return null;
}
