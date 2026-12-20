"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { sanitizeReturnUrl } from "@/lib/url-utils";
import { GOOGLE_ERROR_MESSAGES, isGoogleErrorCode } from "@/lib/google-oauth-messages";

export function GoogleLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className={className}>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/**
 * "Continue with Google" for the login and register pages. A plain link (not a
 * form) because the CSP's form-action 'self' would block the redirect to Google.
 */
export function GoogleSignInButton({ label = "Tiếp tục với Google" }: { label?: string }) {
  const searchParams = useSearchParams();
  const next = sanitizeReturnUrl(searchParams.get("returnUrl"), "/");
  const href = `/api/auth/google?mode=login&next=${encodeURIComponent(next)}`;

  return (
    <a
      href={href}
      className="flex h-10 w-full items-center justify-center gap-2.5 rounded-lg border border-input bg-background px-4 text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      <GoogleLogo className="h-4 w-4" />
      <span>{label}</span>
    </a>
  );
}

/** Shows the message for a ?error=google_… code that the callback redirected with. */
export function GoogleAuthErrorNotice() {
  const code = useSearchParams().get("error");
  if (!isGoogleErrorCode(code)) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{GOOGLE_ERROR_MESSAGES[code]}</span>
    </div>
  );
}

export function AuthDivider({ text = "hoặc dùng email" }: { text?: string }) {
  return (
    <div className="flex items-center gap-3 text-[11px] uppercase tracking-wide text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      <span>{text}</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}
