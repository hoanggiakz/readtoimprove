/**
 * Reads a news article from a link for the AI generator: downloads the page
 * and pulls out its text, title, source name, publish date and lead image.
 *
 * The link comes from an admin, but the server makes the request, so it must
 * never reach the server's own network: only public http(s) addresses on the
 * default ports are allowed, and every address a host name resolves to is
 * checked at connect time (also after each redirect), which also stops DNS
 * rebinding.
 */
import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";
import zlib from "node:zlib";
import type { Readable } from "node:stream";
import { parseHTML } from "linkedom";
import { Readability } from "@mozilla/readability";
import { stripTrackingParams } from "@/lib/url-utils";

export const MIN_SOURCE_CHARS = 300;
export const MAX_SOURCE_CHARS = 40_000;
const MAX_PAGE_BYTES = 3 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 4;
const USER_AGENT = "Mozilla/5.0 (compatible; ArticleFetcher/1.0)";

export class SourceFetchError extends Error {}

export interface SourceArticle {
  /** Address of the page after redirects. */
  url: string;
  title: string | null;
  sourceName: string;
  /** ISO date-time, or null when the page does not say. */
  publishedAt: string | null;
  /** https address of the lead image, or null. */
  imageUrl: string | null;
  /** Article body, paragraphs separated by blank lines. */
  text: string;
}

// ---------------------------------------------------------------------------
// Address checks
// ---------------------------------------------------------------------------

const blocked = new net.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local, cloud metadata
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast
] as const) {
  blocked.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  // IPv4-mapped addresses (::ffff:a.b.c.d) need no rule: BlockList checks
  // them against the IPv4 rules above. A rule for ::ffff:0:0/96 would block
  // every IPv4 address, because BlockList maps those the other way too.
  ["::", 127], // unspecified and loopback
  ["64:ff9b::", 96], // NAT64, can embed a private IPv4 address
  ["100::", 64], // discard
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4, can embed a private IPv4 address
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["ff00::", 8], // multicast
] as const) {
  blocked.addSubnet(network, prefix, "ipv6");
}

/** True when an IP address is on the public internet. */
export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6) return !blocked.check(address, "ipv6");
  return false;
}

const BLOCKED_ADDRESS_MESSAGE = "Link này trỏ tới địa chỉ nội bộ nên không được phép tải.";

/** Parses and checks a link before any request is made. */
export function checkSourceUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new SourceFetchError("Link bài gốc không hợp lệ.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new SourceFetchError("Chỉ hỗ trợ link http:// hoặc https://.");
  }
  if (url.username || url.password) {
    throw new SourceFetchError("Link không được chứa tên đăng nhập hoặc mật khẩu.");
  }
  if (url.port) {
    throw new SourceFetchError("Link không được chỉ định cổng riêng.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new SourceFetchError(BLOCKED_ADDRESS_MESSAGE);
  }
  // Connecting to an IP literal skips the lookup below, so check it here.
  if (net.isIP(host) && !isPublicAddress(host)) {
    throw new SourceFetchError(BLOCKED_ADDRESS_MESSAGE);
  }
  return url;
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | dns.LookupAddress[],
  family?: number
) => void;

/** dns.lookup that refuses host names resolving to a non-public address. */
function publicOnlyLookup(hostname: string, options: dns.LookupOptions, callback: LookupCallback) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    const list = addresses as dns.LookupAddress[];
    if (list.length === 0 || list.some((a) => !isPublicAddress(a.address))) {
      return callback(new SourceFetchError(BLOCKED_ADDRESS_MESSAGE), []);
    }
    if (options.all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
}

// ---------------------------------------------------------------------------
// Download
// ---------------------------------------------------------------------------

interface Page {
  url: string;
  html: string;
}

function charsetOf(contentType: string, head: Buffer): string {
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  const fromMeta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head.toString("latin1"))?.[1];
  const charset = (fromHeader || fromMeta || "utf-8").toLowerCase();
  try {
    new TextDecoder(charset);
    return charset;
  } catch {
    return "utf-8";
  }
}

function decompress(res: http.IncomingMessage): Readable {
  switch ((res.headers["content-encoding"] || "").toLowerCase()) {
    case "gzip":
    case "x-gzip":
      return res.pipe(zlib.createGunzip());
    case "deflate":
      return res.pipe(zlib.createInflate());
    case "br":
      return res.pipe(zlib.createBrotliDecompress());
    default:
      return res;
  }
}

function requestOnce(url: URL, signal: AbortSignal): Promise<{ status: number; location?: string; page?: Page }> {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    const req = transport.get(
      url,
      {
        lookup: publicOnlyLookup as unknown as typeof dns.lookup,
        signal,
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
          "accept-language": "en,vi;q=0.8",
          "accept-encoding": "gzip, deflate, br",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          return resolve({ status, location: res.headers.location });
        }
        if (status !== 200) {
          res.resume();
          return resolve({ status });
        }
        const contentType = res.headers["content-type"] || "";
        if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
          res.resume();
          return reject(new SourceFetchError("Link này không phải một trang web (HTML)."));
        }

        const body = decompress(res);
        const chunks: Buffer[] = [];
        let size = 0;
        body.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_PAGE_BYTES) {
            body.destroy();
            res.destroy();
            reject(new SourceFetchError("Trang quá lớn để đọc (trên 3 MB)."));
            return;
          }
          chunks.push(chunk);
        });
        body.on("error", reject);
        body.on("end", () => {
          const buffer = Buffer.concat(chunks);
          const html = new TextDecoder(charsetOf(contentType, buffer.subarray(0, 2048))).decode(buffer);
          resolve({ status, page: { url: url.toString(), html } });
        });
      }
    );
    req.on("error", reject);
  });
}

/** Downloads a page, following up to MAX_REDIRECTS redirects that pass the same checks. */
export async function downloadPage(rawUrl: string): Promise<Page> {
  let url = checkSourceUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const result = await requestOnce(url, controller.signal);
      if (result.page) return result.page;
      if (result.location) {
        url = checkSourceUrl(new URL(result.location, url).toString());
        continue;
      }
      if (result.status === 401 || result.status === 403) {
        throw new SourceFetchError(`Trang gốc từ chối truy cập tự động (mã ${result.status}). Hãy dán nội dung bài thủ công.`);
      }
      if (result.status === 404 || result.status === 410) {
        throw new SourceFetchError("Không tìm thấy bài ở link này (mã 404). Hãy kiểm tra lại link.");
      }
      throw new SourceFetchError(`Trang gốc trả về lỗi ${result.status}. Hãy thử lại hoặc dán nội dung bài thủ công.`);
    }
    throw new SourceFetchError("Link chuyển hướng quá nhiều lần.");
  } catch (error) {
    if (error instanceof SourceFetchError) throw error;
    if (controller.signal.aborted) {
      throw new SourceFetchError("Trang gốc phản hồi quá chậm (quá 15 giây). Hãy thử lại hoặc dán nội dung bài thủ công.");
    }
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
      throw new SourceFetchError("Không tìm thấy tên miền của link này.");
    }
    throw new SourceFetchError("Không tải được trang gốc. Hãy thử lại hoặc dán nội dung bài thủ công.");
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

const BLOCK_SELECTOR = "p, h1, h2, h3, h4, h5, h6, li, blockquote, pre";
const squash = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();

/** Article body as paragraphs separated by blank lines. */
function blocksToText(contentHtml: string): string {
  const { document } = parseHTML(`<!doctype html><html><body>${contentHtml}</body></html>`);
  const blocks: string[] = [];
  for (const el of document.querySelectorAll(BLOCK_SELECTOR)) {
    // A block inside another block (a <p> in an <li>) is part of the outer one.
    if (el.parentElement?.closest(BLOCK_SELECTOR)) continue;
    const text = squash(el.textContent);
    if (text) blocks.push(text);
  }
  return blocks.join("\n\n");
}

/** Cuts the text at the last paragraph break that fits. */
function clipText(text: string): string {
  if (text.length <= MAX_SOURCE_CHARS) return text;
  const cut = text.lastIndexOf("\n\n", MAX_SOURCE_CHARS);
  return (cut > MIN_SOURCE_CHARS ? text.slice(0, cut) : text.slice(0, MAX_SOURCE_CHARS)).trim();
}

function toIsoDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value.trim());
  const time = date.getTime();
  if (Number.isNaN(time)) return null;
  // Ignore nonsense dates and anything more than a day in the future.
  if (time < Date.UTC(1990, 0, 1) || time > Date.now() + 24 * 60 * 60 * 1000) return null;
  return date.toISOString();
}

function toImageUrl(value: string | null | undefined, pageUrl: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim(), pageUrl);
    if (url.protocol === "http:") url.protocol = "https:";
    if (url.protocol !== "https:") return null;
    const href = url.toString();
    return href.length <= 500 ? href : null;
  } catch {
    return null;
  }
}

/** "VnExpress International – Latest news..." becomes "VnExpress International". */
function shortSiteName(value: string | null | undefined): string | null {
  const name = squash(value).split(/\s+[|–—-]\s+/)[0]?.trim();
  return name && name.length >= 2 ? name.slice(0, 100) : null;
}

/** Pulls the article out of a downloaded page. Throws when there is too little text. */
export function extractSourceArticle(html: string, pageUrl: string): SourceArticle {
  const { pathname, hostname } = new URL(pageUrl);
  // Many sites answer a missing article with a redirect to a "404" page or
  // to the home page, both with status 200.
  if (/(^|[/._-])(404|not-?found)([/._-]|$)/i.test(pathname)) {
    throw new SourceFetchError("Không tìm thấy bài ở link này (trang gốc báo 404). Hãy kiểm tra lại link.");
  }
  if (pathname === "/" || pathname === "") {
    throw new SourceFetchError("Đây là trang chủ, không phải một bài viết. Hãy dán link của một bài cụ thể.");
  }

  const { document } = parseHTML(html);
  const meta = (selector: string) => document.querySelector(selector)?.getAttribute("content")?.trim() || null;

  // Read the meta tags first: Readability changes the document as it works.
  const image =
    meta('meta[property="og:image:secure_url"]') ??
    meta('meta[property="og:image"]') ??
    meta('meta[name="twitter:image"]') ??
    meta('meta[name="twitter:image:src"]');
  const metaSite = meta('meta[property="og:site_name"]') ?? meta('meta[name="application-name"]');
  const metaTitle = meta('meta[property="og:title"]') ?? squash(document.querySelector("title")?.textContent);
  const metaPublished =
    meta('meta[property="article:published_time"]') ??
    meta('meta[itemprop="datePublished"]') ??
    document.querySelector("time[datetime]")?.getAttribute("datetime") ??
    null;

  const article = new Readability(document as unknown as Document).parse();

  let text = article?.content ? blocksToText(article.content) : "";
  if (text.length < MIN_SOURCE_CHARS) {
    text = (article?.textContent ?? "").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n\n").trim();
  }
  if (text.length < MIN_SOURCE_CHARS) {
    throw new SourceFetchError(
      "Không trích được nội dung bài từ link này (trang có thể cần đăng nhập hoặc chặn đọc tự động). Hãy dán toàn văn bài vào ô Nội dung bài gốc."
    );
  }

  const host = hostname.replace(/^www\./, "");
  return {
    url: pageUrl,
    title: squash(article?.title) || metaTitle || null,
    sourceName: shortSiteName(article?.siteName) ?? shortSiteName(metaSite) ?? host,
    publishedAt: toIsoDate(article?.publishedTime) ?? toIsoDate(metaPublished),
    imageUrl: toImageUrl(image, pageUrl),
    text: clipText(text),
  };
}

/** Downloads a news article and extracts it. */
export async function fetchSourceArticle(rawUrl: string): Promise<SourceArticle> {
  const page = await downloadPage(rawUrl);
  // A redirect may add tracking parameters of its own.
  return extractSourceArticle(page.html, stripTrackingParams(page.url));
}
