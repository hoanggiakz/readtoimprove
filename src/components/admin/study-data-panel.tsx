"use client";

import React from "react";
import { AudioLines, Bot, BookA, GraduationCap, ListChecks, Loader2, RefreshCw, Sparkles } from "lucide-react";
import {
  generateGlossaryAction,
  generateLessonAction,
  generateLexemesAction,
  generateQuizAction,
  getStudyDataStatusAction,
  queueAudioAction,
  queueGlossaryAction,
  queueLessonAction,
  queueLexemesAction,
  queueQuizAction,
  type StudyDataView,
} from "@/lib/actions/study-data";

interface StudyDataPanelProps {
  articleId: string;
}

type Job = null | "glossary" | "lexemes" | "lesson" | "quiz" | "audio";

/** How often the panel looks again while Muse still has work for this article. */
const QUEUE_POLL_MS = 30_000;

/** 247.2 → "4:07". */
function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function StudyDataPanel({ articleId }: StudyDataPanelProps) {
  const [status, setStatus] = React.useState<StudyDataView | null>(null);
  const [job, setJob] = React.useState<Job>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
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
      setMessage("AI đang soạn nghĩa cho từng từ trong bài…");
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

  /** Hands the work to Muse through the job queue instead of calling the AI from this server. */
  const sendToMuse = React.useCallback(
    async (what: "glossary" | "lexemes" | "lesson" | "quiz", force = false) => {
      setJob(what);
      setError(null);
      setMessage(null);
      try {
        const result =
          what === "glossary"
            ? await queueGlossaryAction(articleId, { force })
            : what === "lesson"
              ? await queueLessonAction(articleId)
              : what === "quiz"
                ? await queueQuizAction(articleId)
                : await queueLexemesAction(articleId);
        if (result.success && result.data) setMessage(result.data.message);
        else setError(result.error ?? "Không gửi được việc cho Muse.");
      } catch {
        setError("Đã xảy ra lỗi kết nối. Vui lòng thử lại.");
      } finally {
        setJob(null);
        await refresh();
      }
    },
    [articleId, refresh]
  );

  /** Puts the article in the audio worker's queue, published or a draft. */
  const makeAudio = React.useCallback(async () => {
    setJob("audio");
    setError(null);
    setMessage(null);
    try {
      const result = await queueAudioAction(articleId);
      if (result.success && result.data) setMessage(result.data.message);
      else setError(result.error ?? "Không đưa được bài vào hàng đợi audio.");
    } catch {
      setError("Đã xảy ra lỗi kết nối. Vui lòng thử lại.");
    } finally {
      setJob(null);
      await refresh();
    }
  }, [articleId, refresh]);

  const makeLesson = React.useCallback(async () => {
    setJob("lesson");
    setError(null);
    setMessage("AI đang chọn điểm ngữ pháp và cụm từ của bài…");
    try {
      const result = await generateLessonAction(articleId);
      if (result.success && result.data) setMessage(result.data.message);
      else {
        setMessage(null);
        setError(result.error ?? "Không soạn được điểm ngữ pháp và cụm từ.");
      }
    } catch {
      setMessage(null);
      setError("Đã xảy ra lỗi kết nối. Vui lòng thử lại.");
    } finally {
      setJob(null);
      await refresh();
    }
  }, [articleId, refresh]);

  const makeQuiz = React.useCallback(async () => {
    setJob("quiz");
    setError(null);
    setMessage("AI đang soạn câu hỏi đọc hiểu…");
    try {
      const result = await generateQuizAction(articleId);
      if (result.success && result.data) setMessage(result.data.message);
      else {
        setMessage(null);
        setError(result.error ?? "Không soạn được câu hỏi đọc hiểu.");
      }
    } catch {
      setMessage(null);
      setError("Đã xảy ra lỗi kết nối. Vui lòng thử lại.");
    } finally {
      setJob(null);
      await refresh();
    }
  }, [articleId, refresh]);

  React.useEffect(() => {
    void (async () => {
      await refresh();
    })();
  }, [refresh]);

  const queue = status?.queue ?? null;
  const museWaiting = queue !== null && queue.glossaryJobs + queue.lexemeJobs + queue.lessonJobs + queue.quizJobs > 0;
  const lessonQueued = (queue?.lessonJobs ?? 0) > 0;
  const quizQueued = (queue?.quizJobs ?? 0) > 0;
  const audio = status?.audio ?? null;
  const audioQueued = audio?.job != null;
  const waiting = museWaiting || audioQueued;
  React.useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => void refresh(), QUEUE_POLL_MS);
    return () => window.clearInterval(timer);
  }, [waiting, refresh]);

  const busy = job !== null;
  const glossaryQueued = (queue?.glossaryJobs ?? 0) > 0;
  const GlossaryIcon = queue ? Bot : Sparkles;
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
            {job === "audio"
              ? "Đang đưa vào hàng đợi audio…"
              : queue
              ? "Đang gửi cho Muse…"
              : job === "glossary"
                ? "Đang tạo bảng tra…"
                : job === "lesson"
                  ? "Đang soạn bài học…"
                  : job === "quiz"
                    ? "Đang soạn câu hỏi đọc hiểu…"
                    : "Đang soạn từ điển…"}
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
          <li className="sm:col-span-2">
            Ngữ pháp & cụm từ:{" "}
            <span className={status.lesson.hasLesson && !status.lesson.stale ? "text-emerald-400" : "text-amber-400"}>
              {!status.lesson.hasLesson
                ? "chưa có"
                : `${status.lesson.grammar} điểm ngữ pháp, ${status.lesson.phrases} cụm từ${status.lesson.stale ? " (đã cũ: câu đã được sửa)" : ""}`}
            </span>
          </li>
          <li className="sm:col-span-2">
            Câu hỏi đọc hiểu:{" "}
            <span className={status.quiz.hasQuiz && !status.quiz.stale ? "text-emerald-400" : "text-amber-400"}>
              {!status.quiz.hasQuiz
                ? "chưa có"
                : `${status.quiz.questions} câu${status.quiz.stale ? " (đã cũ: câu đã được sửa)" : ""}`}
            </span>
          </li>
          {queue && (
            <li className="sm:col-span-2">
              Hàng đợi Muse:{" "}
              {museWaiting ? (
                <span className="text-sky-300">
                  {[
                    queue.glossaryJobs > 0 && (queue.glossaryClaimed ? "Muse đang viết bảng tra" : "bảng tra đang chờ"),
                    queue.lexemeJobs > 0 && `${queue.lexemeJobs} job từ điển đang chờ`,
                    queue.lessonJobs > 0 && "ngữ pháp & cụm từ đang chờ",
                    queue.quizJobs > 0 && "câu hỏi đọc hiểu đang chờ",
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              ) : (
                <span className="text-slate-500">không có việc nào đang chờ</span>
              )}
            </li>
          )}
          {audio && (
            <li className="sm:col-span-2">
              Audio:{" "}
              <span className={audio.state === "ready" ? "text-emerald-400" : "text-amber-400"}>
                {audio.state === "none"
                  ? "chưa có"
                  : `${audio.state === "stale" ? "đã cũ (câu tiếng Anh đã được sửa)" : "đã có"}${
                      audio.duration ? `, dài ${formatDuration(audio.duration)}` : ""
                    }`}
              </span>
              {audio.job && (
                <span className="text-sky-300">{audio.job === "claimed" ? " · worker đang đọc" : " · đang chờ trong hàng đợi"}</span>
              )}
              {audio.failed && <span className="text-rose-400"> · lần trước lỗi: {audio.failed}</span>}
            </li>
          )}
        </ul>
      ) : (
        <p className="text-xs text-slate-500">Đang đọc trạng thái…</p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={buttonClass}
          disabled={busy || !status || glossaryQueued}
          onClick={() => void (queue ? sendToMuse("glossary") : makeGlossary(false))}
        >
          <GlossaryIcon className="h-3.5 w-3.5" />
          {queue ? "Nhờ Muse " : ""}
          {status?.hasGlossary ? (queue ? "cập nhật bảng tra" : "Cập nhật bảng tra") : queue ? "tạo bảng tra" : "Tạo bảng tra từ"}
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={busy || !status?.missingLexemes}
          onClick={() => void (queue ? sendToMuse("lexemes") : fillDictionary())}
        >
          <BookA className="h-3.5 w-3.5" />
          {queue ? "Nhờ Muse soạn" : "Soạn"} từ điển cho {status?.missingLexemes ?? 0} từ
        </button>
        {status?.hasGlossary && (
          <button
            type="button"
            className={buttonClass}
            disabled={busy || glossaryQueued}
            onClick={() => {
              if (queue) {
                if (window.confirm("Nhờ Muse soạn lại nghĩa cho mọi từ trong bài? Nghĩa mới sẽ thay nghĩa cũ.")) {
                  void sendToMuse("glossary", true);
                }
              } else if (window.confirm("Soạn lại nghĩa cho mọi từ trong bài? Việc này dùng thêm quota AI.")) {
                void makeGlossary(true);
              }
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {queue ? "Nhờ Muse soạn lại toàn bộ" : "Soạn lại toàn bộ"}
          </button>
        )}
        <button
          type="button"
          className={buttonClass}
          disabled={busy || !status || lessonQueued}
          onClick={() => {
            const again = status?.lesson.hasLesson;
            if (again && !window.confirm("Soạn lại điểm ngữ pháp và cụm từ? Cụm từ lần trước thêm vào sẽ được thay.")) return;
            void (queue ? sendToMuse("lesson") : makeLesson());
          }}
        >
          <GraduationCap className="h-3.5 w-3.5" />
          {queue ? "Nhờ Muse " : ""}
          {status?.lesson.hasLesson ? (queue ? "soạn lại" : "Soạn lại") : queue ? "soạn" : "Soạn"} ngữ pháp & cụm từ
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={busy || !status || quizQueued}
          onClick={() => {
            if (status?.quiz.hasQuiz && !window.confirm("Soạn lại câu hỏi đọc hiểu? Bộ câu hỏi mới sẽ thay bộ cũ.")) return;
            void (queue ? sendToMuse("quiz") : makeQuiz());
          }}
        >
          <ListChecks className="h-3.5 w-3.5" />
          {queue ? "Nhờ Muse " : ""}
          {status?.quiz.hasQuiz ? (queue ? "soạn lại" : "Soạn lại") : queue ? "soạn" : "Soạn"} câu hỏi đọc hiểu
        </button>
        {audio && (
          <button
            type="button"
            className={buttonClass}
            disabled={busy || audioQueued || audio.state === "ready"}
            title={audio.state === "ready" ? "Audio đã khớp với nội dung tiếng Anh hiện tại." : undefined}
            onClick={() => void makeAudio()}
          >
            <AudioLines className="h-3.5 w-3.5" />
            {audio.state === "none" ? "Tạo audio" : "Tạo lại audio"}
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
        Bảng tra giúp người đọc chạm vào bất kỳ từ nào để xem nghĩa. Từ điển là nội dung của trang chi tiết từng từ. Ngữ pháp &
        cụm từ là 1–2 cấu trúc hay của bài, giải thích bằng tiếng Việt, cùng các cụm động từ và cụm từ cố định được thêm vào Word
        Bank. Câu hỏi đọc hiểu là 3–5 câu trắc nghiệm cuối bài, có giải thích đáp án bằng tiếng Việt.{" "}
        {queue
          ? "Các phần này do Muse soạn qua hàng đợi, khoảng 30 phút một lượt; bài đã xuất bản được đưa vào hàng đợi tự động. Các nút ở đây dùng cho bài nháp, hoặc để đưa bài này vào hàng đợi ngay mà không chờ tới lượt."
          : "Bảng tra và từ điển do AI (Meta Muse, dự phòng Gemini) soạn tự động: ngay khi bài được xuất bản, và mỗi giờ cho phần còn thiếu (bài cũ, câu vừa sửa, lần trước hết hạn mức). Ngữ pháp, cụm từ và câu hỏi đọc hiểu chỉ được soạn khi bấm nút ở đây."}
      </p>
    </section>
  );
}
