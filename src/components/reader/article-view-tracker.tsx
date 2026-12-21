"use client";

import * as React from "react";

/** How long the article must have been on screen before it counts as read. */
export const READ_AFTER_MS = 5000;

/**
 * Reports one read of the article once the page has been visible for
 * READ_AFTER_MS in total, at most once per browser tab session. Renders
 * nothing. The server decides whether the read is new (src/lib/article-views.ts).
 */
export function ArticleViewTracker({ articleId }: { articleId: string }) {
  React.useEffect(() => {
    const key = `rti-viewed:${articleId}`;
    try {
      if (sessionStorage.getItem(key)) return;
    } catch {
      // Storage can be blocked; the server still drops repeats.
    }

    let visibleMs = 0;
    let since = document.visibilityState === "visible" ? Date.now() : null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const send = () => {
      try {
        sessionStorage.setItem(key, "1");
      } catch {
        // Ignore: see above.
      }
      fetch(`/api/articles/${encodeURIComponent(articleId)}/view`, { method: "POST", keepalive: true }).catch(() => {});
      document.removeEventListener("visibilitychange", onVisibility);
    };

    const schedule = () => {
      timer = setTimeout(send, Math.max(0, READ_AFTER_MS - visibleMs));
    };

    function onVisibility() {
      if (document.visibilityState === "visible") {
        since = Date.now();
        schedule();
      } else {
        if (since !== null) visibleMs += Date.now() - since;
        since = null;
        clearTimeout(timer);
      }
    }

    document.addEventListener("visibilitychange", onVisibility);
    if (since !== null) schedule();

    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [articleId]);

  return null;
}
