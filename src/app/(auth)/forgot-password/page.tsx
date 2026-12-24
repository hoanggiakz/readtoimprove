import type { Metadata } from "next";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import { isPasswordResetEnabled } from "@/lib/password-reset";

export const metadata: Metadata = {
  title: "Quên mật khẩu",
  description: "Nhận link đặt lại mật khẩu tài khoản ReadToImprove qua email.",
  alternates: {
    canonical: "/forgot-password",
  },
  robots: {
    index: false,
    follow: true,
  },
};

export default function ForgotPasswordPage() {
  return (
    <div className="space-y-6">
      <div className="space-y-1.5 text-center">
        <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">Quên mật khẩu</h1>
        <p className="text-xs text-muted-foreground">
          Nhập email bạn dùng để đăng ký, chúng tôi sẽ gửi link đặt mật khẩu mới
        </p>
      </div>
      <ForgotPasswordForm enabled={isPasswordResetEnabled()} />
    </div>
  );
}
