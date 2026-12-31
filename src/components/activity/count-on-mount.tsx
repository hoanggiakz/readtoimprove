'use client';

import { useEffect } from 'react';
import type { ActivityCounter } from '@/lib/activity/report';
import { countActivity } from '@/lib/activity/client';

/** Counts one `counter` for the signed-in user when the page is shown. Renders nothing. */
export function CountOnMount({ counter }: { counter: ActivityCounter }) {
  useEffect(() => {
    countActivity(counter);
  }, [counter]);
  return null;
}
