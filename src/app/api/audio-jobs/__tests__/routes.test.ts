// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const { mockAudio } = vi.hoisted(() => ({
  mockAudio: {
    claimAudioJobs: vi.fn(),
    submitAudioResult: vi.fn(),
    failAudioJob: vi.fn(),
  },
}));
vi.mock("@/lib/audio/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audio/queue")>()),
  ...mockAudio,
}));

import { POST as claim } from "@/app/api/audio-jobs/claim/route";
import { POST as result } from "@/app/api/audio-jobs/[id]/result/route";
import { POST as fail } from "@/app/api/audio-jobs/[id]/fail/route";

const SECRET = "a".repeat(24) + "-audio-worker-secret";
const MUSE_TOKEN = "w".repeat(24) + "-ai-worker-token-test";
const LEASE = "0f8e2a4c-1b3d-4e5f-8a9b-0c1d2e3f4a5b";
const JOB = "job0000000001";

function post(path: string, body: unknown, auth: string | null = `Bearer ${SECRET}`) {
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const params = (id = JOB) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AUDIO_WORKER_SECRET", SECRET);
  vi.stubEnv("AI_WORKER_TOKEN", MUSE_TOKEN);
  vi.stubEnv("CRON_SECRET", "c".repeat(40));
  vi.stubEnv("R2_PUBLIC_URL", "https://audio.example.com");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  mockAudio.claimAudioJobs.mockResolvedValue([]);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("audio worker authentication", () => {
  it.each([
    ["missing", ""],
    ["too short", "short"],
    ["the same as CRON_SECRET", "c".repeat(40)],
    ["the same as Muse's AI_WORKER_TOKEN", MUSE_TOKEN],
  ])("opens nothing when AUDIO_WORKER_SECRET is %s", async (_label, secret) => {
    vi.stubEnv("AUDIO_WORKER_SECRET", secret);
    const res = await claim(post("/api/audio-jobs/claim", {}, `Bearer ${secret}`));
    expect(res.status).toBe(503);
    expect(mockAudio.claimAudioJobs).not.toHaveBeenCalled();
  });

  it.each([null, "Bearer wrong", `Bearer ${SECRET}x`, SECRET, `Bearer ${MUSE_TOKEN}`, `Bearer ${"c".repeat(40)}`])(
    "rejects the header %j, Muse's token included",
    async (auth) => {
      const res = await claim(post("/api/audio-jobs/claim", {}, auth));
      expect(res.status).toBe(401);
      expect(mockAudio.claimAudioJobs).not.toHaveBeenCalled();
    }
  );

  it.each(["", "http://audio.example.com", "not a url", "https://audio.example.com/?x=1"])(
    "answers 503 when R2_PUBLIC_URL is %j",
    async (url) => {
      vi.stubEnv("R2_PUBLIC_URL", url);
      const res = await claim(post("/api/audio-jobs/claim", {}));
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ error: "STORAGE_NOT_CONFIGURED" });
    }
  );

  it("does not depend on STUDY_DATA_AI", async () => {
    vi.stubEnv("STUDY_DATA_AI", "meta");
    expect((await claim(post("/api/audio-jobs/claim", {}))).status).toBe(200);
  });
});

describe("POST /api/audio-jobs/claim", () => {
  it("claims one job by default and is never cached", async () => {
    const res = await claim(post("/api/audio-jobs/claim", ""));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(mockAudio.claimAudioJobs).toHaveBeenCalledWith({ limit: 1 });
    expect(await res.json()).toMatchObject({ success: true, leaseMinutes: 30, jobs: [] });
  });

  it.each([{ limit: 0 }, { limit: 6 }, { limit: "2" }, "[1]"])("rejects the body %j", async (body) => {
    const res = await claim(post("/api/audio-jobs/claim", body));
    expect(res.status).toBe(400);
    expect(mockAudio.claimAudioJobs).not.toHaveBeenCalled();
  });
});

describe("POST /api/audio-jobs/{id}/result", () => {
  const body = { leaseToken: LEASE, contentHash: "a".repeat(64), audioUrl: "https://audio.example.com/x.mp3", duration: 9, timings: [] };

  it("needs the lease token and a well-formed job id", async () => {
    expect((await result(post(`/api/audio-jobs/${JOB}/result`, { contentHash: "x" }), params())).status).toBe(400);
    expect((await result(post("/api/audio-jobs/x/result", body), params("../x"))).status).toBe(404);
    expect(mockAudio.submitAudioResult).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: "not_found" }, 404, "NOT_FOUND"],
    [{ status: "lease_lost" }, 409, "LEASE_LOST"],
    [{ status: "stale", queued: true }, 409, "STALE_CONTENT"],
    [{ status: "invalid", issues: [{ path: "audioUrl", message: "x" }] }, 422, "INVALID_RESULT"],
  ])("answers %j with %i", async (outcome, status, error) => {
    mockAudio.submitAudioResult.mockResolvedValueOnce(outcome);
    const res = await result(post(`/api/audio-jobs/${JOB}/result`, body), params());
    expect(res.status).toBe(status);
    expect(await res.json()).toMatchObject({ success: false, error });
  });

  it("passes the whole report on and confirms a save", async () => {
    mockAudio.submitAudioResult.mockResolvedValueOnce({ status: "done", articleId: "article0001", duration: 9 });
    const res = await result(post(`/api/audio-jobs/${JOB}/result`, body), params());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, saved: true, articleId: "article0001" });
    expect(mockAudio.submitAudioResult).toHaveBeenCalledWith({ id: JOB, leaseToken: LEASE, body });
  });
});

describe("POST /api/audio-jobs/{id}/fail", () => {
  it("gives the job back and says whether it will be tried again", async () => {
    mockAudio.failAudioJob.mockResolvedValueOnce({ status: "released", willRetry: true });
    const res = await fail(post(`/api/audio-jobs/${JOB}/fail`, { leaseToken: LEASE, reason: "ffmpeg crashed" }), params());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, willRetry: true });
    expect(mockAudio.failAudioJob).toHaveBeenCalledWith({ id: JOB, leaseToken: LEASE, reason: "ffmpeg crashed" });
  });

  it("answers 404 for a job that is not an audio job", async () => {
    mockAudio.failAudioJob.mockResolvedValueOnce({ status: "not_found" });
    expect((await fail(post(`/api/audio-jobs/${JOB}/fail`, { leaseToken: LEASE }), params())).status).toBe(404);
  });
});
