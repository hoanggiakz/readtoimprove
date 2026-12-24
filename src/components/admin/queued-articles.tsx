"use client";

import * as React from "react";
import Link from "next/link";
import { Bot, ExternalLink, RefreshCw } from "lucide-react";
import { listQueuedArticlesAction, type QueuedArticle } from "@/lib/actions/ai-article";

/** How often the list is read again while Muse still has work. */
const POLL_MS = 20_000;

const STATUS: Record<QueuedArticle["status"], { label: string; className: string }> = {
  pending: { label: "Đang chờ Muse", className: "border-slate-600 bg-slate-800 text-slate-300" },
  claimed: { label: "Muse đang viết", className: "border-sky-500/40 bg-sky-500/15 text-sky-200" },
  done: { label: "Đã xong", className: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200" },
  failed: { label: "Không viết được", className: "border-rose-500/40 bg-rose-500/15 text-rose-200" },
};

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

const timeFormat = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  hour: "2-digit",
  minute: "2-digit",
  day: "2-digit",
  month: "2-digit",
});

/** Articles handed to Muse through the job queue, newest first; refreshed while any is unfinished. */
export function QueuedArticles({ refreshKey }: { refreshKey: number }) {
  const [items, setItems] = React.useState<QueuedArticle[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  /** Reads the list; state changes only once the answer is in. */
  const fetchList = React.useCallback(async () => {
    try {
      const result = await listQueuedArticlesAction();
      if (result.success && result.data) {
        setItems(result.data);
        setError(null);
      } else {
        setError(result.error || "Không đọc được danh sách.");
      }
    } catch {
      setError("Mất kết nối với máy chủ.");
    }
  }, []);

  const reload = async () => {
    setLoading(true);
    await fetchList();
    setLoading(false);
  };

  React.useEffect(() => {
    void fetchList();
  }, [fetchList, refreshKey]);

  const unfinished = items?.some((i) => i.status === "pending" || i.status === "claimed") ?? false;
  React.useEffect(() => {
    if (!unfinished) return;
    const timer = setInterval(() => void fetchList(), POLL_MS);
    return () => clearInterval(timer);
  }, [unfinished, fetchList]);

  if (items !== null && items.length === 0 && !error) return null;

  return (
    <section aria-labelledby="queued-articles-title" className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 id="queued-articles-title" className="flex items-center gap-2 text-sm font-semibold text-slate-200">
          <Bot className="h-4 w-4 text-sky-300" />
          Bài gửi cho Muse
        </h2>
        <button
          type="button"
          onClick={() => void reload()}
          disabled={loading}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-700 px-3 text-xs text-slate-300 transition-colors hover:bg-slate-800 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Tải lại
        </button>
      </div>

      {error && <p className="text-xs text-rose-300">{error}</p>}
      {items === null && !error && <p className="text-xs text-slate-500">Đang tải…</p>}

      {items && items.length > 0 && (
        <ul className="divide-y divide-slate-800">
          {items.map((item) => {
            const status = STATUS[item.status];
            return (
              <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 text-xs">
                <span className={`rounded-md border px-2 py-0.5 font-medium ${status.className}`}>{status.label}</span>
                <a
                  href={item.sourceUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex min-w-0 items-center gap-1 text-slate-300 hover:text-slate-100"
                >
                  <span className="truncate">{item.sourceName || hostOf(item.sourceUrl)}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
                <span className="text-slate-500">{item.targetLevel}</span>
                <span className="text-slate-500">{timeFormat.format(new Date(item.createdAt))}</span>
                {item.article && (
                  <Link
                    href={`/secure-console-x7/articles/${item.article.id}/edit`}
                    className="ml-auto font-medium text-emerald-300 hover:text-emerald-200"
                  >
                    Mở bản nháp
                  </Link>
                )}
                {item.status === "failed" && item.error && (
                  <p className="basis-full text-rose-300/90">Lý do: {item.error}</p>
                )}
                {item.status === "pending" && item.attempts > 0 && item.error && (
                  <p className="basis-full text-amber-300/90">
                    Lần {item.attempts} chưa xong ({item.error}); Muse sẽ thử lại.
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
