import { describe, it, expect } from "vitest";
import { getExternalVideoUrl, getYouTubeEmbedUrl, parseYouTubeUrl } from "@/lib/youtube";

const ID = "dQw4w9WgXcQ";

describe("parseYouTubeUrl", () => {
  it.each([
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?app=desktop&v=${ID}&list=PL123`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}?si=abc`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/live/${ID}`,
    `  https://youtu.be/${ID}  `,
  ])("TC-YT-01: reads the video ID from %s", (url) => {
    expect(parseYouTubeUrl(url)).toEqual({ id: ID, startSeconds: 0 });
  });

  it.each([
    null,
    undefined,
    "",
    "not a url",
    `https://youtube.com.evil.example/watch?v=${ID}`,
    `https://evil.example/embed/${ID}`,
    `javascript:alert(1)//youtube.com/watch?v=${ID}`,
    "https://www.youtube.com/watch?v=short",
    `https://www.youtube.com/watch?v=${ID}"onload=`,
    "https://www.youtube.com/@TEDEd",
    "https://www.youtube.com/playlist?list=PL123",
    "https://vimeo.com/123456",
  ])("TC-YT-02: rejects %s", (url) => {
    expect(parseYouTubeUrl(url)).toBeNull();
  });

  it.each([
    ["t=90", 90],
    ["t=90s", 90],
    ["t=1m30s", 90],
    ["t=1h2m3s", 3723],
    ["start=45", 45],
    ["t=abc", 0],
    ["t=", 0],
  ])("TC-YT-03: %s starts at %i seconds", (query, seconds) => {
    expect(parseYouTubeUrl(`https://youtu.be/${ID}?${query}`)?.startSeconds).toBe(seconds);
  });
});

describe("getYouTubeEmbedUrl", () => {
  it("TC-YT-04: uses the privacy-enhanced host and keeps the start time", () => {
    expect(getYouTubeEmbedUrl({ id: ID, startSeconds: 0 })).toBe(`https://www.youtube-nocookie.com/embed/${ID}?rel=0`);
    expect(getYouTubeEmbedUrl({ id: ID, startSeconds: 90 })).toBe(
      `https://www.youtube-nocookie.com/embed/${ID}?rel=0&start=90`
    );
  });
});

describe("getExternalVideoUrl", () => {
  it("TC-YT-05: only passes web addresses through", () => {
    expect(getExternalVideoUrl("https://vimeo.com/123456")).toBe("https://vimeo.com/123456");
    expect(getExternalVideoUrl("javascript:alert(1)")).toBeNull();
    expect(getExternalVideoUrl(null)).toBeNull();
  });
});
