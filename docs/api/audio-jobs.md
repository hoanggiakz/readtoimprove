# Audio job queue (`/api/audio-jobs`)

The audio worker reads each article's English sentences aloud with Kokoro
(`scripts/audio`), uploads one MP3 per article to Cloudflare R2 and reports
when each sentence starts and ends, so the reader can highlight along:

```
article published or its English text edited → AUDIO job
→ worker claims it → Kokoro + ffmpeg → upload to R2 → report → site checks and saves
```

This queue is separate from Muse's (`/api/ai-jobs`, docs/api/ai-jobs.md): it
has its own secret, and each queue only ever sees its own jobs. Missing or
failed audio never blocks publishing or reading; the reader falls back to the
browser's voice.

## Turning it on (site operator)

1. Apply the migration `20261226090000_add_article_audio` (`prisma migrate deploy`).
2. On Vercel, set:
   - `AUDIO_WORKER_SECRET`: at least 32 random characters (`openssl rand -hex 32`),
     different from `CRON_SECRET` and `AI_WORKER_TOKEN`.
   - `R2_PUBLIC_URL`: the bucket's public address, `https://…`, no query string
     (a custom domain, or the bucket's `r2.dev` address).
3. Give the worker the same two values, plus its R2 upload keys.

Until both are set, no audio job is made, the admin panel hides the audio
line, and every endpoint answers 503.

## When jobs are made

- An article is published (admin form, status change, scheduled publishing).
- An English sentence of a published article is added, edited, deleted or
  moved. Editing only the Vietnamese translation, or a paragraph break, does
  not touch the audio.
- An admin presses "Tạo audio" in the article's study-data panel (drafts too).
- Each claim also queues published articles whose audio is missing or was made
  from other text (`scripts/queue-audio-backfill.ts` does the same by hand,
  with a limit).

Each job carries a **content hash**: SHA-256 of the script version, the voice
and the article's English sentences in order with their ids
(`src/lib/audio/content.ts`). Only the server computes it. An article never
has two open jobs for the same hash; a waiting job for older text is pointed
at the new text instead of adding another. Content whose job failed for good
is not queued again automatically until its text changes, an admin asks, or the
failed job is deleted after 14 days.

## Authentication

Every request: `Authorization: Bearer <AUDIO_WORKER_SECRET>`, body JSON.
Muse's `AI_WORKER_TOKEN` is refused here.

| Status | `error` | Meaning |
|---|---|---|
| 401 | `UNAUTHORIZED` | Missing or wrong secret |
| 503 | `QUEUE_NOT_CONFIGURED` | `AUDIO_WORKER_SECRET` missing or too weak on the server |
| 503 | `STORAGE_NOT_CONFIGURED` | `R2_PUBLIC_URL` missing or not a plain https URL |
| 413 | `BODY_TOO_LARGE` | Body over 512 KB |

## `POST /api/audio-jobs/claim`

Body: `{ "limit": 1 }` (1–5, default 1). Each job is held for 30 minutes.

```json
{
  "success": true,
  "leaseMinutes": 30,
  "jobs": [
    {
      "id": "cmy…",
      "kind": "audio",
      "leaseToken": "0f8e2a4c-…",
      "leaseExpiresAt": "2026-12-26T10:30:00.000Z",
      "attempt": 1,
      "articleId": "cmx…",
      "contentHash": "81c8b848…(64 hex)",
      "voice": "af_heart",
      "version": 1,
      "sentences": [{ "id": "cmx…", "en": "Credit grew 15.5%." }],
      "objectKey": "audio/cmx…/81c8b848….mp3",
      "audioUrl": "https://<R2_PUBLIC_URL>/audio/cmx…/81c8b848….mp3",
      "resultPath": "/api/audio-jobs/cmy…/result",
      "failPath": "/api/audio-jobs/cmy…/fail"
    }
  ]
}
```

An empty `jobs` list means nothing to do. Upload to exactly `objectKey`; a
key holds one content hash only, so an existing object at that key already
has the right content and must not be overwritten with anything else.

## `POST /api/audio-jobs/{id}/result`

```json
{
  "leaseToken": "0f8e2a4c-…",
  "contentHash": "<from the claim, unchanged>",
  "audioUrl": "<audioUrl from the claim>",
  "duration": 247.2,
  "timings": [{ "id": "<sentence id>", "start": 0, "end": 4.3 }]
}
```

Checks: the worker still holds the job; `contentHash` is the claim's;
`audioUrl` is exactly `R2_PUBLIC_URL/objectKey`; one timing per sentence with
the same ids in the same order; `0 ≤ start < end`; no overlap with the sentence
before; no `end` more than 1 s past `duration`.

| Status | `error` | Meaning |
|---|---|---|
| 200 | | `{ "success": true, "saved": true, "articleId": "…" }`; or `saved: false, discarded: true` when the article was deleted meanwhile |
| 404 | `NOT_FOUND` | No such audio job |
| 409 | `LEASE_LOST` | The claim ran out or the job is no longer yours |
| 409 | `STALE_CONTENT` | The English text changed after the claim. Nothing was saved, the job is closed and the new text is queued (`queued: true`). Do not retry; the uploaded file is simply never used |
| 422 | `INVALID_RESULT` | `issues: [{ path, message }]`; the job stays held, fix and send again |

## `POST /api/audio-jobs/{id}/fail`

Body: `{ "leaseToken": "…", "reason": "ffmpeg exited with 1" }`. The job waits
again (`willRetry: true`) until its third attempt, then fails for good.
