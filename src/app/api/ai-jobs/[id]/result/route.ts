import { NextRequest, NextResponse } from "next/server";
import { JOB_ID, LEASE_TOKEN, NO_STORE, checkWorkerRequest, readWorkerBody, workerError } from "@/lib/ai-jobs/auth";
import { submitResult } from "@/lib/ai-jobs/queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The worker's answer to a job it holds: `{ leaseToken, model, output }`.
 * 422 lists what is wrong with `output`; the job stays held, so a fixed
 * answer can be sent again until the claim runs out.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = checkWorkerRequest(request);
  if (denied) return denied;
  const { id } = await params;
  if (!JOB_ID.test(id)) return workerError(404, "NOT_FOUND", "No such job.");
  const read = await readWorkerBody(request);
  if ("response" in read) return read.response;
  const { leaseToken, output, model } = read.body;
  if (typeof leaseToken !== "string" || !LEASE_TOKEN.test(leaseToken)) {
    return workerError(400, "INVALID_REQUEST", "leaseToken from the claim is required.");
  }

  try {
    const outcome = await submitResult({ id, leaseToken, output, model });
    switch (outcome.status) {
      case "not_found":
        return workerError(404, "NOT_FOUND", "No such job.");
      case "lease_lost":
        return workerError(409, "LEASE_LOST", "This claim ran out or the job is no longer yours; claim again.");
      case "invalid":
        return NextResponse.json(
          { success: false, error: "INVALID_OUTPUT", message: "output does not follow the job's schema.", issues: outcome.issues },
          { status: 422, headers: NO_STORE }
        );
      case "done":
        console.info(`[ai-jobs] job ${id} done: ${outcome.saved} saved, ${outcome.missing.length} missing`);
        return NextResponse.json(
          {
            success: true,
            saved: outcome.saved,
            missing: outcome.missing,
            discarded: outcome.discarded,
            ...(outcome.articleId ? { articleId: outcome.articleId } : {}),
          },
          { headers: NO_STORE }
        );
    }
  } catch (error) {
    console.error(`[ai-jobs] saving the result of ${id} failed:`, error);
    return workerError(500, "INTERNAL_ERROR", "Could not save the result. Send it again later.");
  }
}
