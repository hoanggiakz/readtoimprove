/**
 * Hosts whose images go through Next.js image optimization (/_next/image).
 *
 * The optimizer fetches and resizes any image it is allowed to, and the Vercel
 * Hobby plan includes 5,000 transformations a month. Allowing every host
 * turned /_next/image into an open proxy: anyone could spend that quota with
 * random URLs and break new thumbnails until the next month. Images from other
 * hosts are shown as they are, straight from their own server.
 *
 * next.config.ts builds `images.remotePatterns` from these lists, so the two
 * cannot disagree. Add a host here when many articles use it.
 */

/** Exact hostnames. */
export const OPTIMIZED_IMAGE_HOSTS = ["images.unsplash.com"] as const;

/** Domains whose subdomains are allowed (not the bare domain itself). */
export const OPTIMIZED_IMAGE_DOMAINS = [
  "vnecdn.net", // VnExpress: vcdn1-english.vnecdn.net, i1-vnexpress.vnecdn.net, ...
  "vnncdn.net", // VietNamNet: static-images.vnncdn.net
] as const;

/** True when `src` may be passed to the optimizer: a local path or an allowed https host. */
export function canOptimizeImage(src: string | null | undefined): boolean {
  if (!src) return false;
  if (src.startsWith("/") && !src.startsWith("//")) return true;

  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password) return false;

  const host = url.hostname.toLowerCase();
  if ((OPTIMIZED_IMAGE_HOSTS as readonly string[]).includes(host)) return true;
  return OPTIMIZED_IMAGE_DOMAINS.some((domain) => host.endsWith(`.${domain}`));
}
