// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const { mockQueue } = vi.hoisted(() => ({
  mockQueue: {
    claimJobs: vi.fn(),
    submitResult: vi.fn(),
    failJob: vi.fn(),
    queueStats: vi.fn(async () => ({ glossary: {}, lexeme: {} })),
  },
}));
vi.mock("@/lib/ai-jobs/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai-jobs/queue")>()),
  ...mockQueue,
}));

import { POST as claim } from "@/app/api/ai-jobs/claim/route";
import { POST as result } from "@/app/api/ai-jobs/[id]/result/route";
import { POST as fail } from "@/app/api/ai-jobs/[id]/fail/route";

const TOKEN = "w".repeat(24) + "-ai-worker-token-test";
const LEASE = "0f8e2a4c-1b3d-4e5f-8a9b-0c1d2e3f4a5b";
const JOB = "job0000000001";

function post(path: string, body: unknown, auth: string | null = `Bearer ${TOKEN}`) {
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const params = (id = JOB) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AI_WORKER_TOKEN", TOKEN);
  vi.stubEnv("CRON_SECRET", "c".repeat(40));
  vi.stubEnv("STUDY_DATA_AI", "queue");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  mockQueue.claimJobs.mockResolvedValue([]);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("worker authentication", () => {
  it.each([
    ["missing", ""],
    ["too short", "short"],
    ["the same as CRON_SECRET", "c".repeat(40)],
  ])("opens nothing when AI_WORKER_TOKEN is %s", async (_label, token) => {
    vi.stubEnv("AI_WORKER_TOKEN", token);
    const res = await claim(post("/api/ai-jobs/claim", {}, `Bearer ${token}`));
    expect(res.status).toBe(503);
    expect(mockQueue.claimJobs).not.toHaveBeenCalled();
  });

  it.each([null, "Bearer wrong", `Bearer ${TOKEN}x`, TOKEN, `Bearer ${"c".repeat(40)}`])(
    "rejects the header %j",
    async (auth) => {
      const res = await claim(post("/api/ai-jobs/claim", {}, auth));
      expect(res.status).toBe(401);
      expect(mockQueue.claimJobs).not.toHaveBeenCalled();
    }
  );

  it("answers 503 while the site is not in queue mode", async () => {
    vi.stubEnv("STUDY_DATA_AI", "meta");
    const res = await claim(post("/api/ai-jobs/claim", {}));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "QUEUE_DISABLED" });
  });
});

describe("POST /api/ai-jobs/claim", () => {
  it("claims three jobs by default and is never cached", async () => {
    const res = await claim(post("/api/ai-jobs/claim", ""));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(mockQueue.claimJobs).toHaveBeenCalledWith({ limit: 3, kinds: undefined });
    expect(await res.json()).toMatchObject({ success: true, leaseMinutes: 30, jobs: [] });
  });

  it("passes on the kinds and limit asked for", async () => {
    await claim(post("/api/ai-jobs/claim", { limit: 5, kinds: ["lexeme"] }));
    expect(mockQueue.claimJobs).toHaveBeenCalledWith({ limit: 5, kinds: ["lexeme"] });
  });

  it.each([{ limit: 0 }, { limit: 11 }, { kinds: ["article"] }, "[1]", "{not json"])("rejects the body %j", async (body) => {
    const res = await claim(post("/api/ai-jobs/claim", body));
    expect(res.status).toBe(400);
    expect(mockQueue.claimJobs).not.toHaveBeenCalled();
  });

  it("refuses a body that is too large", async () => {
    const res = await claim(post("/api/ai-jobs/claim", { pad: "x".repeat(600 * 1024) }));
    expect(res.status).toBe(413);
  });
});

describe("POST /api/ai-jobs/{id}/result", () => {
  const body = { leaseToken: LEASE, model: "muse-spark", output: { entries: [] } };

  it("needs the lease token from the claim", async () => {
    const res = await result(post(`/api/ai-jobs/${JOB}/result`, { output: {} }), params());
    expect(res.status).toBe(400);
    expect(mockQueue.submitResult).not.toHaveBeenCalled();
  });

  it("does not look up a malformed job id", async () => {
    const res = await result(post("/api/ai-jobs/x/result", body), params("../x"));
    expect(res.status).toBe(404);
    expect(mockQueue.submitResult).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: "not_found" }, 404],
    [{ status: "lease_lost" }, 409],
    [{ status: "invalid", issues: [{ path: "output.entries", message: "bad" }] }, 422],
    [{ status: "done", saved: 3, missing: [], discarded: false }, 200],
  ])("answers %j with %i", async (outcome, status) => {
    mockQueue.submitResult.mockResolvedValue(outcome);
    const res = await result(post(`/api/ai-jobs/${JOB}/result`, body), params());
    expect(res.status).toBe(status);
    expect(mockQueue.submitResult).toHaveBeenCalledWith({ id: JOB, ...body });
    if (status === 422) expect(await res.json()).toMatchObject({ issues: [{ path: "output.entries" }] });
  });
});

describe("POST /api/ai-jobs/{id}/fail", () => {
  it("gives the job back", async () => {
    mockQueue.failJob.mockResolvedValue({ status: "released", willRetry: true });
    const res = await fail(post(`/api/ai-jobs/${JOB}/fail`, { leaseToken: LEASE, reason: "too slow" }), params());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, willRetry: true });
    expect(mockQueue.failJob).toHaveBeenCalledWith({ id: JOB, leaseToken: LEASE, reason: "too slow" });
  });

  it("answers 409 to a worker that lost the claim", async () => {
    mockQueue.failJob.mockResolvedValue({ status: "lease_lost" });
    const res = await fail(post(`/api/ai-jobs/${JOB}/fail`, { leaseToken: LEASE }), params());
    expect(res.status).toBe(409);
  });
});
