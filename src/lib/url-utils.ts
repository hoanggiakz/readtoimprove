/**
 * Validates and sanitizes a returnUrl parameter to prevent Open Redirect attacks.
 * Only allows same-origin relative paths starting with a single '/' and rejects
 * protocol-relative URLs ('//'), backslashes ('\'), control characters, and external schemes.
 */
export function sanitizeReturnUrl(url: string | null | undefined, fallback: string = '/'): string {
  if (!url || typeof url !== 'string') {
    return fallback;
  }

  const trimmed = url.trim();

  // Reject empty string
  if (trimmed.length === 0) {
    return fallback;
  }

  // Reject protocol-relative URLs (e.g. "//evil.com") and mixed slash attacks (e.g. "/\evil.com")
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return fallback;
  }

  // Must begin with a single forward slash
  if (!trimmed.startsWith('/')) {
    return fallback;
  }

  // Reject backslashes anywhere in path (browsers often normalize \ to /)
  if (trimmed.includes('\\')) {
    return fallback;
  }

  // Reject URLs containing control characters or whitespace
  if (/[\x00-\x1F\x7F\s]/.test(trimmed)) {
    return fallback;
  }

  // Reject if it attempts to embed a scheme (e.g. "/https://evil.com" or "/javascript:")
  // Check for colon before query or hash
  const pathWithoutQuery = trimmed.split('?')[0].split('#')[0];
  if (pathWithoutQuery.includes(':')) {
    return fallback;
  }

  return trimmed;
}

/** Query parameters that only track where a click came from. */
const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "gclsrc",
  "dclid",
  "gbraid",
  "wbraid",
  "msclkid",
  "yclid",
  "twclid",
  "ttclid",
  "igshid",
  "mc_cid",
  "mc_eid",
  "_hsenc",
  "_hsmi",
  "mkt_tok",
]);

/**
 * Removes tracking parameters (utm_*, fbclid, gclid...) and text-fragment
 * highlights (#:~:text=) from a source link, so the same article is stored
 * and matched under one address. Other parameters are kept, since some sites
 * need them to find the article. A value that is not a URL is returned as is.
 */
export function stripTrackingParams(url: string): string {
  const trimmed = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return trimmed;

  const tracked = [...parsed.searchParams.keys()].filter(
    (key) => /^utm_/i.test(key) || TRACKING_PARAMS.has(key.toLowerCase())
  );
  const textFragment = parsed.hash.startsWith("#:~:");
  if (tracked.length === 0 && !textFragment) return trimmed;

  for (const key of tracked) parsed.searchParams.delete(key);
  if (textFragment) parsed.hash = "";
  // URL keeps a bare "?" when every parameter is removed.
  return parsed.toString().replace(/\?(?=#|$)/, "");
}
