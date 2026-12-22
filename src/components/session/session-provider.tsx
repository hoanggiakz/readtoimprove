'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { SessionResponse } from '@/app/api/me/session/route';

export type ClientSessionStatus = 'loading' | 'ready';

export interface ClientSession {
  status: ClientSessionStatus;
  user: SessionResponse['user'];
  adminHref?: string;
  /** Asks the server again, e.g. right after signing out. */
  refresh: () => Promise<void>;
}

const SessionContext = createContext<ClientSession | null>(null);

async function fetchSession(): Promise<SessionResponse> {
  try {
    const res = await fetch('/api/me/session', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return { user: null };
    return (await res.json()) as SessionResponse;
  } catch {
    return { user: null };
  }
}

/**
 * Loads the signed-in user once per page load. Public pages are rendered
 * without the session so the CDN can cache them; personal parts read it here.
 */
export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{ status: ClientSessionStatus; data: SessionResponse }>({
    status: 'loading',
    data: { user: null },
  });

  const refresh = useCallback(async () => {
    const data = await fetchSession();
    setState({ status: 'ready', data });
  }, []);

  useEffect(() => {
    let active = true;
    fetchSession().then((data) => {
      if (active) setState({ status: 'ready', data });
    });
    return () => {
      active = false;
    };
  }, []);

  const value = useMemo<ClientSession>(
    () => ({ status: state.status, user: state.data.user, adminHref: state.data.adminHref, refresh }),
    [state, refresh]
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

const NO_PROVIDER: ClientSession = {
  status: 'ready',
  user: null,
  refresh: async () => {},
};

/** The current visitor's session; outside a SessionProvider it reads as signed out. */
export function useClientSession(): ClientSession {
  return useContext(SessionContext) ?? NO_PROVIDER;
}
