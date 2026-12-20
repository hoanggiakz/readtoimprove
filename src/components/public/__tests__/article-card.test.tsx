import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import React from "react";
import type { PublicArticleSummary } from "@/lib/articles";
import { ArticleCard } from "@/components/public/article-card";

// next/image needs the Next runtime; a plain <img> keeps the onError path testable.
vi.mock("next/image", () => ({
  default: ({ fill: _fill, priority: _priority, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { fill?: boolean; priority?: boolean }) => (
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
    <img {...props} />
  ),
}));

function makeArticle(overrides: Partial<PublicArticleSummary> = {}): PublicArticleSummary {
  return {
    id: "a1",
    slug: "clean-energy",
    titleEn: "How Next-Generation Clean Energy Microgrids Are Transforming Urban Resilience",
    titleVi: "Cách các lưới điện cực nhỏ năng lượng sạch thế hệ mới",
    excerptEn:
      "Cities around the world are deploying localized renewable microgrids to maintain essential services during extreme weather and grid failures.",
    excerptVi: null,
    thumbnailUrl: "https://images.unsplash.com/photo-broken",
    cefrLevel: "B2",
    readingTimeMinutes: 3,
    publishedAt: new Date("2026-12-19T00:00:00Z"),
    sourceName: "ReadToImprove Education",
    categories: [],
    _count: { sentences: 4 },
    ...overrides,
  } as unknown as PublicArticleSummary;
}

describe("ArticleCard", () => {
  it("TC-CARD-01: the clamped excerpt is not stretched by flex-1", () => {
    render(<ArticleCard article={makeArticle()} />);

    const excerpt = screen.getByText(/Cities around the world/).closest("p");
    expect(excerpt).toHaveClass("line-clamp-2");
    // On the clamped element, flex-1 grows the box past two lines and shows the hidden text.
    expect(excerpt).not.toHaveClass("flex-1");
    expect(excerpt?.parentElement).toHaveClass("flex-1");
  });

  it("TC-CARD-02: a thumbnail that fails to load is replaced by the placeholder", () => {
    const { container } = render(<ArticleCard article={makeArticle()} />);

    const image = container.querySelector("img");
    expect(image).not.toBeNull();
    fireEvent.error(image!);

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".lucide-book-open")).not.toBeNull();
  });
});
