"use client";

import * as React from "react";
import Link from "next/link";
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2, Sparkles } from "lucide-react";
import { generateAiArticleAction, type AiArticleResult } from "@/lib/actions/ai-article";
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

const CONNECTION_ERROR =
  "Mất kết nối với máy chủ hoặc quá thời gian chờ (tối đa 5 phút). Bài có thể vẫn đã được lưu: hãy kiểm tra danh sách bài viết trước khi thử lại.";

export function AiArticleGenerator({ aiConfigured }: { aiConfigured: boolean }) {
  const [sourceName, setSourceName] = React.useState("VnExpress International");
  const [sourceUrl, setSourceUrl] = React.useState("");
  const [publishedDate, setPublishedDate] = React.useState("");
  const [targetLevel, setTargetLevel] = React.useState<(typeof LEVELS)[number]["value"]>("B2");
  const [sourceText, setSourceText] = React.useState("");
  const [editorNotes, setEditorNotes] = React.useState("");
  const [thumbnailUrl, setThumbnailUrl] = React.useState("");
  const [videoUrl, setVideoUrl] = React.useState("");

  const [isPending, startTransition] = React.useTransition();
  const [elapsed, setElapsed] = React.useState(0);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [generated, setGenerated] = React.useState<Generated | null>(null);
  const [duplicateOf, setDuplicateOf] = React.useState<Duplicate | null>(null);

  React.useEffect(() => {
    if (!isPending) return;
    setElapsed(0);
    const timer = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [isPending]);

  const sourceLength = sourceText.trim().length;

  const submit = (allowDuplicate: boolean) => {
    setErrorMessage(null);
    setFieldErrors({});
    setGenerated(null);
    setDuplicateOf(null);

    startTransition(async () => {
      let result: AiArticleResult;
      try {
        result = await generateAiArticleAction({
          sourceName,
          sourceUrl,
          sourceText,
          targetLevel,
          editorNotes: editorNotes || null,
          originalPublishedAt: publishedDate ? new Date(`${publishedDate}T00:00:00+07:00`).toISOString() : null,
          thumbnailUrl,
          videoUrl,
          allowDuplicate,
        });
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
      }
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submit(false);
  };

  const fieldError = (name: string) =>
    fieldErrors[name] ? <p className="mt-1 text-[11px] text-rose-400">{fieldErrors[name][0]}</p> : null;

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
            <Button asChild size="sm" variant="outline" className="border-slate-700 text-slate-300">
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

      {generated && (
        <div role="status" className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-200">
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            <span>
              Đã tạo bản nháp <span className="font-mono">{generated.slug}</span> với {generated.vocabularyCount} từ trong
              Word Bank.
            </span>
          </div>
          {generated.droppedVocabulary.length > 0 && (
            <p className="text-emerald-200/80">
              Bỏ qua vì không tìm thấy trong bài: {generated.droppedVocabulary.join(", ")}.
            </p>
          )}
          <p className="text-emerald-200/80">
            Bài đang ở trạng thái DRAFT. Hãy đọc lại từng câu, bản dịch và nguồn trước khi xuất bản.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" className="bg-emerald-600 text-white hover:bg-emerald-500">
              <Link href={`/secure-console-x7/articles/${generated.id}/sentences`}>Duyệt câu & từ vựng</Link>
            </Button>
            <Button asChild size="sm" variant="outline" className="border-slate-700 text-slate-300">
              <Link href={`/secure-console-x7/articles/${generated.id}/edit`}>Sửa thông tin bài</Link>
            </Button>
          </div>
        </div>
      )}

      <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/50 p-6">
        <h2 className="border-b border-slate-800 pb-2 text-sm font-semibold text-slate-200">1. Nguồn tin</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="ai-source-name" className="mb-1 block text-xs font-medium text-slate-300">
              Tên nguồn *
            </label>
            <input id="ai-source-name" value={sourceName} onChange={(e) => setSourceName(e.target.value)} required className={inputClass} />
            {fieldError("sourceName")}
          </div>
          <div>
            <label htmlFor="ai-source-url" className="mb-1 block text-xs font-medium text-slate-300">
              URL bài gốc *
            </label>
            <input
              id="ai-source-url"
              type="url"
              value={sourceUrl}
              onChange={(e) => {
                setSourceUrl(e.target.value);
                setDuplicateOf(null);
              }}
              required
              placeholder="https://e.vnexpress.net/news/..."
              className={inputClass}
            />
            {fieldError("sourceUrl")}
          </div>
          <div>
            <label htmlFor="ai-published" className="mb-1 block text-xs font-medium text-slate-300">
              Ngày đăng gốc
            </label>
            <input id="ai-published" type="date" value={publishedDate} onChange={(e) => setPublishedDate(e.target.value)} className={inputClass} />
          </div>
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/50 p-6">
        <h2 className="border-b border-slate-800 pb-2 text-sm font-semibold text-slate-200">2. Nội dung bài nguồn</h2>
        <div>
          <label htmlFor="ai-source-text" className="mb-1 block text-xs font-medium text-slate-300">
            Dán toàn văn bài gốc (tiếng Anh hoặc tiếng Việt) *
          </label>
          <textarea
            id="ai-source-text"
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
            required
            rows={14}
            maxLength={MAX_SOURCE}
            placeholder="Dán nội dung bài báo vào đây. AI chỉ dùng thông tin có trong bài này."
            className={`${inputClass} text-xs leading-relaxed`}
          />
          <p className={`mt-1 text-[11px] ${sourceLength > 0 && sourceLength < MIN_SOURCE ? "text-amber-400" : "text-slate-500"}`}>
            {sourceLength.toLocaleString("vi-VN")} / {MAX_SOURCE.toLocaleString("vi-VN")} ký tự (tối thiểu {MIN_SOURCE})
          </p>
          {fieldError("sourceText")}
        </div>
        <div>
          <label htmlFor="ai-notes" className="mb-1 block text-xs font-medium text-slate-300">
            Ghi chú cho AI (không bắt buộc)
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
      </section>

      <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/50 p-6">
        <h2 className="border-b border-slate-800 pb-2 text-sm font-semibold text-slate-200">3. Trình độ & media</h2>
        <fieldset>
          <legend className="mb-2 block text-xs font-medium text-slate-300">Trình độ mục tiêu (CEFR) *</legend>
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
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="ai-thumbnail" className="mb-1 block text-xs font-medium text-slate-300">
              URL ảnh thumbnail
            </label>
            <input id="ai-thumbnail" type="url" value={thumbnailUrl} onChange={(e) => setThumbnailUrl(e.target.value)} className={inputClass} />
            {fieldError("thumbnailUrl")}
          </div>
          <div>
            <label htmlFor="ai-video" className="mb-1 block text-xs font-medium text-slate-300">
              URL video (YouTube)
            </label>
            <input id="ai-video" type="url" aria-describedby="ai-video-hint" value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} className={inputClass} />
            <VideoUrlHint id="ai-video-hint" videoUrl={videoUrl} />
            {fieldError("videoUrl")}
          </div>
        </div>
      </section>

      <div className="flex flex-col items-end gap-2">
        <Button
          type="submit"
          disabled={isPending || !aiConfigured}
          className="gap-2 bg-emerald-600 font-medium text-white hover:bg-emerald-500"
        >
          {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          <span>{isPending ? `AI đang soạn bài… ${elapsed}s` : "Tạo bản nháp bằng AI"}</span>
        </Button>
        <p className="text-[11px] text-slate-500">
          Thường mất 1–3 phút, tối đa khoảng 5 phút. Bài được lưu ở trạng thái DRAFT để bạn duyệt trước khi xuất bản.
        </p>
      </div>
    </form>
  );
}
