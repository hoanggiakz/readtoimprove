/** Error codes and messages for Google sign-in, safe to import in client components. */
/** Codes passed back to the login or security page as ?error=… */
export type GoogleAuthErrorCode =
  | "google_not_configured"
  | "google_cancelled"
  | "google_state"
  | "google_failed"
  | "google_email_unverified"
  | "google_email_exists"
  | "google_account_disabled"
  | "google_already_linked"
  | "google_rate_limited";

export const GOOGLE_ERROR_MESSAGES: Record<GoogleAuthErrorCode, string> = {
  google_not_configured: "Đăng nhập bằng Google chưa được bật trên máy chủ.",
  google_cancelled: "Bạn đã huỷ đăng nhập bằng Google.",
  google_state: "Phiên đăng nhập Google đã hết hạn hoặc không hợp lệ. Vui lòng thử lại.",
  google_failed: "Không đăng nhập được bằng Google. Vui lòng thử lại sau.",
  google_email_unverified: "Email của tài khoản Google này chưa được Google xác minh.",
  google_email_exists:
    "Email này đã có tài khoản ReadToImprove. Hãy đăng nhập bằng mật khẩu, rồi vào Tài khoản › Bảo mật để liên kết Google.",
  google_account_disabled: "Tài khoản này đã bị vô hiệu hoá.",
  google_already_linked: "Tài khoản Google này đã được liên kết với một tài khoản ReadToImprove khác.",
  google_rate_limited: "Bạn đã thử quá nhiều lần. Vui lòng thử lại sau ít phút.",
};

export function isGoogleErrorCode(value: string | null | undefined): value is GoogleAuthErrorCode {
  return !!value && value in GOOGLE_ERROR_MESSAGES;
}
