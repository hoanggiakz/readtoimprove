"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, KeyRound, Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { changePasswordAction } from "@/lib/actions/auth";

const fields = [
  {
    name: "currentPassword",
    label: "Mật khẩu hiện tại",
    autoComplete: "current-password",
    icon: Lock,
  },
  {
    name: "newPassword",
    label: "Mật khẩu mới",
    autoComplete: "new-password",
    icon: KeyRound,
    hint: "Ít nhất 8 ký tự, gồm cả chữ cái và chữ số.",
  },
  {
    name: "confirmNewPassword",
    label: "Xác nhận mật khẩu mới",
    autoComplete: "new-password",
    icon: KeyRound,
  },
] as const;

export function ChangePasswordForm() {
  const router = useRouter();
  const formRef = React.useRef<HTMLFormElement>(null);
  const [isLoading, setIsLoading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsLoading(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    setFieldErrors({});

    try {
      const result = await changePasswordAction(new FormData(event.currentTarget));
      if (!result.success) {
        setErrorMessage(result.message || "Đổi mật khẩu không thành công.");
        setFieldErrors(result.errors ?? {});
        return;
      }
      formRef.current?.reset();
      setSuccessMessage(result.message || "Đổi mật khẩu thành công.");
      router.refresh();
    } catch {
      setErrorMessage("Đã xảy ra lỗi kết nối. Vui lòng thử lại sau.");
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="space-y-5" noValidate>
      {errorMessage && (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}
      {successMessage && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-700 dark:text-emerald-400"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      {fields.map((field) => {
        const Icon = field.icon;
        const error = fieldErrors[field.name]?.[0];
        const errorId = `${field.name}-error`;
        const hintId = `${field.name}-hint`;
        const describedBy =
          [error ? errorId : null, "hint" in field ? hintId : null].filter(Boolean).join(" ") ||
          undefined;

        return (
          <div key={field.name} className="space-y-1.5">
            <label htmlFor={field.name} className="block text-xs font-semibold text-foreground">
              {field.label}
            </label>
            <div className="relative">
              <Icon className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <input
                id={field.name}
                name={field.name}
                type="password"
                autoComplete={field.autoComplete}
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

      <Button type="submit" disabled={isLoading} className="w-full gap-2 font-medium sm:w-auto">
        {isLoading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Đang cập nhật...</span>
          </>
        ) : (
          <span>Đổi mật khẩu</span>
        )}
      </Button>
    </form>
  );
}
