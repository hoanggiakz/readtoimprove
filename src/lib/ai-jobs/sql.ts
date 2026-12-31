import { Prisma } from "@prisma/client";

/** A subject whose job failed for good is not queued again before this many hours. */
export const FAILED_JOB_COOLDOWN_HOURS = 6;

export type AiJobKindName = "GLOSSARY" | "LEXEME" | "ARTICLE" | "LESSON" | "QUIZ";

/**
 * The current time as Prisma stores it: UTC in a column without a time zone.
 * Plain now() would follow the connection's time zone setting.
 */
export const NOW_UTC = Prisma.sql`(now() AT TIME ZONE 'UTC')`;

/**
 * SQL condition: `subject` (an article id or a lemma) already has a job of
 * `kind` waiting or being worked on, or one that failed for good lately.
 * Keeps the queue from handing out the same work twice.
 */
export function hasQueuedJob(kind: AiJobKindName, subject: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM "AiJob" j
    WHERE j."kind" = ${kind}::"AiJobKind"
      AND ${subject} = ANY(j."subjects")
      AND (j."status" IN ('PENDING', 'CLAIMED')
           OR (j."status" = 'FAILED' AND j."updatedAt" > ${NOW_UTC} - make_interval(hours => ${FAILED_JOB_COOLDOWN_HOURS}))))`;
}
