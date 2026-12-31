import { NextRequest, NextResponse } from "next/server";
import { z } from "zod/v4";
import { NO_STORE, checkWorkerRequest, readWorkerBody, workerError } from "@/lib/ai-jobs/auth";
import { LEASE_MINUTES, MAX_CLAIM, WORKER_JOB_KINDS, claimJobs, queueStats } from "@/lib/ai-jobs/queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const claimSchema = z.object({
  limit: z.number().int().min(1).max(MAX_CLAIM).default(3),
  kinds: z.array(z.enum(WORKER_JOB_KINDS)).min(1).optional(),
});

/**
 * An outside AI worker asks for work (docs/api/ai-jobs.md). Answers with up
 * to `limit` jobs, each held for LEASE_MINUTES; an empty list means nothing
 * to do right now.
 */
export async function POST(request: NextRequest) {
  const denied = checkWorkerRequest(request);
  if (denied) return denied;
  const read = await readWorkerBody(request);
  if ("response" in read) return read.response;
  const input = claimSchema.safeParse(read.body);
  if (!input.success) {
    return workerError(400, "INVALID_REQUEST", `limit must be 1-${MAX_CLAIM}; kinds may hold "glossary", "lexeme", "article", "lesson" and "quiz".`);
  }

  try {
    const jobs = await claimJobs({ limit: input.data.limit, kinds: input.data.kinds });
    const queue = await queueStats();
    console.info(`[ai-jobs] claimed ${jobs.length}: ${jobs.map((j) => `${j.kind} ${j.id}`).join(", ") || "none"}`);
    return NextResponse.json({ success: true, leaseMinutes: LEASE_MINUTES, jobs, queue }, { headers: NO_STORE });
  } catch (error) {
    console.error("[ai-jobs] claim failed:", error);
    return workerError(500, "INTERNAL_ERROR", "Could not claim jobs. Try again later.");
  }
}
