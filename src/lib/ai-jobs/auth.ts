import { NextResponse, type NextRequest } from "next/server";
import { isKnownInsecureSecret } from "@/lib/auth-secret";
import { hasBearerToken } from "@/lib/cron-auth";
import { studyDataProvider } from "@/lib/glossary/generate";

export const MIN_WORKER_TOKEN_LENGTH = 32;
/** Largest request body a worker may send; a dictionary batch is a few dozen KB. */
export const MAX_WORKER_BODY_BYTES = 512 * 1024;

export const NO_STORE = { "Cache-Control": "no-store" };

/**
 * AI_WORKER_TOKEN, only if it is strong enough to trust. It is not CRON_SECRET:
 * the worker runs outside this project, so its token must be one that can be
 * revoked alone and that opens nothing but /api/ai-jobs.
 */
export function getWorkerToken(): string | null {
  const token = process.env.AI_WORKER_TOKEN?.trim();
  if (!token || token.length < MIN_WORKER_TOKEN_LENGTH || isKnownInsecureSecret(token)) return null;
  if (token === process.env.CRON_SECRET?.trim()) return null;
  return token;
}

/** Whether admins hand work (articles, glossaries, dictionary entries) to the worker: the queue is on and the worker can reach it. */
export function isWorkerQueueEnabled(): boolean {
  return studyDataProvider() === "queue" && getWorkerToken() !== null;
}

function deny(status: number, error: string, message: string): NextResponse {
  return NextResponse.json({ success: false, error, message }, { status, headers: NO_STORE });
}

/**
 * Null when the request may use the job queue, otherwise the answer to send.
 * Fails closed: no usable token, or the site not in queue mode, opens nothing.
 */
export function checkWorkerRequest(request: NextRequest): NextResponse | null {
  const token = getWorkerToken();
  if (!token) {
    console.error(
      `[ai-jobs] AI_WORKER_TOKEN is missing, shorter than ${MIN_WORKER_TOKEN_LENGTH} characters, a placeholder or the same as CRON_SECRET; refusing.`
    );
    return deny(503, "QUEUE_NOT_CONFIGURED", "The job queue is not configured on this server.");
  }
  if (!hasBearerToken(request, token)) return deny(401, "UNAUTHORIZED", "Missing or wrong bearer token.");
  if (studyDataProvider() !== "queue") {
    return deny(503, "QUEUE_DISABLED", "The site is not handing study data to the queue (STUDY_DATA_AI is not \"queue\").");
  }
  return null;
}

/** The JSON body of a worker request, or the answer to send when it is missing, too large or not JSON. */
export async function readWorkerBody(request: NextRequest): Promise<{ body: Record<string, unknown> } | { response: NextResponse }> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_WORKER_BODY_BYTES) {
    return { response: deny(413, "BODY_TOO_LARGE", `The body may be at most ${MAX_WORKER_BODY_BYTES} bytes.`) };
  }
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_WORKER_BODY_BYTES) {
    return { response: deny(413, "BODY_TOO_LARGE", `The body may be at most ${MAX_WORKER_BODY_BYTES} bytes.`) };
  }
  if (!text.trim()) return { body: {} };
  try {
    const body: unknown = JSON.parse(text);
    if (body && typeof body === "object" && !Array.isArray(body)) return { body: body as Record<string, unknown> };
  } catch {
    // answered below
  }
  return { response: deny(400, "INVALID_JSON", "The body must be one JSON object.") };
}

export function workerError(status: number, error: string, message: string): NextResponse {
  return deny(status, error, message);
}

/** Job ids are cuids. */
export const JOB_ID = /^[a-z0-9]{10,40}$/i;
/** Lease tokens are UUIDs. */
export const LEASE_TOKEN = /^[0-9a-f-]{36}$/i;
