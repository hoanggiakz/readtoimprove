// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  MAX_SOURCE_CHARS,
  SourceFetchError,
  checkSourceUrl,
  downloadPage,
  extractSourceArticle,
  isPublicAddress,
} from "@/lib/source-article";

const PARAGRAPH =
  "Shopping centers and retail outlets in the city are seeing a boost in business from holiday shoppers who cross the border for festive gifts.";

function page({
  head = "",
  body = Array.from({ length: 6 }, (_, i) => `<p>${PARAGRAPH} Paragraph ${i + 1}.</p>`).join("\n"),
} = {}) {
  return `<!doctype html><html><head><title>Johor malls busy - Example News</title>${head}</head>
  <body><header><nav><a href="/">Home</a> <a href="/news">News</a></nav></header>
  <article><h1>Johor malls busy</h1>${body}</article>
  <footer>© Example News. All rights reserved.</footer></body></html>`;
}

describe("isPublicAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "198.18.0.1",
    "224.0.0.1",
    "::1",
    "::",
    "fd00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:10.0.0.1",
    "64:ff9b::a00:1",
    "not-an-ip",
  ])("blocks %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(["8.8.8.8", "104.20.23.154", "172.66.147.243", "2606:4700:10::ac42:93f3", "::ffff:8.8.8.8"])(
    "allows %s",
    (address) => {
      expect(isPublicAddress(address)).toBe(true);
    }
  );
});

describe("checkSourceUrl", () => {
  it("accepts an ordinary news link", () => {
    expect(checkSourceUrl(" https://e.vnexpress.net/news/a-123.html ").hostname).toBe("e.vnexpress.net");
  });

  it.each([
    ["not a url", /không hợp lệ/],
    ["ftp://example.com/a", /http/],
    ["file:///etc/passwd", /http/],
    ["https://user:pass@example.com/a", /mật khẩu/],
    ["https://example.com:8080/a", /cổng/],
    ["http://localhost/a", /nội bộ/],
    ["http://printer.local/a", /nội bộ/],
    ["http://127.0.0.1/a", /nội bộ/],
    ["http://169.254.169.254/latest/meta-data/", /nội bộ/],
    ["http://[::1]/a", /nội bộ/],
    ["http://[::ffff:7f00:1]/a", /nội bộ/],
  ])("rejects %s", (url, message) => {
    expect(() => checkSourceUrl(url)).toThrow(SourceFetchError);
    expect(() => checkSourceUrl(url)).toThrow(message);
  });

  it("refuses a private address before making any request", async () => {
    await expect(downloadPage("http://127.0.0.1/admin")).rejects.toThrow(/nội bộ/);
  });
});

describe("extractSourceArticle", () => {
  const url = "https://news.example.com/business/johor-malls-busy-123.html";

  it("returns the body as paragraphs with title, source, date and image", () => {
    const html = page({
      head: `<meta property="og:site_name" content="Example News – Latest news from Asia">
        <meta property="og:image" content="/images/johor.jpg">
        <meta property="article:published_time" content="2026-12-21T15:28:25+07:00">`,
    });

    const article = extractSourceArticle(html, url);

    expect(article.url).toBe(url);
    expect(article.sourceName).toBe("Example News");
    expect(article.publishedAt).toBe("2026-12-21T08:28:25.000Z");
    expect(article.imageUrl).toBe("https://news.example.com/images/johor.jpg");
    const paragraphs = article.text.split("\n\n");
    expect(paragraphs).toContain(`${PARAGRAPH} Paragraph 1.`);
    expect(paragraphs).toContain(`${PARAGRAPH} Paragraph 6.`);
    expect(article.text).not.toMatch(/All rights reserved|Home/);
  });

  it("upgrades an http image to https and falls back to the host name for the source", () => {
    const html = page({ head: `<meta property="og:image" content="http://cdn.example.com/a.jpg">` });

    const article = extractSourceArticle(html, "https://www.example.org/news/story-1");

    expect(article.imageUrl).toBe("https://cdn.example.com/a.jpg");
    expect(article.sourceName).toBe("example.org");
    expect(article.publishedAt).toBeNull();
  });

  it("does not repeat a paragraph nested in a list item", () => {
    const body =
      Array.from({ length: 4 }, (_, i) => `<p>${PARAGRAPH} Lead ${i}.</p>`).join("") +
      `<ul><li><p>${PARAGRAPH} Listed.</p></li></ul>`;

    const article = extractSourceArticle(page({ body }), url);

    expect(article.text.match(/Listed\./g)).toHaveLength(1);
  });

  it("ignores a publish date in the future", () => {
    const html = page({ head: `<meta property="article:published_time" content="2999-01-01T00:00:00Z">` });
    expect(extractSourceArticle(html, url).publishedAt).toBeNull();
  });

  it("cuts a very long article at a paragraph break", () => {
    const body = Array.from({ length: 400 }, (_, i) => `<p>${PARAGRAPH} Number ${i}.</p>`).join("");

    const article = extractSourceArticle(page({ body }), url);

    expect(article.text.length).toBeLessThanOrEqual(MAX_SOURCE_CHARS);
    expect(article.text.endsWith(".")).toBe(true);
  });

  it("says so when the page has too little text", () => {
    expect(() => extractSourceArticle(page({ body: "<p>Subscribe to read.</p>" }), url)).toThrow(/dán toàn văn/);
  });

  it("recognises a missing article that redirected to a 404 page", () => {
    expect(() => extractSourceArticle(page(), "https://e.vnexpress.net/404.html")).toThrow(/404/);
    expect(() => extractSourceArticle(page(), "https://example.com/page-not-found")).toThrow(/404/);
  });

  it("recognises a home page", () => {
    expect(() => extractSourceArticle(page(), "https://e.vnexpress.net/")).toThrow(/trang chủ/);
  });
});
