/**
 * Queues audio for published articles that have none yet, or whose audio was
 * made from English text that has changed since, newest first.
 *
 *   npx tsx scripts/queue-audio-backfill.ts --dry-run          # list only
 *   npx tsx scripts/queue-audio-backfill.ts --limit 5          # queue 5
 *
 * --limit defaults to 5 and may be at most 50 per run. Articles with an audio
 * job waiting or running, or whose current text already failed for good, are
 * skipped. Safe to run again. Each job is a few minutes of the audio worker's
 * time; the worker picks them up at its next run.
 */
import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import { queueMissingAudio } from "../src/lib/audio/queue";

const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 50;

function readArgs(argv: string[]): { limit: number; dryRun: boolean } {
  let limit = DEFAULT_LIMIT;
  let dryRun = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--limit" || arg.startsWith("--limit=")) {
      const value = arg.includes("=") ? arg.split("=")[1] : argv[++i];
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) throw new Error(`--limit must be a whole number from 1 to ${MAX_LIMIT}.`);
      limit = n;
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return { limit, dryRun };
}

async function main() {
  const { limit, dryRun } = readArgs(process.argv.slice(2));
  const found = await queueMissingAudio(limit, { dryRun });
  const articles = await prisma.article.findMany({
    where: { id: { in: found.map((a) => a.id) } },
    select: { id: true, slug: true, audioHash: true },
  });
  const byId = new Map(articles.map((a) => [a.id, a]));
  for (const { id, hash } of found) {
    const article = byId.get(id);
    console.log(`${dryRun ? "would queue" : "queued"}  ${article?.slug ?? id}  ${article?.audioHash ? "(text changed)" : "(no audio)"}  ${hash.slice(0, 12)}`);
  }
  console.log(`${found.length} article(s) ${dryRun ? "would be queued (dry run, nothing written)" : "queued"}.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
