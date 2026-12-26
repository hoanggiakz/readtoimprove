import { NextRequest, NextResponse } from "next/server";
import { JOB_ID, LEASE_TOKEN, NO_STORE, readWorkerBody, workerError } from "@/lib/ai-jobs/auth";
import { checkAudioWorkerRequest } from "@/lib/audio/auth";
import { failAudioJob } from "@/lib/audio/queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The audio worker gives back a job it cannot finish: `{ leaseToken, reason }`. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = checkAudioWorkerRequest(request);
  if (denied) return denied;
  const { id } = await params;
  if (!JOB_ID.test(id)) return workerError(404, "NOT_FOUND", "No such job.");
  const read = await readWorkerBody(request);
  if ("response" in read) return read.response;
  const { leaseToken, reason } = read.body;
  if (typeof leaseToken !== "string" || !LEASE_TOKEN.test(leaseToken)) {
    return workerError(400, "INVALID_REQUEST", "leaseToken from the claim is required.");
  }

  try {
    const outcome = await failAudioJob({ id, leaseToken, reason });
    if (outcome.status === "not_found") return workerError(404, "NOT_FOUND", "No such job.");
    if (outcome.status === "lease_lost") {
      return workerError(409, "LEASE_LOST", "This claim ran out or the job is no longer yours.");
    }
    return NextResponse.json({ success: true, willRetry: outcome.willRetry }, { headers: NO_STORE });
  } catch (error) {
    console.error(`[audio-jobs] giving back ${id} failed:`, error);
    return workerError(500, "INTERNAL_ERROR", "Could not release the job. It is released anyway when the claim runs out.");
  }
}
