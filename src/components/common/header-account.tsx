'use client';

import Link from 'next/link';
import { Bookmark } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { UserDropdownMenu } from '@/components/common/user-dropdown-menu';
import { useClientSession } from '@/components/session/session-provider';

/** "Sổ từ vựng" in the main navigation, for signed-in readers only. */
export function HeaderWordBankLink() {
  const { user } = useClientSession();
  if (!user) return null;
  return (
    <Link
      href="/word-bank"
      className="transition-colors hover:text-foreground inline-flex items-center gap-1 font-medium text-primary"
    >
      <Bookmark className="w-3.5 h-3.5" />
      <span>Sổ từ vựng</span>
    </Link>
  );
}

/** The account menu, or the sign-in buttons, depending on who is visiting. */
export function HeaderAccount() {
  const { status, user, adminHref } = useClientSession();

  if (status === 'loading') {
    // Holds the space so the header does not jump when the session arrives.
    return <div aria-hidden="true" className="h-9 w-[84px] sm:w-[170px]" />;
  }

  if (user) {
    return (
      <div className="flex items-center gap-2 border-l pl-3">
        <UserDropdownMenu user={user} adminHref={adminHref} />
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <Button asChild variant="ghost" size="sm">
        <Link href="/login">Đăng nhập</Link>
      </Button>
      <Button asChild size="sm" className="hidden sm:inline-flex">
        <Link href="/register">Đăng ký</Link>
      </Button>
    </div>
  );
}
