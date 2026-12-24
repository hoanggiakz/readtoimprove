"use client";

import * as React from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Loader2, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requestPasswordResetAction } from "@/lib/actions/password-reset";

export function ForgotPasswordForm({ enabled }: { enabled: boolean }) {
  const [isLoading, setIsLoading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [sentMessage, setSentMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsLoading(true);
    setErrorMessage(null);
    setFieldErrors({});

    try {
      const result = await requestPasswordResetAction(new FormData(event.currentTarget));
      if (!result.success) {
        setErrorMessage(result.message || "Không gửi được yêu cầu.");
        setFieldErrors(result.errors ?? {});
        return;
      }
      setSentMessage(result.message || "Đã gửi link đặt lại mật khẩu.");
    } catch {
      setErrorMessage("Đã xảy ra lỗi kết nối. Vui lòng thử lại sau.");
    } finally {
      setIsLoading(false);
    }
  }

  const backToLogin = (
    <div className="text-center text-xs text-muted-foreground pt-2">
      Nhớ ra mật khẩu rồi?{" "}
      <Link href="/login" className="font-semibold text-primary hover:underline">
        Quay lại đăng nhập
      </Link>
    </div>
  );

  if (!enabled) {
    return (
      <div className="space-y-5">
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-300"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Chức năng quên mật khẩu chưa được bật trên máy chủ. Vui lòng liên hệ quản trị viên để được hỗ trợ.
          </span>
        </div>
        {backToLogin}
      </div>
    );
  }

  if (sentMessage) {
    return (
      <div className="space-y-5">
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-700 dark:text-emerald-400"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{sentMessage}</span>
        </div>
        <Button type="button" variant="outline" className="w-full" onClick={() => setSentMessage(null)}>
          Gửi lại hoặc dùng email khác
        </Button>
        {backToLogin}
      </div>
    );
  }

  const emailError = fieldErrors.email?.[0];

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      {errorMessage && (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      <div className="space-y-1.5">
        <label htmlFor="email" className="block text-xs font-semibold text-foreground">
          Địa chỉ Email
        </label>
        <div className="relative">
          <Mail className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            placeholder="ban@example.com"
            aria-invalid={emailError ? true : undefined}
            aria-describedby={emailError ? "email-error" : undefined}
            className="w-full rounded-lg border border-input bg-background pl-9 pr-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-primary focus:ring-1 focus:ring-primary"
          />
        </div>
        {emailError && (
          <p id="email-error" className="text-xs text-destructive">
            {emailError}
          </p>
        )}
      </div>

      <Button type="submit" disabled={isLoading} className="w-full gap-2 font-medium">
        {isLoading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Đang gửi...</span>
          </>
        ) : (
          <span>Gửi link đặt lại mật khẩu</span>
        )}
      </Button>

      {backToLogin}
    </form>
  );
}
