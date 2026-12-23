// @vitest-environment node
import { describe, it, expect } from "vitest";
import { describeQuotaForAdmin, describeQuotaForLog, readQuotaDetails } from "@/lib/ai/gemini-quota";

/** Shaped like the body the Gemini API sends with a 429, as the SDK puts it in ApiError.message. */
const body = (details: unknown[]) =>
  JSON.stringify({
    error: {
      code: 429,
      message: "You exceeded your current quota. Please retry in 39.2s.",
      status: "RESOURCE_EXHAUSTED",
      details,
    },
  });

const DAILY = {
  "@type": "type.googleapis.com/google.rpc.QuotaFailure",
  violations: [
    {
      quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests",
      quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
      quotaDimensions: { location: "global", model: "gemini-helium" },
      quotaValue: "50",
    },
  ],
};
const RETRY = { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "39.2s" };

describe("readQuotaDetails", () => {
  it("reads the quota that was hit and how long to wait", () => {
    expect(readQuotaDetails(body([DAILY, RETRY]))).toEqual({
      limits: [{ id: "GenerateRequestsPerDayPerProjectPerModel-FreeTier", value: "50", model: "gemini-helium" }],
      retryAfterSeconds: 39,
    });
  });

  it("is null when the answer is not JSON or has no quota details", () => {
    expect(readQuotaDetails("Resource exhausted")).toBeNull();
    expect(readQuotaDetails(body([]))).toBeNull();
    expect(readQuotaDetails(JSON.stringify({ error: { details: "nope" } }))).toBeNull();
  });

  it("drops any field that does not look like what it should be", () => {
    const details = readQuotaDetails(
      body([
        {
          violations: [
            { quotaId: "key=AIzaSyFAKE secret", quotaValue: "50" },
            { quotaId: "PerMinute", quotaValue: "ten", quotaDimensions: { model: "<script>" } },
          ],
        },
        { retryDelay: "soon" },
      ])
    );
    expect(details).toEqual({ limits: [{ id: "PerMinute", value: undefined, model: undefined }], retryAfterSeconds: undefined });
  });
});

describe("describing a quota", () => {
  const details = readQuotaDetails(body([DAILY, RETRY]));

  it("writes one plain line for the server log", () => {
    expect(describeQuotaForLog("gemini-helium", details)).toBe(
      "429 from gemini-helium: GenerateRequestsPerDayPerProjectPerModel-FreeTier=50 [gemini-helium]; retry in 39s"
    );
    expect(describeQuotaForLog("gemini-helium", null)).toBe("429 from gemini-helium (no quota details)");
  });

  it("tells the admin in Vietnamese which limit it was and how long to wait", () => {
    expect(describeQuotaForAdmin("gemini-helium", details)).toBe("gemini-helium: hạn mức theo ngày 50 request, chờ 39 giây");
    expect(
      describeQuotaForAdmin("gemini-x", {
        limits: [{ id: "GenerateContentInputTokensPerModelPerMinute-FreeTier", value: "250000" }],
        retryAfterSeconds: 7200,
      })
    ).toBe("gemini-x: hạn mức theo phút 250000 token, chờ khoảng 2 giờ");
    expect(describeQuotaForAdmin("gemini-x", null)).toBe("gemini-x");
  });
});
