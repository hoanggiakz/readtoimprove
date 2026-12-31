import {
  ACTIVITY_COUNTERS,
  MAX_REPORT_ARTICLES,
  MAX_REPORT_COUNT,
  MAX_REPORT_SECONDS,
  type ActivityCounter,
  type ActivityReport,
} from "@/lib/activity/report";

/**
 * Gathers the signed-in user's reading time and learning actions in the
 * browser and sends them to POST /api/me/activity (ActivityReporter calls
 * sendActivity every minute and when the page is hidden). Nothing is kept
 * or sent for visitors who are not signed in.
 */

type State = "unknown" | "on" | "off";

let state: State = "unknown";
const counts = new Map<ActivityCounter, number>();
/** Milliseconds per article; whole seconds are sent, the rest waits for the next report. */
const readingMs = new Map<string, number>();

function clear() {
  counts.clear();
  readingMs.clear();
}

/** Signed in ("on") or not ("off"). Until the session is known, actions are kept in case it is "on". */
export function setActivityReporting(on: boolean) {
  state = on ? "on" : "off";
  if (!on) clear();
}

export function countActivity(name: ActivityCounter, by = 1) {
  if (state === "off" || !(by > 0)) return;
  counts.set(name, (counts.get(name) ?? 0) + by);
}

export function addReadingTime(articleId: string, ms: number) {
  if (state === "off" || !(ms > 0)) return;
  readingMs.set(articleId, (readingMs.get(articleId) ?? 0) + ms);
}

/** What has been gathered, within the server's limits, and forgets it; null when there is nothing. */
export function takeReport(): ActivityReport | null {
  const reading: ActivityReport["reading"] = [];
  const entries = [...readingMs.entries()].sort((a, b) => b[1] - a[1]);
  for (const [articleId, ms] of entries) {
    const seconds = Math.floor(ms / 1000);
    if (seconds < 1) continue;
    if (reading.length >= MAX_REPORT_ARTICLES) {
      readingMs.delete(articleId);
      continue;
    }
    reading.push({ articleId, seconds: Math.min(seconds, MAX_REPORT_SECONDS) });
    readingMs.set(articleId, ms - seconds * 1000);
  }

  const reportCounts: ActivityReport["counts"] = {};
  for (const name of ACTIVITY_COUNTERS) {
    const n = Math.min(counts.get(name) ?? 0, MAX_REPORT_COUNT);
    if (n > 0) reportCounts[name] = n;
  }
  if (reportCounts.dictationCorrect) {
    reportCounts.dictationCorrect = Math.min(reportCounts.dictationCorrect, reportCounts.dictationChecks ?? 0) || undefined;
  }
  if (reportCounts.quizCorrect) {
    reportCounts.quizCorrect = Math.min(reportCounts.quizCorrect, reportCounts.quizAnswers ?? 0) || undefined;
  }
  counts.clear();

  if (reading.length === 0 && Object.values(reportCounts).every((n) => !n)) return null;
  return { reading, counts: reportCounts };
}

function giveBack(report: ActivityReport) {
  for (const r of report.reading) addReadingTime(r.articleId, r.seconds * 1000);
  for (const name of ACTIVITY_COUNTERS) countActivity(name, report.counts[name] ?? 0);
}

const ENDPOINT = "/api/me/activity";

/** Hands the report to the browser to deliver after the page is gone; false when it cannot. */
function beacon(body: string): boolean {
  if (typeof navigator === "undefined" || typeof navigator.sendBeacon !== "function") return false;
  try {
    // A string body goes as text/plain; the route accepts that only with this site's Origin header.
    return navigator.sendBeacon(ENDPOINT, body);
  } catch {
    return false;
  }
}

/**
 * Sends what has been gathered. A report that could not reach the server is
 * kept for the next one. With `leaving` (the page is being hidden or closed)
 * it goes as a beacon, which the browser delivers even while the page
 * unloads; its answer cannot be read, so a lost beacon is not retried.
 */
export function sendActivity({ leaving = false }: { leaving?: boolean } = {}): void {
  if (state !== "on") return;
  const report = takeReport();
  if (!report) return;
  const body = JSON.stringify(report);
  if (leaving && beacon(body)) return;
  fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    credentials: "same-origin",
    // Lets the report finish if the page closes meanwhile.
    keepalive: true,
  })
    .then((res) => {
      if (res.status >= 500 || res.status === 429) giveBack(report);
    })
    .catch(() => giveBack(report));
}

/** For tests only. */
export function resetActivityForTests() {
  state = "unknown";
  clear();
}
