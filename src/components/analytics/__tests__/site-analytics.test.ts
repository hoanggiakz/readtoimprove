import { describe, it, expect } from "vitest";
import { stripQuery } from "@/components/analytics/site-analytics";

describe("stripQuery", () => {
  it("removes search terms and hashes before a page view is sent", () => {
    expect(stripQuery({ type: "pageview", url: "https://example.com/articles?q=my+secret&level=B1#top" })).toEqual({
      type: "pageview",
      url: "https://example.com/articles",
    });
  });

  it("leaves a plain address alone", () => {
    expect(stripQuery({ type: "pageview", url: "https://example.com/articles/johor" }).url).toBe(
      "https://example.com/articles/johor"
    );
  });
});
