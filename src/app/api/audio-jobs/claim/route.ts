import { NextRequest, NextResponse } from "next/server";
import { z } from "zod/v4";
import { NO_STORE, readWorkerBody, workerError } from "@/lib/ai-jobs/auth";
import { LEASE_MINUTES } from "@/lib/ai-jobs/queue";
import { checkAudioWorkerRequest } from "@/lib/audio/auth";
import { MAX_AUDIO_CLAIM, claimAudioJobs } from "@/lib/audio/queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const claimSchema = z.object({ limit: z.number().int().min(1).max(MAX_AUDIO_CLAIM).default(1) });

/**
 * The audio worker asks for work (docs/api/audio-jobs.md). Answers with up to
 * `limit` articles to read aloud, each held for LEASE_MINUTES; an empty list
 * means nothing to do right now. Only audio jobs ever come from here.
 */
export async function POST(request: NextRequest) {
  const denied = checkAudioWorkerRequest(request);
  if (denied) return denied;
  const read = await readWorkerBody(request);
  if ("response" in read) return read.response;
  const input = claimSchema.safeParse(read.body);
  if (!input.success) return workerError(400, "INVALID_REQUEST", `limit must be 1-${MAX_AUDIO_CLAIM}.`);

  try {
    const jobs = await claimAudioJobs({ limit: input.data.limit });
    console.info(`[audio-jobs] claimed ${jobs.length}: ${jobs.map((j) => `${j.id} (${j.articleId})`).join(", ") || "none"}`);
    return NextResponse.json({ success: true, leaseMinutes: LEASE_MINUTES, jobs }, { headers: NO_STORE });
  } catch (error) {
    console.error("[audio-jobs] claim failed:", error);
    return workerError(500, "INTERNAL_ERROR", "Could not claim jobs. Try again later.");
  }
}
