import { type NextRequest, type NextResponse } from "next/server";
import { isKnownInsecureSecret } from "@/lib/auth-secret";
import { hasBearerToken } from "@/lib/cron-auth";
import { MIN_WORKER_TOKEN_LENGTH, workerError } from "@/lib/ai-jobs/auth";

/**
 * AUDIO_WORKER_SECRET, only if it is strong enough to trust. It opens nothing
 * but /api/audio-jobs, so it differs from AI_WORKER_TOKEN (Muse) and
 * CRON_SECRET: each can be revoked alone.
 */
export function getAudioWorkerSecret(): string | null {
  const secret = process.env.AUDIO_WORKER_SECRET?.trim();
  if (!secret || secret.length < MIN_WORKER_TOKEN_LENGTH || isKnownInsecureSecret(secret)) return null;
  if (secret === process.env.CRON_SECRET?.trim() || secret === process.env.AI_WORKER_TOKEN?.trim()) return null;
  return secret;
}

/**
 * R2_PUBLIC_URL without a trailing slash: the public address of the audio
 * bucket (a custom domain, or the bucket's r2.dev address). Only https, and
 * nothing after the path, so a file's URL is exactly `${base}/${key}`.
 */
export function getAudioPublicBase(): string | null {
  const raw = process.env.R2_PUBLIC_URL?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

/** Whether articles get audio jobs: the audio worker can reach the queue and has somewhere to put files. */
export function isAudioQueueEnabled(): boolean {
  return getAudioWorkerSecret() !== null && getAudioPublicBase() !== null;
}

/**
 * Null when the request may use the audio queue, otherwise the answer to send.
 * Fails closed: without a usable secret and bucket address, nothing opens.
 */
export function checkAudioWorkerRequest(request: NextRequest): NextResponse | null {
  const secret = getAudioWorkerSecret();
  if (!secret) {
    console.error(
      `[audio-jobs] AUDIO_WORKER_SECRET is missing, shorter than ${MIN_WORKER_TOKEN_LENGTH} characters, a placeholder, or the same as CRON_SECRET or AI_WORKER_TOKEN; refusing.`
    );
    return workerError(503, "QUEUE_NOT_CONFIGURED", "The audio queue is not configured on this server.");
  }
  if (!hasBearerToken(request, secret)) return workerError(401, "UNAUTHORIZED", "Missing or wrong bearer token.");
  if (!getAudioPublicBase()) {
    console.error("[audio-jobs] R2_PUBLIC_URL is missing or not a plain https URL; refusing.");
    return workerError(503, "STORAGE_NOT_CONFIGURED", "The audio bucket's public URL is not configured on this server.");
  }
  return null;
}
