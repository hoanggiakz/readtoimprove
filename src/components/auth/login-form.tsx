"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Lock, Mail, Loader2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { loginAction } from "@/lib/actions/auth";
import { syncGuestHistoryAction } from "@/lib/actions/reading-history";
import { sanitizeReturnUrl } from "@/lib/url-utils";

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawReturnUrl = searchParams.get("returnUrl");
  const safeReturnUrl = sanitizeReturnUrl(rawReturnUrl, "/");

  const [isLoading, setIsLoading] = React.useState<boolean>(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsLoading(true);
    setErrorMessage(null);
    setFieldErrors({});

    const formData = new FormData(event.currentTarget);
    try {
      const result = await loginAction(formData);

      if (!result.success) {
        setErrorMessage(result.message || "Đăng nhập không thành công.");
        if (result.errors) {
          setFieldErrors(result.errors);
        }
        setIsLoading(false);
        return;
      }

      // Merge guest reading history from localStorage if present
      try {
        const guestHistoryRaw = localStorage.getItem('readtoimprove_guest_history');
        if (guestHistoryRaw) {
          const guestHistory = JSON.parse(guestHistoryRaw);
          if (Array.isArray(guestHistory) && guestHistory.length > 0) {
            await syncGuestHistoryAction({ items: guestHistory });
            localStorage.removeItem('readtoimprove_guest_history');
          }
        }
      } catch (syncErr) {
        console.warn('Guest history sync skipped:', syncErr);
      }

      router.push(safeReturnUrl);
      router.refresh();
    } catch {
      setErrorMessage("Đã xảy ra lỗi kết nối. Vui lòng thử lại sau.");
      setIsLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {errorMessage && (
        <div className="flex items-center gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Email Input */}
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
            className="w-full rounded-lg border border-input bg-background pl-9 pr-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-primary focus:ring-1 focus:ring-primary"
          />
        </div>
        {fieldErrors.email && (
          <p className="text-xs text-destructive">{fieldErrors.email[0]}</p>
        )}
      </div>

      {/* Password Input */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label htmlFor="password" className="block text-xs font-semibold text-foreground">
            Mật khẩu
          </label>
          <Link href="/forgot-password" className="text-xs font-medium text-primary hover:underline">
            Quên mật khẩu?
          </Link>
        </div>
        <div className="relative">
          <Lock className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            placeholder="••••••••"
            className="w-full rounded-lg border border-input bg-background pl-9 pr-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-primary focus:ring-1 focus:ring-primary"
          />
        </div>
        {fieldErrors.password && (
          <p className="text-xs text-destructive">{fieldErrors.password[0]}</p>
        )}
      </div>

      {/* Submit Button */}
      <Button type="submit" disabled={isLoading} className="w-full gap-2 font-medium">
        {isLoading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Đang xác thực...</span>
          </>
        ) : (
          <span>Đăng nhập</span>
        )}
      </Button>

      {/* Registration Link */}
      <div className="text-center text-xs text-muted-foreground pt-2">
        Chưa có tài khoản học viên?{" "}
        <Link href="/register" className="font-semibold text-primary hover:underline">
          Đăng ký miễn phí
        </Link>
      </div>
    </form>
  );
}
