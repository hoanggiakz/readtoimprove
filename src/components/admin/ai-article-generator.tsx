"use client";

import * as React from "react";
import Link from "next/link";
import { AlertCircle, ArrowLeft, Bot, CheckCircle2, FileText, Loader2, Sparkles } from "lucide-react";
import {
  fetchSourceArticleAction,
  generateAiArticleAction,
  queueAiArticleAction,
  type AiArticleResult,
} from "@/lib/actions/ai-article";
import { AiArticlePreview } from "@/components/admin/ai-article-preview";
import { QueuedArticles } from "@/components/admin/queued-articles";
import { VideoUrlHint } from "@/components/admin/video-url-hint";
import { Button } from "@/components/ui/button";

const LEVELS = [
  { value: "B1", label: "B1", hint: "Câu ngắn, từ vựng thông dụng" },
  { value: "B2", label: "B2", hint: "Văn phong báo chí chuẩn" },
  { value: "C1", label: "C1", hint: "Ngôn ngữ phong phú, tự nhiên" },
] as const;

const MIN_SOURCE = 300;
const MAX_SOURCE = 40000;

const inputClass =
  "w-full rounded-lg border border-slate-800 bg-slate-950 px-3.5 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none";

type Generated = NonNullable<AiArticleResult["data"]>;
type Duplicate = NonNullable<AiArticleResult["duplicateOf"]>;
type Phase = "idle" | "reading" | "writing" | "queueing";
/** Who writes the article: Gemini, called now, or Muse, through the job queue. */
type Writer = "gemini" | "muse";

const CONNECTION_ERROR =
  "Mất kết nối với máy chủ hoặc quá thời gian chờ (tối đa 5 phút). Bài có thể vẫn đã được lưu: hãy kiểm tra danh sách bài viết trước khi thử lại.";

/** yyyy-mm-dd of an ISO time in Vietnam, for the date input. */
function vietnamDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function AiArticleGenerator({
  aiConfigured,
  queueEnabled = false,
}: {
  aiConfigured: boolean;
  /** The Muse job queue is on (STUDY_DATA_AI=queue and AI_WORKER_TOKEN). */
  queueEnabled?: boolean;
}) {
  const [sourceUrl, setSourceUrl] = React.useState("");
  const [targetLevel, setTargetLevel] = React.useState<(typeof LEVELS)[number]["value"]>("B2");

  // Filled in from the link; the admin may still change any of them.
  const [sourceName, setSourceName] = React.useState("");
  const [publishedDate, setPublishedDate] = React.useState("");
  const [thumbnailUrl, setThumbnailUrl] = React.useState("");
  const [sourceText, setSourceText] = React.useState("");
  const [videoUrl, setVideoUrl] = React.useState("");
  const [editorNotes, setEditorNotes] = React.useState("");
  /** Fields the admin typed into, which a fetched article must not overwrite. */
  const [touched, setTouched] = React.useState<Set<string>>(() => new Set());
  /** The link sourceText was read from, or null when it was pasted by hand. */
  const [fetchedUrl, setFetchedUrl] = React.useState<string | null>(null);
  const [fetchedTitle, setFetchedTitle] = React.useState<string | null>(null);
  const [showMore, setShowMore] = React.useState(false);

  const [phase, setPhase] = React.useState<Phase>("idle");
  const [isPending, startTransition] = React.useTransition();
  const [elapsed, setElapsed] = React.useState(0);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [generated, setGenerated] = React.useState<Generated | null>(null);
  const [duplicateOf, setDuplicateOf] = React.useState<Duplicate | null>(null);
  const [writer, setWriter] = React.useState<Writer>("gemini");
  const [queuedNotice, setQueuedNotice] = React.useState<string | null>(null);
  const [queueRefresh, setQueueRefresh] = React.useState(0);

  React.useEffect(() => {
    if (phase !== "writing") return;
    setElapsed(0);
    const timer = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [phase]);

  const touch = (field: string) => setTouched((prev) => (prev.has(field) ? prev : new Set(prev).add(field)));
  const sourceLength = sourceText.trim().length;
  const pastedByHand = sourceLength > 0 && fetchedUrl === null;

  const changeUrl = (value: string) => {
    setSourceUrl(value);
    setDuplicateOf(null);
    // Text read from the old link no longer belongs to this one.
    if (fetchedUrl !== null && value.trim() !== fetchedUrl) {
      setFetchedUrl(null);
      setFetchedTitle(null);
      setSourceText("");
      if (!touched.has("thumbnailUrl")) setThumbnailUrl("");
      if (!touched.has("publishedDate")) setPublishedDate("");
      if (!touched.has("sourceName")) setSourceName("");
    }
  };

  const reset = () => {
    setSourceUrl("");
    setSourceName("");
    setPublishedDate("");
    setThumbnailUrl("");
    setSourceText("");
    setVideoUrl("");
    setEditorNotes("");
    setTouched(new Set());
    setFetchedUrl(null);
    setFetchedTitle(null);
    setShowMore(false);
    setErrorMessage(null);
    setFieldErrors({});
    setGenerated(null);
    setDuplicateOf(null);
    setQueuedNotice(null);
  };

  const submit = (allowDuplicate: boolean, by: Writer = writer) => {
    setWriter(by);
    setErrorMessage(null);
    setFieldErrors({});
    setGenerated(null);
    setDuplicateOf(null);
    setQueuedNotice(null);

    startTransition(async () => {
      let url = sourceUrl.trim();
      let text = sourceText;
      let name = sourceName.trim();
      let date = publishedDate;
      let thumbnail = thumbnailUrl;

      try {
        // Read the link unless its text is already here or was pasted by hand.
        if (!pastedByHand && fetchedUrl !== url) {
          setPhase("reading");
          let read;
          try {
            read = await fetchSourceArticleAction(url);
          } catch {
            setErrorMessage("Mất kết nối với máy chủ khi đọc bài gốc. Vui lòng thử lại.");
            return;
          }
          if (!read.success || !read.data) {
            setErrorMessage(read.error || "Không đọc được bài từ link này.");
            setShowMore(true);
            return;
          }
          const article = read.data;
          url = article.url;
          text = article.text;
          setSourceUrl(url);
          setSourceText(text);
          setFetchedUrl(url);
          setFetchedTitle(article.title);
          if (!touched.has("sourceName")) setSourceName((name = article.sourceName));
          if (!touched.has("thumbnailUrl")) setThumbnailUrl((thumbnail = article.imageUrl ?? ""));
          if (!touched.has("publishedDate")) {
            setPublishedDate((date = article.publishedAt ? vietnamDate(article.publishedAt) : ""));
          }
        }

        const request = {
          sourceName: name || hostOf(url) || "Nguồn khác",
          sourceUrl: url,
          sourceText: text,
          targetLevel,
          editorNotes: editorNotes || null,
          originalPublishedAt: date ? new Date(`${date}T00:00:00+07:00`).toISOString() : null,
          thumbnailUrl: thumbnail,
          videoUrl,
          allowDuplicate,
        };

        if (by === "muse") {
          setPhase("queueing");
          let queued;
          try {
            queued = await queueAiArticleAction(request);
          } catch {
            setErrorMessage("Mất kết nối với máy chủ khi gửi bài cho Muse. Vui lòng thử lại.");
            return;
          }
          if (queued.success) {
            reset();
            setQueuedNotice(
              "Đã gửi bài cho Muse. Bài nháp sẽ hiện ở danh sách bên dưới khi Muse viết xong, thường trong lượt chạy kế tiếp của Muse."
            );
            setQueueRefresh((n) => n + 1);
          } else if (queued.duplicateOf) {
            setDuplicateOf(queued.duplicateOf);
          } else {
            setErrorMessage(queued.error || "Không gửi được bài cho Muse.");
            setFieldErrors(queued.errors || {});
          }
          return;
        }

        setPhase("writing");
        let result: AiArticleResult;
        try {
          result = await generateAiArticleAction(request);
        } catch {
          // The request itself failed: network loss or the 5-minute function limit.
          setErrorMessage(CONNECTION_ERROR);
          return;
        }

        if (result.success && result.data) {
          setGenerated(result.data);
        } else if (result.duplicateOf) {
          setDuplicateOf(result.duplicateOf);
        } else {
          setErrorMessage(result.error || "Không tạo được bài viết.");
          setFieldErrors(result.errors || {});
          if (result.errors && Object.keys(result.errors).some((k) => k !== "sourceUrl")) setShowMore(true);
        }
      } finally {
        setPhase("idle");
      }
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submit(false, "gemini");
  };

  const fieldError = (name: string) =>
    fieldErrors[name] ? <p className="mt-1 text-[11px] text-rose-400">{fieldErrors[name][0]}</p> : null;

  if (generated) {
    return (
      <div className="mx-auto max-w-4xl pb-12">
        <AiArticlePreview article={generated} onReset={reset} />
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="mx-auto max-w-4xl space-y-6 pb-12">
      <Link
        href="/secure-console-x7/articles"
        className="flex items-center gap-2 text-xs text-slate-400 transition-colors hover:text-slate-200"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>Quay lại danh sách bài viết</span>
      </Link>

      {!aiConfigured && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <span>
            Máy chủ chưa có biến môi trường <code className="font-mono">GEMINI_API_KEY</code>. Thêm khóa API trong
            Vercel (hoặc <code className="font-mono">.env.local</code> khi chạy cục bộ) rồi tải lại trang.
          </span>
        </div>
      )}

      {queuedNotice && (
        <div role="status" className="flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{queuedNotice}</span>
        </div>
      )}

      {errorMessage && (
        <div role="alert" className="flex items-center gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMessage}</span>
        </div>
      )}

      {duplicateOf && (
        <div role="alert" className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              Đã có bài viết từ URL nguồn này: <strong className="font-semibold">{duplicateOf.titleEn}</strong>. Chưa gọi
              AI và chưa tính lượt.
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline" className="border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800 hover:text-slate-100">
              <Link href={`/secure-console-x7/articles/${duplicateOf.id}/edit`}>Mở bài hiện có</Link>
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => submit(true)}
              disabled={isPending}
              className="bg-amber-600 text-white hover:bg-amber-500"
            >
              Vẫn tạo bài mới
            </Button>
          </div>
        </div>
      )}

      <section className="space-y-5 rounded-xl border border-slate-800 bg-slate-900/50 p-6">
        <div>
          <label htmlFor="ai-source-url" className="mb-1 block text-xs font-medium text-slate-300">
            Link bài báo gốc *
          </label>
          <input
            id="ai-source-url"
            type="url"
            value={sourceUrl}
            onChange={(e) => changeUrl(e.target.value)}
            required
            placeholder="https://e.vnexpress.net/news/..."
            className={inputClass}
          />
          {fieldError("sourceUrl")}
          {fetchedUrl && fetchedUrl === sourceUrl.trim() ? (
            <p className="mt-1 flex items-center gap-1.5 text-[11px] text-emerald-300/90">
              <FileText className="h-3.5 w-3.5 shrink-0" />
              Đã đọc bài gốc{fetchedTitle ? `: ${fetchedTitle}` : ""} ({sourceLength.toLocaleString("vi-VN")} ký tự
              {thumbnailUrl ? ", có ảnh" : ", không có ảnh"}).
            </p>
          ) : (
            <p className="mt-1 text-[11px] text-slate-500">
              Máy chủ tự đọc bài, lấy ảnh, tên nguồn và ngày đăng. Trang cần đăng nhập thì dán nội dung trong “Tuỳ chọn thêm”.
            </p>
          )}
        </div>

        <fieldset>
          <legend className="mb-2 block text-xs font-medium text-slate-300">Trình độ (CEFR) *</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {LEVELS.map((level) => (
              <label
                key={level.value}
                className={`flex cursor-pointer flex-col rounded-lg border px-3 py-2 text-xs transition-colors ${
                  targetLevel === level.value
                    ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                    : "border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700"
                }`}
              >
                <input
                  type="radio"
                  name="targetLevel"
                  value={level.value}
                  checked={targetLevel === level.value}
                  onChange={() => setTargetLevel(level.value)}
                  className="sr-only"
                />
                <span className="font-semibold">{level.label}</span>
                <span className="text-[11px] opacity-80">{level.hint}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-col items-end gap-2">
          <div className="flex flex-wrap justify-end gap-2">
            {queueEnabled && (
              <Button
                type="button"
                onClick={() => submit(false, "muse")}
                disabled={isPending}
                variant="outline"
                className="gap-2 border-sky-500/40 bg-transparent font-medium text-sky-200 hover:bg-sky-500/10 hover:text-sky-100"
              >
                {isPending && writer === "muse" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />}
                <span>
                  {isPending && writer === "muse"
                    ? phase === "reading"
                      ? "Đang đọc bài gốc…"
                      : "Đang gửi cho Muse…"
                    : "Gửi cho Muse"}
                </span>
              </Button>
            )}
            <Button
              type="submit"
              onClick={() => setWriter("gemini")}
              disabled={isPending || !aiConfigured}
              className="gap-2 bg-emerald-600 font-medium text-white hover:bg-emerald-500"
            >
              {isPending && writer === "gemini" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              <span>
                {isPending && writer === "gemini"
                  ? phase === "reading"
                    ? "Đang đọc bài gốc…"
                    : `AI đang soạn bài… ${elapsed}s`
                  : "Tạo bài bằng AI"}
              </span>
            </Button>
          </div>
          <p className="text-[11px] text-slate-500">
            Tạo bằng AI (Gemini) mất 1–3 phút và chờ tại trang này.
            {queueEnabled ? " Gửi cho Muse thì Muse viết ở lượt chạy kế tiếp; bạn không cần chờ." : ""} Bài luôn được lưu
            nháp để bạn xem rồi quyết định xuất bản.
          </p>
        </div>
      </section>

      <details
        open={showMore}
        onToggle={(e) => setShowMore(e.currentTarget.open)}
        className="group rounded-xl border border-slate-800 bg-slate-900/50"
      >
        <summary className="cursor-pointer select-none px-6 py-4 text-sm font-semibold text-slate-200">
          Tuỳ chọn thêm (không bắt buộc)
        </summary>
        <div className="space-y-4 border-t border-slate-800 p-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="ai-source-name" className="mb-1 block text-xs font-medium text-slate-300">
                Tên nguồn
              </label>
              <input
                id="ai-source-name"
                value={sourceName}
                onChange={(e) => {
                  setSourceName(e.target.value);
                  touch("sourceName");
                }}
                placeholder="Tự lấy từ bài gốc"
                className={inputClass}
              />
              {fieldError("sourceName")}
            </div>
            <div>
              <label htmlFor="ai-published" className="mb-1 block text-xs font-medium text-slate-300">
                Ngày đăng gốc
              </label>
              <input
                id="ai-published"
                type="date"
                value={publishedDate}
                onChange={(e) => {
                  setPublishedDate(e.target.value);
                  touch("publishedDate");
                }}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="ai-thumbnail" className="mb-1 block text-xs font-medium text-slate-300">
                URL ảnh đại diện
              </label>
              <input
                id="ai-thumbnail"
                type="url"
                value={thumbnailUrl}
                onChange={(e) => {
                  setThumbnailUrl(e.target.value);
                  touch("thumbnailUrl");
                }}
                placeholder="Tự lấy ảnh của bài gốc"
                className={inputClass}
              />
              {fieldError("thumbnailUrl")}
            </div>
            <div>
              <label htmlFor="ai-video" className="mb-1 block text-xs font-medium text-slate-300">
                URL video (YouTube)
              </label>
              <input
                id="ai-video"
                type="url"
                aria-describedby="ai-video-hint"
                value={videoUrl}
                onChange={(e) => setVideoUrl(e.target.value)}
                className={inputClass}
              />
              <VideoUrlHint id="ai-video-hint" videoUrl={videoUrl} />
              {fieldError("videoUrl")}
            </div>
          </div>
          <div>
            <label htmlFor="ai-notes" className="mb-1 block text-xs font-medium text-slate-300">
              Ghi chú cho AI
            </label>
            <textarea
              id="ai-notes"
              value={editorNotes}
              onChange={(e) => setEditorNotes(e.target.value)}
              rows={2}
              maxLength={1000}
              placeholder="Ví dụ: nhấn mạnh góc nhìn tài chính cá nhân cho người trẻ Việt Nam."
              className={`${inputClass} text-xs`}
            />
          </div>
          <div>
            <label htmlFor="ai-source-text" className="mb-1 block text-xs font-medium text-slate-300">
              Nội dung bài gốc
            </label>
            <textarea
              id="ai-source-text"
              value={sourceText}
              onChange={(e) => {
                setSourceText(e.target.value);
                setFetchedUrl(null);
                setFetchedTitle(null);
              }}
              rows={12}
              maxLength={MAX_SOURCE}
              placeholder="Để trống thì máy chủ tự đọc từ link. Chỉ dán khi trang gốc không cho đọc tự động."
              className={`${inputClass} text-xs leading-relaxed`}
            />
            <p
              className={`mt-1 text-[11px] ${sourceLength > 0 && sourceLength < MIN_SOURCE ? "text-amber-400" : "text-slate-500"}`}
            >
              {sourceLength.toLocaleString("vi-VN")} / {MAX_SOURCE.toLocaleString("vi-VN")} ký tự
              {pastedByHand ? " · dán thủ công, sẽ không đọc lại từ link" : ""}
            </p>
            {fieldError("sourceText")}
          </div>
        </div>
      </details>

      {queueEnabled && <QueuedArticles refreshKey={queueRefresh} />}
    </form>
  );
}
