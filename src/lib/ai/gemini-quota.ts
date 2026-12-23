/**
 * Reads which quota a Gemini 429 answer hit. The SDK puts the whole error
 * body, as JSON, in ApiError.message; only a few known fields are taken from
 * it, each checked against a strict pattern, so nothing else from the answer
 * reaches logs or messages.
 */

export interface QuotaLimit {
  /** e.g. GenerateRequestsPerDayPerProjectPerModel-FreeTier */
  id: string;
  /** The limit itself, e.g. "50". */
  value?: string;
  model?: string;
}

export interface QuotaDetails {
  limits: QuotaLimit[];
  retryAfterSeconds?: number;
}

const ID = /^[A-Za-z0-9_-]{1,120}$/;
const VALUE = /^\d{1,12}$/;
const MODEL = /^[A-Za-z0-9._-]{1,80}$/;
const DELAY = /^(\d{1,7})(?:\.\d+)?s$/;

interface ErrorDetail {
  "@type"?: string;
  violations?: { quotaId?: unknown; quotaValue?: unknown; quotaDimensions?: { model?: unknown } }[];
  retryDelay?: unknown;
}

const text = (value: unknown, pattern: RegExp) =>
  typeof value === "string" && pattern.test(value) ? value : undefined;

export function readQuotaDetails(message: string): QuotaDetails | null {
  let details: ErrorDetail[];
  try {
    const body = JSON.parse(message) as { error?: { details?: unknown } };
    details = Array.isArray(body?.error?.details) ? (body.error.details as ErrorDetail[]) : [];
  } catch {
    return null;
  }

  const limits: QuotaLimit[] = [];
  let retryAfterSeconds: number | undefined;
  for (const detail of details) {
    if (!detail || typeof detail !== "object") continue;
    for (const violation of Array.isArray(detail.violations) ? detail.violations : []) {
      const id = text(violation?.quotaId, ID);
      if (!id) continue;
      limits.push({
        id,
        value: text(violation.quotaValue, VALUE),
        model: text(violation.quotaDimensions?.model, MODEL),
      });
    }
    const delay = text(detail.retryDelay, DELAY);
    if (delay) retryAfterSeconds = Number(DELAY.exec(delay)![1]);
  }
  return limits.length > 0 || retryAfterSeconds !== undefined ? { limits, retryAfterSeconds } : null;
}

/** One line for server logs. */
export function describeQuotaForLog(model: string, details: QuotaDetails | null): string {
  if (!details) return `429 from ${model} (no quota details)`;
  const limits = details.limits.map((l) => `${l.id}${l.value ? `=${l.value}` : ""}${l.model ? ` [${l.model}]` : ""}`);
  const retry = details.retryAfterSeconds !== undefined ? `; retry in ${details.retryAfterSeconds}s` : "";
  return `429 from ${model}: ${limits.join(", ") || "unknown quota"}${retry}`;
}

function period(id: string): string {
  if (/PerDay/i.test(id)) return "theo ngày";
  if (/PerMinute/i.test(id)) return "theo phút";
  if (/PerHour/i.test(id)) return "theo giờ";
  return "";
}

function unit(id: string): string {
  return /Token/i.test(id) ? "token" : "request";
}

function waitText(seconds: number): string {
  if (seconds < 90) return `${seconds} giây`;
  if (seconds < 5400) return `khoảng ${Math.round(seconds / 60)} phút`;
  return `khoảng ${Math.round(seconds / 3600)} giờ`;
}

/** A short Vietnamese description for admins, e.g. "gemini-helium: hạn mức theo ngày 50 request, chờ 39 giây". */
export function describeQuotaForAdmin(model: string, details: QuotaDetails | null): string {
  if (!details) return model;
  const limits = details.limits.map((l) =>
    ["hạn mức", period(l.id), l.value ? `${l.value} ${unit(l.id)}` : ""].filter(Boolean).join(" ")
  );
  const parts = [...new Set(limits)];
  if (details.retryAfterSeconds !== undefined) parts.push(`chờ ${waitText(details.retryAfterSeconds)}`);
  return parts.length > 0 ? `${model}: ${parts.join(", ")}` : model;
}
