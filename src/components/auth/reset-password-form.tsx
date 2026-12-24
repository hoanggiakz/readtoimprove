"use client";

import * as React from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, KeyRound, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { resetPasswordAction } from "@/lib/actions/password-reset";

const fields = [
  {
    name: "newPassword",
    label: "Mật khẩu mới",
    hint: "Ít nhất 8 ký tự, gồm cả chữ cái và chữ số.",
  },
  {
    name: "confirmNewPassword",
    label: "Xác nhận mật khẩu mới",
  },
] as const;

export function ResetPasswordForm({ token }: { token: string }) {
  const [isLoading, setIsLoading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [doneMessage, setDoneMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});

  // Takes the token out of the address bar and history once the page has it.
  React.useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has("token")) {
      url.searchParams.delete("token");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    }
  }, []);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsLoading(true);
    setErrorMessage(null);
    setFieldErrors({});

    try {
      const result = await resetPasswordAction(new FormData(event.currentTarget));
      if (!result.success) {
        setErrorMessage(result.message || "Không đặt được mật khẩu mới.");
        setFieldErrors(result.errors ?? {});
        return;
      }
      setDoneMessage(result.message || "Đã đặt mật khẩu mới.");
    } catch {
      setErrorMessage("Đã xảy ra lỗi kết nối. Vui lòng thử lại sau.");
    } finally {
      setIsLoading(false);
    }
  }

  if (doneMessage) {
    return (
      <div className="space-y-5">
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-700 dark:text-emerald-400"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{doneMessage}</span>
        </div>
        <Button asChild className="w-full font-medium">
          <Link href="/login">Đăng nhập</Link>
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {errorMessage}{" "}
            {!Object.keys(fieldErrors).length && (
              <Link href="/forgot-password" className="font-semibold underline">
                Yêu cầu link mới
              </Link>
            )}
          </span>
        </div>
      )}

      <input type="hidden" name="token" value={token} />

      {fields.map((field) => {
        const error = fieldErrors[field.name]?.[0];
        const errorId = `${field.name}-error`;
        const hintId = `${field.name}-hint`;
        const describedBy =
          [error ? errorId : null, "hint" in field ? hintId : null].filter(Boolean).join(" ") || undefined;

        return (
          <div key={field.name} className="space-y-1.5">
            <label htmlFor={field.name} className="block text-xs font-semibold text-foreground">
              {field.label}
            </label>
            <div className="relative">
              <KeyRound className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <input
                id={field.name}
                name={field.name}
                type="password"
                autoComplete="new-password"
                required
                aria-invalid={error ? true : undefined}
                aria-describedby={describedBy}
                className="w-full rounded-lg border border-input bg-background pl-9 pr-3 py-2 text-sm text-foreground outline-none transition-colors focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </div>
            {"hint" in field && !error && (
              <p id={hintId} className="text-xs text-muted-foreground">
                {field.hint}
              </p>
            )}
            {error && (
              <p id={errorId} className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
        );
      })}

      <Button type="submit" disabled={isLoading} className="w-full gap-2 font-medium">
        {isLoading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Đang cập nhật...</span>
          </>
        ) : (
          <span>Đặt mật khẩu mới</span>
        )}
      </Button>
    </form>
  );
}
