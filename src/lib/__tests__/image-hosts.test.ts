import { describe, expect, it } from "vitest";
import { canOptimizeImage } from "../image-hosts";

describe("canOptimizeImage", () => {
  it.each([
    "https://static-images.vnncdn.net/vps_images_publish/000001/a.jpg",
    "https://vcdn1-english.vnecdn.net/2026/12/20/a.jpg?w=1200&h=0&q=100",
    "https://i1-vnexpress.vnecdn.net/x.jpg",
    "https://images.unsplash.com/photo-1?auto=format",
    "https://IMAGES.UNSPLASH.COM/photo-1",
    "/apple-icon.png",
  ])("allows %s", (src) => {
    expect(canOptimizeImage(src)).toBe(true);
  });

  it.each([
    "https://www.google.com/images/logo.png",
    "https://vnecdn.net/a.jpg", // bare domain
    "https://evilvnecdn.net/a.jpg", // suffix without the dot
    "https://vnecdn.net.evil.com/a.jpg",
    "https://unsplash.com.evil.com/a.jpg",
    "http://images.unsplash.com/photo-1", // not https
    "https://images.unsplash.com:8443/photo-1",
    "https://user:pass@images.unsplash.com/photo-1",
    "//images.unsplash.com/photo-1",
    "data:image/png;base64,AAAA",
    "not a url",
    "",
    null,
    undefined,
  ])("refuses %s", (src) => {
    expect(canOptimizeImage(src)).toBe(false);
  });
});
