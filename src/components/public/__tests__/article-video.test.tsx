import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";
import nextConfig from "../../../../next.config";
import { ArticleVideo } from "@/components/public/article-video";
import { VideoBadge } from "@/components/public/video-badge";
import { YOUTUBE_EMBED_ORIGIN } from "@/lib/youtube";

const YOUTUBE = "https://youtu.be/dQw4w9WgXcQ";

describe("ArticleVideo", () => {
  it("TC-VIDEO-01: embeds a YouTube video with a title", () => {
    render(<ArticleVideo videoUrl={YOUTUBE} title="Why we sleep" />);
    const frame = screen.getByTitle("Video: Why we sleep");
    expect(frame.getAttribute("src")).toMatch(new RegExp(`^${YOUTUBE_EMBED_ORIGIN}/embed/dQw4w9WgXcQ`));
  });

  it("TC-VIDEO-02: links to a video hosted elsewhere instead of embedding it", () => {
    const { container } = render(<ArticleVideo videoUrl="https://vimeo.com/1" title="Why we sleep" />);
    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.getByRole("link")).toHaveAttribute("href", "https://vimeo.com/1");
  });

  it.each([null, "", "javascript:alert(1)"])("TC-VIDEO-03: renders nothing for %s", (videoUrl) => {
    const { container } = render(<ArticleVideo videoUrl={videoUrl} title="Why we sleep" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("TC-VIDEO-04: the Content-Security-Policy allows the player's origin", async () => {
    const [{ headers }] = await nextConfig.headers!();
    const policy = headers.find((header) => header.key === "Content-Security-Policy")!.value;
    expect(policy.split("; ")).toContain(`frame-src ${YOUTUBE_EMBED_ORIGIN}`);
  });
});

describe("VideoBadge", () => {
  it("TC-VIDEO-05: marks only articles whose video plays on the page", () => {
    const { container, rerender } = render(<VideoBadge videoUrl={YOUTUBE} />);
    expect(screen.getByText(/Mp4/)).toBeInTheDocument();
    rerender(<VideoBadge videoUrl="https://vimeo.com/1" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<VideoBadge videoUrl={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
