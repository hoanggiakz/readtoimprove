"use client";

import * as React from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, ExternalLink, ImageOff, Loader2, Plus, Send, Trash2 } from "lucide-react";
import type { AiArticleResult } from "@/lib/actions/ai-article";
import { deleteArticleAction, setArticleStatusAction } from "@/lib/actions/admin";
import { Button } from "@/components/ui/button";
import { StudyDataPanel } from "@/components/admin/study-data-panel";

type Generated = NonNullable<AiArticleResult["data"]>;
type State = "draft" | "published" | "deleted";

/**
 * The finished AI draft, shown so the admin can read it through and decide:
 * publish now, keep it as a draft to edit, or delete it.
 */
export function AiArticlePreview({ article, onReset }: { article: Generated; onReset: () => void }) {
  const { preview } = article;
  const [state, setState] = React.useState<State>("draft");
  const [error, setError] = React.useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [isPending, startTransition] = React.useTransition();

  const run = (action: () => Promise<{ success: boolean; error?: string }>, next: State) => {
    setError(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (result.success) setState(next);
        else setError(result.error || "Không thực hiện được. Vui lòng thử lại.");
      } catch {
        setError("Mất kết nối với máy chủ. Vui lòng thử lại.");
      }
    });
  };

  const publish = () => run(() => setArticleStatusAction(article.id, "PUBLISHED"), "published");
  const remove = () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    run(() => deleteArticleAction(article.id), "deleted");
  };

  if (state === "deleted") {
    return (
      <div role="status" className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-sm text-slate-300">
        <p>Đã xoá bản nháp “{preview.titleEn}”.</p>
        <Button type="button" onClick={onReset} className="gap-2 bg-emerald-600 text-white hover:bg-emerald-500">
          <Plus className="h-4 w-4" />
          Tạo bài khác
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div
        role="status"
        className={`flex items-start gap-2 rounded-xl border p-4 text-xs ${
          state === "published"
            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
            : "border-sky-500/30 bg-sky-500/10 text-sky-200"
        }`}
      >
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          {state === "published" ? (
            <>Đã xuất bản bài <span className="font-mono">{article.slug}</span>. Trang chủ cập nhật trong khoảng một phút.</>
          ) : (
            <>
              AI đã soạn xong và lưu bản nháp <span className="font-mono">{article.slug}</span>. Hãy đọc lại bên dưới rồi
              chọn xuất bản hoặc giữ làm nháp để sửa.
            </>
          )}
        </span>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <article className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/50">
        {preview.thumbnailUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- any news site's image, shown once to the admin
          <img src={preview.thumbnailUrl} alt="" className="aspect-[2/1] w-full object-cover" referrerPolicy="no-referrer" />
        ) : (
          <div className="flex aspect-[4/1] items-center justify-center gap-2 bg-slate-950 text-xs text-slate-500">
            <ImageOff className="h-4 w-4" />
            Không lấy được ảnh từ bài gốc. Có thể thêm trong “Sửa thông tin bài”.
          </div>
        )}

        <div className="space-y-4 p-6">
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300">{preview.cefrLevel}</span>
            {preview.categories.length > 0 ? (
              preview.categories.map((name) => (
                <span key={name} className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                  {name}
                </span>
              ))
            ) : (
              <span className="rounded bg-amber-500/15 px-2 py-0.5 text-amber-300">Chưa có chuyên mục: chọn trong “Sửa thông tin bài”</span>
            )}
            <span className="text-slate-500">Nguồn: {preview.sourceName}</span>
          </div>

          <div className="space-y-1">
            <h2 className="text-lg font-bold leading-snug text-slate-100">{preview.titleEn}</h2>
            <p className="text-sm text-slate-400">{preview.titleVi}</p>
          </div>
          {preview.excerptVi && <p className="text-sm italic text-slate-400">{preview.excerptVi}</p>}

          <div className="max-h-[28rem] space-y-4 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 p-4">
            {preview.paragraphs.map((p, i) => (
              <div key={i} className="space-y-1">
                <p className="text-sm leading-relaxed text-slate-200">{p.en}</p>
                <p className="text-xs leading-relaxed text-slate-500">{p.vi}</p>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-300">Word Bank ({preview.words.length} từ)</h3>
            <div className="flex flex-wrap gap-1.5">
              {preview.words.map((word) => (
                <span key={word} className="rounded-full border border-slate-700 px-2.5 py-0.5 text-[11px] text-slate-300">
                  {word}
                </span>
              ))}
            </div>
            {article.droppedVocabulary.length > 0 && (
              <p className="text-[11px] text-slate-500">
                Bỏ qua vì không tìm thấy trong bài: {article.droppedVocabulary.join(", ")}.
              </p>
            )}
          </div>
        </div>
      </article>

      {/* Made right away, so the article is ready for tap-to-translate when it is published. */}
      <StudyDataPanel articleId={article.id} autoStart />

      <div className="flex flex-wrap items-center gap-2">
        {state === "draft" ? (
          <Button type="button" onClick={publish} disabled={isPending} className="gap-2 bg-emerald-600 text-white hover:bg-emerald-500">
            {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Xuất bản ngay
          </Button>
        ) : (
          <Button asChild className="gap-2 bg-emerald-600 text-white hover:bg-emerald-500">
            <Link href={`/articles/${article.slug}`} target="_blank">
              <ExternalLink className="h-4 w-4" />
              Xem bài trên trang
            </Link>
          </Button>
        )}
        <Button asChild variant="outline" className="border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800 hover:text-slate-100">
          <Link href={`/secure-console-x7/articles/${article.id}/sentences`}>Sửa câu & từ vựng</Link>
        </Button>
        <Button asChild variant="outline" className="border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800 hover:text-slate-100">
          <Link href={`/secure-console-x7/articles/${article.id}/edit`}>Sửa thông tin bài</Link>
        </Button>
        {state === "draft" && (
          <Button
            type="button"
            variant="outline"
            onClick={remove}
            disabled={isPending}
            className="gap-2 border-rose-500/40 bg-transparent text-rose-300 hover:bg-rose-500/10 hover:text-rose-200"
          >
            <Trash2 className="h-4 w-4" />
            {confirmDelete ? "Bấm lần nữa để xoá" : "Xoá bản nháp"}
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={onReset} disabled={isPending} className="gap-2 text-slate-400 hover:bg-slate-800 hover:text-slate-100">
          <Plus className="h-4 w-4" />
          Tạo bài khác
        </Button>
      </div>
      {state === "draft" && (
        <p className="text-[11px] text-slate-500">
          Không bấm gì thì bài vẫn là bản nháp trong danh sách bài viết, chưa ai đọc được.
        </p>
      )}
    </div>
  );
}
