import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");

  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        // The admin console is deliberately not listed: robots.txt is public,
        // so naming it here would advertise its path. Non-admins get a 404
        // from the proxy (src/proxy.ts) and admin pages send `noindex` themselves.
        disallow: ["/api/*", "/me/*", "/me", "/word-bank/*", "/word-bank"],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
