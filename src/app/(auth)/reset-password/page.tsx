import type { Metadata } from "next";
import Link from "next/link";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";

export const metadata: Metadata = {
  title: "Đặt mật khẩu mới",
  robots: {
    index: false,
    follow: false,
  },
  // The address holds the reset token: never send it to another site.
  referrer: "no-referrer",
};

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;
  const value = typeof token === "string" ? token : "";

  return (
    <div className="space-y-6">
      <div className="space-y-1.5 text-center">
        <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">Đặt mật khẩu mới</h1>
        <p className="text-xs text-muted-foreground">
          Sau khi đổi, mọi thiết bị sẽ được đăng xuất để bảo vệ tài khoản
        </p>
      </div>
      {value ? (
        <ResetPasswordForm token={value} />
      ) : (
        <p className="text-center text-sm text-muted-foreground">
          Link không đầy đủ. Hãy mở lại link trong email, hoặc{" "}
          <Link href="/forgot-password" className="font-semibold text-primary hover:underline">
            yêu cầu link mới
          </Link>
          .
        </p>
      )}
    </div>
  );
}
