import { createHash, randomBytes } from "node:crypto";
import { isMailConfigured } from "@/lib/mail";

/** How long a "forgot password" link works. */
export const RESET_TOKEN_TTL_MINUTES = 30;

export const RESET_PASSWORD_PATH = "/reset-password";

/** A new link token and the hash stored for it. */
export function createResetToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashResetToken(token) };
}

export function hashResetToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * The site's public address, for links in emails. Taken only from
 * NEXT_PUBLIC_APP_URL, never from the request's Host header, which a client
 * could set to its own domain to receive the link. Null in production when unset.
 */
export function appBaseUrl(): string | null {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!configured) return process.env.NODE_ENV === "production" ? null : "http://localhost:3000";
  try {
    const url = new URL(configured);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** Email can be sent and links can point back at the site. */
export function isPasswordResetEnabled(): boolean {
  return isMailConfigured() && appBaseUrl() !== null;
}

export function resetLink(baseUrl: string, token: string): string {
  return `${baseUrl}${RESET_PASSWORD_PATH}?token=${encodeURIComponent(token)}`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** The email with the link, in Vietnamese, as plain text and HTML. */
export function resetEmail(name: string, link: string): { subject: string; text: string; html: string } {
  const subject = "Đặt lại mật khẩu ReadToImprove";
  const text = [
    `Chào ${name},`,
    "",
    "Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu cho tài khoản ReadToImprove của bạn.",
    `Mở link dưới đây để đặt mật khẩu mới. Link có hiệu lực trong ${RESET_TOKEN_TTL_MINUTES} phút và chỉ dùng được một lần:`,
    "",
    link,
    "",
    "Nếu bạn không yêu cầu, hãy bỏ qua email này. Mật khẩu của bạn vẫn giữ nguyên.",
  ].join("\n");
  const safeName = escapeHtml(name);
  const safeLink = escapeHtml(link);
  const html = `<!DOCTYPE html>
<html lang="vi"><body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#111827">
<div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px">
<p style="margin:0 0 16px;font-size:16px">Chào ${safeName},</p>
<p style="margin:0 0 16px;font-size:15px;line-height:1.6">Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu cho tài khoản ReadToImprove của bạn. Link dưới đây có hiệu lực trong ${RESET_TOKEN_TTL_MINUTES} phút và chỉ dùng được một lần.</p>
<p style="margin:0 0 24px"><a href="${safeLink}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px">Đặt mật khẩu mới</a></p>
<p style="margin:0 0 16px;font-size:13px;line-height:1.6;color:#4b5563">Nếu nút không bấm được, hãy dán link này vào trình duyệt:<br><span style="word-break:break-all">${safeLink}</span></p>
<p style="margin:0;font-size:13px;line-height:1.6;color:#4b5563">Nếu bạn không yêu cầu, hãy bỏ qua email này. Mật khẩu của bạn vẫn giữ nguyên.</p>
</div></body></html>`;
  return { subject, text, html };
}
