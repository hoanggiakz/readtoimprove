"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";

/**
 * Drops the query string and hash before a page view is sent, so search
 * terms and similar input never reach the analytics dashboard.
 */
export function stripQuery(event: BeforeSendEvent): BeforeSendEvent {
  const url = new URL(event.url);
  url.search = "";
  url.hash = "";
  return { ...event, url: url.toString() };
}

/**
 * Vercel Web Analytics: cookieless page views, sent to this site's own
 * /_vercel/insights endpoint. Rendered only in the public and sign-in
 * layouts, so the admin console is neither counted nor named in the bundle.
 * Does nothing until Analytics is enabled for the project on Vercel.
 */
export function SiteAnalytics() {
  return <Analytics beforeSend={stripQuery} />;
}
