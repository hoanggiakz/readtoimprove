import { after } from "next/server";
import { AiGenerationError, type AiErrorKind } from "@/lib/ai/gemini";
import { AI_REQUEST_MAX_MS, studyDataProvider } from "@/lib/glossary/generate";
import {
  buildArticleGlossary,
  countAllMissingLexemes,
  fillMissingLexemes,
  findArticlesNeedingGlossary,
} from "@/lib/glossary/service";
import { revalidatePublicContent } from "@/lib/public-cache";

/** Dictionary entries per AI round (three requests of twelve run side by side). */
const LEXEMES_PER_ROUND = 36;
/** Time one step may need: an AI request plus the database work around it. */
const STEP_MS = AI_REQUEST_MAX_MS + 10_000;

export type StudyDataStop =
  | "done" // nothing left to do
  | "time" // the time budget ran out; the next run goes on
  | "quota" // AI quota or rate limit used up; the next run goes on
  | "config" // an API key, credit or model name is wrong; needs a person
  | "unavailable"; // the AI is overloaded; the next run tries again

export interface StudyDataRunResult {
  glossaries: { articleId: string; words: number; missing: number; generated: number }[];
  lexemesCreated: number;
  articlesLeft: number;
  lexemesLeft: number;
  stoppedBy: StudyDataStop;
  /** Why the run stopped early, for the logs. */
  message?: string;
}

interface Stop {
  stoppedBy: StudyDataStop;
  message: string;
}

/** Errors that end the run: every later request would fail the same way. */
function stopForKind(kind: AiErrorKind | undefined, message: string): Stop | null {
  return kind === "quota" || kind === "config" ? { stoppedBy: kind, message } : null;
}

/**
 * Makes the missing glossaries of published articles, then the missing
 * dictionary entries, until `deadline` (epoch ms). `articleId` goes first when
 * given. Stops at once when the AI quota is used up, so a scheduled run
 * never burns requests that cannot succeed; the next run carries on.
 */
export async function runStudyDataJob({
  deadline,
  articleId,
  log = (line: string) => console.info(`[study-data] ${line}`),
}: {
  deadline: number;
  articleId?: string;
  log?: (line: string) => void;
}): Promise<StudyDataRunResult> {
  const result: StudyDataRunResult = {
    glossaries: [],
    lexemesCreated: 0,
    articlesLeft: 0,
    lexemesLeft: 0,
    stoppedBy: "done",
  };
  // An outside worker does this work through /api/ai-jobs; calling the AI here too would race it.
  if (studyDataProvider() === "queue") {
    const [articlesLeft, lexemesLeft] = await Promise.all([
      findArticlesNeedingGlossary(50).then((ids) => ids.length),
      countAllMissingLexemes(),
    ]);
    log("queue mode: left to the AI job queue");
    return { ...result, articlesLeft, lexemesLeft, message: "STUDY_DATA_AI=queue: the AI job queue does this work." };
  }

  const timeLeft = () => deadline - Date.now();
  const stop = (reason: Stop) => {
    result.stoppedBy = reason.stoppedBy;
    result.message = reason.message;
    log(`stopped (${reason.stoppedBy}): ${reason.message}`);
  };

  // 1. Glossaries: these make every word of an article tappable.
  const queue = await findArticlesNeedingGlossary();
  // The given article goes first; it is not in the queue when it is up to date or not published.
  if (articleId && queue.includes(articleId)) {
    queue.splice(queue.indexOf(articleId), 1);
    queue.unshift(articleId);
  }
  while (queue.length > 0 && result.stoppedBy === "done") {
    if (timeLeft() < STEP_MS) {
      result.stoppedBy = "time";
      break;
    }
    const id = queue.shift()!;
    try {
      const built = await buildArticleGlossary(id, { deadline });
      result.glossaries.push({ articleId: id, words: built.words, missing: built.missing, generated: built.generated });
      log(`glossary ${id}: ${built.words - built.missing}/${built.words} words, ${built.generated} new`);
      if (built.partialError) {
        const reason = stopForKind(built.partialErrorKind, built.partialError);
        if (reason) stop(reason);
        else log(`glossary ${id}: ${built.partialError}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const reason = stopForKind(error instanceof AiGenerationError ? error.kind : undefined, message);
      if (reason) stop(reason);
      // Overloaded or a bad answer: move on to the next article; this one is retried next run.
      else log(`glossary ${id} failed: ${message}`);
    }
  }

  // 2. Dictionary entries for the word pages.
  while (result.stoppedBy === "done") {
    if (timeLeft() < STEP_MS) {
      result.stoppedBy = "time";
      break;
    }
    try {
      const batch = await fillMissingLexemes(null, LEXEMES_PER_ROUND);
      result.lexemesCreated += batch.created;
      if (batch.created > 0 || batch.remaining > 0) {
        log(`dictionary: ${batch.created} new, ${batch.remaining} left`);
      }
      const reason = batch.partialError ? stopForKind(batch.partialErrorKind, batch.partialError) : null;
      if (reason) stop(reason);
      else if (batch.remaining === 0) break;
      // A round that wrote nothing would most likely fail the same way again right now.
      else if (batch.created === 0) stop({ stoppedBy: "unavailable", message: batch.partialError ?? "no entries written" });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      stop(stopForKind(error instanceof AiGenerationError ? error.kind : undefined, message) ?? { stoppedBy: "unavailable", message });
    }
  }

  const [articlesLeft, lexemesLeft] = await Promise.all([
    findArticlesNeedingGlossary(50).then((ids) => ids.length),
    countAllMissingLexemes(),
  ]);
  result.articlesLeft = articlesLeft;
  result.lexemesLeft = lexemesLeft;
  if (result.glossaries.length > 0 || result.lexemesCreated > 0) revalidatePublicContent();
  return result;
}

/** Time the background work may use after an admin action answers; the page allows 300 s. */
const AFTER_ACTION_BUDGET_MS = 250_000;

/**
 * Makes the glossary of an article that was just published or edited, after
 * the admin's request has been answered, so its words can be tapped within a
 * minute or two. What does not fit is left to the hourly job.
 */
export function queueStudyData(articleId: string): void {
  try {
    const deadline = Date.now() + AFTER_ACTION_BUDGET_MS;
    after(async () => {
      try {
        await runStudyDataJob({ deadline, articleId });
      } catch (error) {
        console.error("[study-data] background run failed:", error);
      }
    });
  } catch (error) {
    // Outside a request (scripts, tests) there is nothing to run after.
    console.warn("[study-data] could not queue background work:", error instanceof Error ? error.message : error);
  }
}
