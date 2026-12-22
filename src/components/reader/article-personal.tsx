'use client';

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useClientSession } from '@/components/session/session-provider';
import type { ArticleStateResponse } from '@/app/api/me/article-state/route';
import { ReadingProgressBar } from '@/components/reader/reading-progress-bar';
import { ResumeReadingBanner } from '@/components/reader/resume-reading-banner';
import { FavoriteButton } from '@/components/public/favorite-button';
import { BilingualSentenceList } from '@/components/reader/bilingual-sentence-list';
import type { SentenceDTO } from '@/components/reader/bilingual-paragraph';

interface ArticlePersonalState extends ArticleStateResponse {
  /** False until we know who is reading and, if signed in, their state. */
  ready: boolean;
}

const EMPTY_IDS: string[] = [];
const INITIAL: ArticlePersonalState = {
  ready: false,
  loggedIn: false,
  savedVocabIds: EMPTY_IDS,
  progress: 0,
  favorited: false,
};

const ArticlePersonalContext = createContext<ArticlePersonalState>(INITIAL);

/**
 * Loads the reader's own state for an article (saved words, progress,
 * favorite, admin edit link) in the browser, so the article page itself stays
 * the same for every visitor and can be cached.
 */
export function ArticlePersonalProvider({
  articleId,
  children,
}: {
  articleId: string;
  children: React.ReactNode;
}) {
  const session = useClientSession();
  const [fetched, setFetched] = useState<{ articleId: string; data: ArticleStateResponse } | null>(null);
  const signedIn = session.status === 'ready' && Boolean(session.user);

  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    fetch(`/api/me/article-state?articleId=${encodeURIComponent(articleId)}`, {
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then((res) => (res.ok ? (res.json() as Promise<ArticleStateResponse>) : null))
      .catch(() => null)
      .then((data) => {
        if (active) {
          setFetched({
            articleId,
            data: data ?? { loggedIn: true, savedVocabIds: EMPTY_IDS, progress: 0, favorited: false },
          });
        }
      });
    return () => {
      active = false;
    };
  }, [articleId, signedIn]);

  const value = useMemo<ArticlePersonalState>(() => {
    if (session.status === 'loading') return INITIAL;
    if (!signedIn) return { ...INITIAL, ready: true };
    if (!fetched || fetched.articleId !== articleId) return INITIAL;
    return { ...fetched.data, ready: true };
  }, [session.status, signedIn, fetched, articleId]);

  return <ArticlePersonalContext.Provider value={value}>{children}</ArticlePersonalContext.Provider>;
}

function useArticlePersonal(): ArticlePersonalState {
  return useContext(ArticlePersonalContext);
}

/**
 * Reading progress bar. Mounted once the reader is known, so progress is never
 * saved to the guest history of someone who is in fact signed in.
 */
export function ArticleProgressBar(props: {
  articleId: string;
  slug: string;
  titleEn: string;
  titleVi: string;
}) {
  const state = useArticlePersonal();
  if (!state.ready) return null;
  return <ReadingProgressBar {...props} initialProgress={state.progress} isLoggedIn={state.loggedIn} />;
}

export function ArticleResumeBanner() {
  const state = useArticlePersonal();
  if (!state.ready || !state.loggedIn) return null;
  return <ResumeReadingBanner initialProgress={state.progress} />;
}

export function ArticleFavoriteButton({ articleId }: { articleId: string }) {
  const state = useArticlePersonal();
  if (!state.ready) return null;
  return (
    <FavoriteButton
      articleId={articleId}
      initialFavorited={state.favorited}
      isLoggedIn={state.loggedIn}
      showText={true}
    />
  );
}

/** "Sửa bài này", for admins only: the link comes from the server for ADMIN sessions. */
export function ArticleEditButton() {
  const { editHref } = useArticlePersonal();
  if (!editHref) return null;
  return (
    <Button asChild variant="outline" size="sm" className="gap-1.5">
      <Link href={editHref}>
        <Pencil className="h-3.5 w-3.5" />
        <span>Sửa bài này</span>
      </Link>
    </Button>
  );
}

/** The article text renders at once; saved-word marks appear when the state arrives. */
export function ArticleSentenceList({ sentences }: { sentences: SentenceDTO[] }) {
  const state = useArticlePersonal();
  return (
    <BilingualSentenceList
      sentences={sentences}
      initialSavedVocabIds={state.savedVocabIds}
      isAuthenticated={state.loggedIn}
    />
  );
}
