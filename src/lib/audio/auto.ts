import { after } from "next/server";
import { isAudioQueueEnabled } from "@/lib/audio/auth";
import { enqueueAudio } from "@/lib/audio/queue";

/**
 * Queues audio for a published article whose English text may have changed,
 * after the request has been answered. Never throws and never delays the
 * caller: missing audio must not stop an article from being published or
 * edited. Drafts are skipped; an admin queues those from the article page.
 */
export function queueAudio(articleIds: string | readonly string[]): void {
  if (!isAudioQueueEnabled()) return;
  const ids = typeof articleIds === "string" ? [articleIds] : [...articleIds];
  if (ids.length === 0) return;
  try {
    after(async () => {
      for (const id of ids) {
        try {
          await enqueueAudio(id, { publishedOnly: true });
        } catch (error) {
          console.error(`[audio] could not queue audio for ${id}:`, error);
        }
      }
    });
  } catch (error) {
    // Outside a request (scripts, tests) there is nothing to run after.
    console.warn("[audio] could not queue background work:", error instanceof Error ? error.message : error);
  }
}
