import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod/v4";

/**
 * Version of the audio script (scripts/audio). Raising it makes every
 * article's audio out of date, so the worker reads them all again.
 */
export const AUDIO_VERSION = 1;
/** Kokoro voice every article is read with (American English, female). */
export const AUDIO_VOICE = "af_heart";

/** Audio files may run past the last sentence by a little (MP3 padding, rounding). */
export const MAX_TAIL_SECONDS = 1;
/** Longest audio accepted: 4 hours is far beyond any article. */
const MAX_DURATION_SECONDS = 4 * 60 * 60;

export interface AudioSentence {
  id: string;
  textEn: string;
}

function hashPrefix(voice: string, version: number): string {
  return `audio-v${version}\n${voice}\n`;
}

/**
 * The content hash of an article's audio: SHA-256 (hex) of the script
 * version, the voice and the English sentences in order, each with its id.
 * The Vietnamese text is left out on purpose: editing a translation must not
 * make the audio out of date. Computed only on the server; the worker is
 * handed it and never works it out itself. Must match `audioHashSql`.
 */
export function audioContentHash(
  sentences: readonly AudioSentence[],
  voice: string = AUDIO_VOICE,
  version: number = AUDIO_VERSION
): string {
  const body = sentences.map((s) => `${s.id}\t${s.textEn}`).join("\n");
  return createHash("sha256").update(hashPrefix(voice, version) + body, "utf8").digest("hex");
}

/**
 * The same hash in SQL, for every article at once: an aggregate over
 * "Sentence" rows aliased `s`, grouped by article.
 */
export function audioHashSql(voice: string = AUDIO_VOICE, version: number = AUDIO_VERSION): Prisma.Sql {
  return Prisma.sql`encode(sha256(convert_to(${hashPrefix(voice, version)}::text || string_agg(s."id" || E'\t' || s."textEn", E'\n' ORDER BY s."orderIndex"), 'UTF8')), 'hex')`;
}

export const CONTENT_HASH = /^[0-9a-f]{64}$/;

/** Where the file of one version of an article's audio lives in the bucket; never reused for other content. */
export function audioObjectKey(articleId: string, contentHash: string): string {
  return `audio/${articleId}/${contentHash}.mp3`;
}

export interface AudioTiming {
  id: string;
  start: number;
  end: number;
}

export interface AudioIssue {
  path: string;
  message: string;
}

const timingsSchema = z
  .array(
    z.object({
      id: z.string().min(1).max(64),
      start: z.number().finite().min(0),
      end: z.number().finite().min(0),
    })
  )
  .min(1)
  .max(5000);
const durationSchema = z.number().finite().positive().max(MAX_DURATION_SECONDS);

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Checks the timings the worker sent against the article's sentences: one
 * per sentence, same ids in the same order, each with start < end, none
 * overlapping the one before, none past the end of the file.
 */
export function checkTimings(
  rawTimings: unknown,
  rawDuration: unknown,
  sentenceIds: readonly string[]
): { ok: true; timings: AudioTiming[]; duration: number } | { ok: false; issues: AudioIssue[] } {
  const duration = durationSchema.safeParse(rawDuration);
  if (!duration.success) {
    return { ok: false, issues: [{ path: "duration", message: `duration must be seconds, above 0 and at most ${MAX_DURATION_SECONDS}.` }] };
  }
  const parsed = timingsSchema.safeParse(rawTimings);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.slice(0, 20).map((issue) => ({
        path: ["timings", ...issue.path.map(String)].join("."),
        message: issue.message,
      })),
    };
  }
  const timings = parsed.data;
  if (timings.length !== sentenceIds.length) {
    return {
      ok: false,
      issues: [{ path: "timings", message: `Expected ${sentenceIds.length} timings, one per sentence; got ${timings.length}.` }],
    };
  }
  const issues: AudioIssue[] = [];
  let previousEnd = 0;
  timings.forEach((t, i) => {
    const path = `timings.${i}`;
    if (t.id !== sentenceIds[i]) issues.push({ path: `${path}.id`, message: `Expected sentence id ${sentenceIds[i]} here.` });
    if (!(t.start < t.end)) issues.push({ path, message: "start must be before end." });
    // A millisecond of slack for rounding.
    if (t.start < previousEnd - 0.001) issues.push({ path: `${path}.start`, message: "Overlaps the sentence before." });
    if (t.end > duration.data + MAX_TAIL_SECONDS) issues.push({ path: `${path}.end`, message: "Ends after the audio file does." });
    previousEnd = t.end;
  });
  if (issues.length > 0) return { ok: false, issues: issues.slice(0, 20) };
  return {
    ok: true,
    timings: timings.map((t) => ({ id: t.id, start: round3(t.start), end: round3(t.end) })),
    duration: round3(duration.data),
  };
}

/** Timings as saved on an article, or null when they are missing or malformed. */
export function parseStoredTimings(value: unknown): AudioTiming[] | null {
  const parsed = timingsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
