import type { NextConfig } from "next";
import bundleAnalyzer from "@next/bundle-analyzer";
import { OPTIMIZED_IMAGE_DOMAINS, OPTIMIZED_IMAGE_HOSTS } from "./src/lib/image-hosts";

const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
});

const securityHeaders = [
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      // Next.js needs eval only for development tooling (React Refresh, source maps).
      `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      // The shadowing page plays back the learner's own recording (a blob: URL).
      "media-src 'self' blob:",
      "connect-src 'self' https://*.upstash.io",
      // The YouTube player in listening lessons (src/lib/youtube.ts).
      "frame-src https://www.youtube-nocookie.com",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Permissions-Policy",
    // microphone=(self): the shadowing page records the learner; no embedded
    // frame from another site may use the microphone.
    value: "camera=(), microphone=(self), geolocation=(), browsing-topics=()",
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  images: {
    formats: ["image/avif", "image/webp"],
    // Only these hosts go through the optimizer; see src/lib/image-hosts.ts.
    remotePatterns: [
      ...OPTIMIZED_IMAGE_HOSTS.map((hostname) => ({ protocol: "https" as const, hostname })),
      ...OPTIMIZED_IMAGE_DOMAINS.map((domain) => ({ protocol: "https" as const, hostname: `**.${domain}` })),
    ],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

export default withBundleAnalyzer(nextConfig);
