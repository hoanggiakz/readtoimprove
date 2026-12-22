"use client";

import React from "react";
import { BookA, Loader2, RefreshCw, Sparkles } from "lucide-react";
import {
  generateGlossaryAction,
  generateLexemesAction,
  getStudyDataStatusAction,
} from "@/lib/actions/study-data";
import type { StudyDataStatus } from "@/lib/glossary/service";

interface StudyDataPanelProps {
  articleId: string;
  /** Start making the glossary and dictionary as soon as the panel shows (after AI generation). */
  autoStart?: boolean;
}

type Job = null | "glossary" | "lexemes";

export function StudyDataPanel({ articleId, autoStart = false }: StudyDataPanelProps) {
  const [status, setStatus] = React.useState<StudyDataStatus | null>(null);
  const [job, setJob] = React.useState<Job>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const started = React.useRef(false);
  const cancelled = React.useRef(false);

  const refresh = React.useCallback(async () => {
    const result = await getStudyDataStatusAction(articleId);
    if (result.success && result.data) setStatus(result.data);
    else setError(result.error ?? "Không đọc được trạng thái bảng tra.");
    return result.data ?? null;
  }, [articleId]);

  const fillDictionary = React.useCallback(async () => {
    setJob("lexemes");
    setError(null);
    let total = 0;
    try {
      // One batch per call keeps each request short; stop when a batch adds nothing.
      for (;;) {
        if (cancelled.current) break;
        const result = await generateLexemesAction(articleId);
        if (!result.success || !result.data) {
          setError(result.error ?? "Không soạn được mục từ điển.");
          break;
        }
        total += result.data.created;
        setMessage(`Đã soạn ${total} mục từ điển, còn ${result.data.remaining} từ.`);
        if (result.data.partialError) setError(result.data.partialError);
        if (result.data.remaining === 0 || result.data.created === 0) break;
      }
    } finally {
      setJob(null);
      await refresh();
    }
  }, [articleId, refresh]);

  const makeGlossary = React.useCallback(
    async (force: boolean) => {
      setJob("glossary");
      setError(null);
      setMessage("Gemini đang soạn nghĩa cho từng từ trong bài…");
      const result = await generateGlossaryAction(articleId, { force });
      setJob(null);
      if (!result.success || !result.data) {
        setError(result.error ?? "Không tạo được bảng tra từ.");
        setMessage(null);
        await refresh();
        return false;
      }
      const d = result.data;
      setMessage(
        `Bảng tra có ${d.words - d.missing}/${d.words} từ (soạn mới ${d.generated}, giữ lại ${d.reused}).` +
          (d.missing > 0 ? ` Còn ${d.missing} từ chưa có nghĩa, bấm cập nhật để soạn tiếp.` : "")
      );
      if (d.partialError) setError(d.partialError);
      await refresh();
      return true;
    },
    [articleId, refresh]
  );

  React.useEffect(() => {
    cancelled.current = false;
    return () => {
      cancelled.current = true;
    };
  }, []);

  React.useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      const current = await refresh();
      if (!autoStart || !current) return;
      const ok = current.hasGlossary && !current.stale ? true : await makeGlossary(false);
      if (ok) await fillDictionary();
    })();
  }, [autoStart, refresh, makeGlossary, fillDictionary]);

  const busy = job !== null;
  const buttonClass =
    "inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <section aria-label="Bảng tra từ và từ điển" className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <BookA className="h-4 w-4 text-sky-400" />
          Bảng tra từ & từ điển
        </h2>
        {busy && (
          <span className="inline-flex items-center gap-1.5 text-xs text-sky-300">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {job === "glossary" ? "Đang tạo bảng tra…" : "Đang soạn từ điển…"}
          </span>
        )}
      </div>

      {status ? (
        <ul className="grid gap-1 text-xs text-slate-400 sm:grid-cols-2">
          <li>
            Bảng tra:{" "}
            <span className={status.hasGlossary && !status.stale ? "text-emerald-400" : "text-amber-400"}>
              {!status.hasGlossary ? "chưa có" : status.stale ? "đã cũ (câu đã được sửa)" : "đã có"}
            </span>
          </li>
          <li>
            Từ có nghĩa: {status.covered}/{status.words}
          </li>
          <li>Từ có trang chi tiết: {status.lemmas}</li>
          <li>
            Còn thiếu mục từ điển:{" "}
            <span className={status.missingLexemes > 0 ? "text-amber-400" : "text-emerald-400"}>{status.missingLexemes}</span>
          </li>
        </ul>
      ) : (
        <p className="text-xs text-slate-500">Đang đọc trạng thái…</p>
      )}

      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonClass} disabled={busy || !status} onClick={() => void makeGlossary(false)}>
          <Sparkles className="h-3.5 w-3.5" />
          {status?.hasGlossary ? "Cập nhật bảng tra" : "Tạo bảng tra từ"}
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={busy || !status?.missingLexemes}
          onClick={() => void fillDictionary()}
        >
          <BookA className="h-3.5 w-3.5" />
          Soạn từ điển cho {status?.missingLexemes ?? 0} từ
        </button>
        {status?.hasGlossary && (
          <button
            type="button"
            className={buttonClass}
            disabled={busy}
            onClick={() => {
              if (window.confirm("Soạn lại nghĩa cho mọi từ trong bài? Việc này dùng thêm quota Gemini.")) void makeGlossary(true);
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Soạn lại toàn bộ
          </button>
        )}
      </div>

      {message && <p className="text-xs text-slate-300">{message}</p>}
      {error && (
        <p role="alert" className="text-xs text-rose-400">
          {error}
        </p>
      )}
      <p className="text-[11px] leading-relaxed text-slate-500">
        Bảng tra giúp người đọc chạm vào bất kỳ từ nào để xem nghĩa. Từ điển là nội dung của trang chi tiết từng từ. Cả
        hai do Gemini soạn; sửa câu xong hãy bấm cập nhật để chỉ soạn thêm các từ mới.
      </p>
    </section>
  );
}
