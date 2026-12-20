import React from 'react';
import type { Metadata } from 'next';
import { CheckCircle2, ShieldCheck } from 'lucide-react';
import { requireAuth } from '@/lib/security';
import { prisma } from '@/lib/prisma';
import { isGoogleAuthConfigured } from '@/lib/google-oauth';
import { ChangePasswordForm } from '@/components/me/change-password-form';
import { GoogleAuthErrorNotice, GoogleLogo } from '@/components/auth/google-sign-in';

export const metadata: Metadata = {
  title: 'Bảo mật tài khoản',
  description: 'Đổi mật khẩu và liên kết Google cho tài khoản ReadToImprove.',
};

export default async function MeSecurityPage({
  searchParams,
}: {
  searchParams: Promise<{ google?: string }>;
}) {
  const user = await requireAuth('/me/security');
  const { google } = await searchParams;
  const account = await prisma.user.findUnique({
    where: { id: user.id },
    select: { googleId: true, passwordHash: true },
  });
  const googleLinked = Boolean(account?.googleId);
  const hasPassword = Boolean(account?.passwordHash);
  const googleEnabled = isGoogleAuthConfigured();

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

      <React.Suspense fallback={null}>
        <GoogleAuthErrorNotice />
      </React.Suspense>

      {(googleEnabled || googleLinked) && (
        <section
          aria-labelledby="google-heading"
          className="rounded-2xl border border-border/80 bg-card p-6 shadow-sm"
        >
          <h2 id="google-heading" className="flex items-center gap-2 text-base font-semibold text-foreground">
            <GoogleLogo className="h-4 w-4" />
            Đăng nhập bằng Google
          </h2>
          {googleLinked ? (
            <p className="mt-2 flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400" role={google === 'linked' ? 'status' : undefined}>
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {google === 'linked' ? 'Đã liên kết Google thành công.' : 'Tài khoản đã được liên kết với Google.'}
            </p>
          ) : (
            <>
              <p className="mt-1 mb-4 text-xs text-muted-foreground">
                Liên kết để lần sau đăng nhập bằng một cú nhấp với tài khoản Google của bạn.
              </p>
              <a
                href="/api/auth/google?mode=link"
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-input bg-background px-4 text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                <GoogleLogo className="h-4 w-4" />
                Liên kết tài khoản Google
              </a>
            </>
          )}
        </section>
      )}

      <section
        aria-labelledby="change-password-heading"
        className="rounded-2xl border border-border/80 bg-card p-6 shadow-sm"
      >
        <h2 id="change-password-heading" className="text-base font-semibold text-foreground">
          Đổi mật khẩu
        </h2>
        {hasPassword ? (
          <>
            <p className="mt-1 mb-5 text-xs text-muted-foreground">
              Sau khi đổi, bạn vẫn đăng nhập trên thiết bị này, còn mọi thiết bị khác sẽ bị đăng xuất.
            </p>
            <ChangePasswordForm />
          </>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">
            Tài khoản này được tạo bằng Google nên chưa có mật khẩu. Hãy tiếp tục đăng nhập bằng Google.
          </p>
        )}
      </section>
    </div>
  );
}
