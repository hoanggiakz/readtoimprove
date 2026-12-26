import { NextRequest, NextResponse } from "next/server";
import { JOB_ID, LEASE_TOKEN, NO_STORE, readWorkerBody, workerError } from "@/lib/ai-jobs/auth";
import { checkAudioWorkerRequest } from "@/lib/audio/auth";
import { submitAudioResult } from "@/lib/audio/queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The audio worker reports a file it uploaded:
 * `{ leaseToken, contentHash, audioUrl, duration, timings }`.
 * 422 lists what is wrong; the job stays held, so a fixed report can be sent
 * again. 409 STALE_CONTENT: the article's English text changed meanwhile;
 * nothing was saved and the new text has been queued.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = checkAudioWorkerRequest(request);
  if (denied) return denied;
  const { id } = await params;
  if (!JOB_ID.test(id)) return workerError(404, "NOT_FOUND", "No such job.");
  const read = await readWorkerBody(request);
  if ("response" in read) return read.response;
  const { leaseToken } = read.body;
  if (typeof leaseToken !== "string" || !LEASE_TOKEN.test(leaseToken)) {
    return workerError(400, "INVALID_REQUEST", "leaseToken from the claim is required.");
  }

  try {
    const outcome = await submitAudioResult({ id, leaseToken, body: read.body });
    switch (outcome.status) {
      case "not_found":
        return workerError(404, "NOT_FOUND", "No such job.");
      case "lease_lost":
        return workerError(409, "LEASE_LOST", "This claim ran out or the job is no longer yours; claim again.");
      case "stale":
        return NextResponse.json(
          {
            success: false,
            error: "STALE_CONTENT",
            message: "The article's English text changed after this job was handed out; nothing was saved.",
            queued: outcome.queued,
          },
          { status: 409, headers: NO_STORE }
        );
      case "invalid":
        return NextResponse.json(
          { success: false, error: "INVALID_RESULT", message: "The report does not match the job.", issues: outcome.issues },
          { status: 422, headers: NO_STORE }
        );
      case "discarded":
        return NextResponse.json({ success: true, saved: false, discarded: true }, { headers: NO_STORE });
      case "done":
        console.info(`[audio-jobs] job ${id} done: article ${outcome.articleId}, ${outcome.duration}s`);
        return NextResponse.json({ success: true, saved: true, articleId: outcome.articleId }, { headers: NO_STORE });
    }
  } catch (error) {
    console.error(`[audio-jobs] saving the result of ${id} failed:`, error);
    return workerError(500, "INTERNAL_ERROR", "Could not save the result. Send it again later.");
  }
}
