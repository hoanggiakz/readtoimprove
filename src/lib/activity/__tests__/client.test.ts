import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  addReadingTime,
  countActivity,
  resetActivityForTests,
  sendActivity,
  setActivityReporting,
  takeReport,
} from "@/lib/activity/client";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("activity buffer", () => {
  beforeEach(() => resetActivityForTests());

  it("keeps actions taken before the session is known", () => {
    countActivity("wordLookups");
    addReadingTime("articleaaaa1", 3_000);
    setActivityReporting(true);
    expect(takeReport()).toEqual({ reading: [{ articleId: "articleaaaa1", seconds: 3 }], counts: { wordLookups: 1 } });
  });

  it("forgets everything and keeps nothing for visitors who are not signed in", () => {
    countActivity("wordLookups");
    setActivityReporting(false);
    countActivity("readAloudPlays");
    addReadingTime("articleaaaa1", 5_000);
    expect(takeReport()).toBeNull();
  });

  it("sends whole seconds and carries the rest to the next report", () => {
    setActivityReporting(true);
    addReadingTime("articleaaaa1", 2_500);
    expect(takeReport()?.reading).toEqual([{ articleId: "articleaaaa1", seconds: 2 }]);
    addReadingTime("articleaaaa1", 600);
    expect(takeReport()?.reading).toEqual([{ articleId: "articleaaaa1", seconds: 1 }]);
    expect(takeReport()).toBeNull();
  });

  it("stays within the server's limits", () => {
    setActivityReporting(true);
    for (let i = 0; i < 25; i++) addReadingTime(`article${String(i).padStart(5, "0")}`, (i + 1) * 1_000);
    addReadingTime("articlelong1", 20 * 60_000);
    countActivity("wordLookups", 600);
    countActivity("dictationChecks", 2);
    countActivity("dictationCorrect", 3);
    countActivity("quizAnswers", 4);
    countActivity("quizCorrect", 6);

    const report = takeReport()!;
    expect(report.reading).toHaveLength(20);
    expect(report.reading[0]).toEqual({ articleId: "articlelong1", seconds: 900 });
    expect(report.counts).toEqual({ wordLookups: 500, dictationChecks: 2, dictationCorrect: 2, quizAnswers: 4, quizCorrect: 4 });
  });

  it("ignores zero and negative amounts", () => {
    setActivityReporting(true);
    countActivity("wordLookups", 0);
    countActivity("wordLookups", -3);
    addReadingTime("articleaaaa1", -1_000);
    expect(takeReport()).toBeNull();
  });
});

describe("sendActivity", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    resetActivityForTests();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends nothing until the user is known to be signed in", () => {
    countActivity("wordLookups");
    sendActivity();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts the report as JSON that survives the page closing", async () => {
    fetchMock.mockResolvedValue({ status: 204 });
    setActivityReporting(true);
    countActivity("wordPageViews", 2);
    sendActivity();
    await flush();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/me/activity");
    expect(init).toMatchObject({ method: "POST", keepalive: true, credentials: "same-origin" });
    expect(JSON.parse(init.body)).toEqual({ reading: [], counts: { wordPageViews: 2 } });
    expect(takeReport()).toBeNull();
  });

  it("keeps a report the server could not take", async () => {
    setActivityReporting(true);
    fetchMock.mockResolvedValueOnce({ status: 503 });
    countActivity("readAloudPlays");
    addReadingTime("articleaaaa1", 4_000);
    sendActivity();
    await flush();
    expect(takeReport()).toEqual({ reading: [{ articleId: "articleaaaa1", seconds: 4 }], counts: { readAloudPlays: 1 } });

    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    countActivity("shadowingRecordings");
    sendActivity();
    await flush();
    expect(takeReport()?.counts).toEqual({ shadowingRecordings: 1 });
  });

  it("drops a report the server refused as invalid", async () => {
    setActivityReporting(true);
    fetchMock.mockResolvedValue({ status: 400 });
    countActivity("wordLookups");
    sendActivity();
    await flush();
    expect(takeReport()).toBeNull();
  });

  it("sends a beacon when the page is leaving", () => {
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal("navigator", { sendBeacon });
    setActivityReporting(true);
    addReadingTime("articleaaaa1", 7_000);
    sendActivity({ leaving: true });

    expect(sendBeacon).toHaveBeenCalledWith("/api/me/activity", JSON.stringify({ reading: [{ articleId: "articleaaaa1", seconds: 7 }], counts: {} }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(takeReport()).toBeNull();
  });

  it("falls back to fetch when the browser refuses the beacon", async () => {
    vi.stubGlobal("navigator", { sendBeacon: vi.fn(() => false) });
    fetchMock.mockResolvedValue({ status: 204 });
    setActivityReporting(true);
    countActivity("wordLookups");
    sendActivity({ leaving: true });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("uses fetch, not a beacon, while the page stays open", async () => {
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal("navigator", { sendBeacon });
    fetchMock.mockResolvedValue({ status: 204 });
    setActivityReporting(true);
    countActivity("wordLookups");
    sendActivity();
    await flush();
    expect(sendBeacon).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not call the server when there is nothing to say", () => {
    setActivityReporting(true);
    sendActivity();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
