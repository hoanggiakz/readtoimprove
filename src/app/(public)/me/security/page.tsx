import React from 'react';
import type { Metadata } from 'next';
import { ShieldCheck } from 'lucide-react';
import { requireAuth } from '@/lib/security';
import { ChangePasswordForm } from '@/components/me/change-password-form';

export const metadata: Metadata = {
  title: 'Bảo mật tài khoản | ReadToImprove',
  description: 'Đổi mật khẩu đăng nhập của tài khoản ReadToImprove.',
};

export default async function MeSecurityPage() {
  const user = await requireAuth('/me/security');

  return (
    <div className="max-w-xl space-y-6">
      <div className="space-y-1">
        <h1 className="flex items-center gap-2 text-xl font-bold text-foreground sm:text-2xl">
          <ShieldCheck className="h-6 w-6 text-primary" />
          Bảo mật tài khoản
        </h1>
        <p className="text-sm text-muted-foreground">
          Đăng nhập với <span className="font-semibold text-foreground">{user.email}</span>
        </p>
      </div>

      <section
        aria-labelledby="change-password-heading"
        className="rounded-2xl border border-border/80 bg-card p-6 shadow-sm"
      >
        <h2 id="change-password-heading" className="text-base font-semibold text-foreground">
          Đổi mật khẩu
        </h2>
        <p className="mt-1 mb-5 text-xs text-muted-foreground">
          Sau khi đổi, bạn vẫn đăng nhập trên thiết bị này, còn mọi thiết bị khác sẽ bị đăng xuất.
        </p>
        <ChangePasswordForm />
      </section>
    </div>
  );
}
