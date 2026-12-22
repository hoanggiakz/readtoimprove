import { revalidatePath } from "next/cache";

/**
 * Public pages (home, article lists, articles, categories, sitemap) are cached
 * and rebuilt at most every 10 minutes (`export const revalidate = 600` in
 * each page: Next.js needs a literal there). Anything an admin changes that
 * readers can see calls this, so the change shows up at once instead.
 *
 * Revalidating the root layout covers every page under it; content changes
 * are rare, so rebuilding them all is cheaper than tracking each page.
 */
export function revalidatePublicContent(): void {
  try {
    revalidatePath("/", "layout");
  } catch {
    // Outside a Next.js request (unit tests, scripts) there is no cache to clear.
  }
}
