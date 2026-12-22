import Link from "next/link";
import { LogoMark, Wordmark } from "@/components/common/logo";
import { ThemeToggle } from "@/components/common/theme-toggle";
import { SearchCommandDialog } from "@/components/search/search-command-dialog";
import { HeaderAccount, HeaderWordBankLink } from "@/components/common/header-account";

/**
 * Site header. It does not read the session cookie: that would make every
 * public page render per request. The signed-in parts load in the browser
 * (HeaderAccount, HeaderWordBankLink) from /api/me/session.
 */
export function Header() {
  return (
    <header className="sticky top-0 z-40 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="container mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        {/* Brand Logo */}
        <div className="flex items-center gap-4 lg:gap-6">
          <Link
            href="/"
            className="flex items-center gap-2.5 font-bold text-xl tracking-tight text-foreground transition-opacity hover:opacity-90"
            aria-label="ReadToImprove Home"
          >
            <LogoMark className="h-9 w-9 shrink-0 drop-shadow-sm" />
            <div className="flex flex-col">
              <Wordmark className="leading-none text-lg" />
              <span className="text-[10px] font-medium text-muted-foreground">Đọc Báo Song Ngữ Anh–Việt</span>
            </div>
          </Link>

          {/* Desktop Navigation */}
          <nav className="hidden md:flex items-center gap-4 lg:gap-6 whitespace-nowrap text-sm font-medium text-muted-foreground">
            <Link
              href="/"
              className="transition-colors hover:text-foreground"
            >
              Trang chủ
            </Link>
            <Link
              href="/articles"
              className="transition-colors hover:text-foreground"
            >
              Bài viết
            </Link>
            <Link
              href="/categories"
              className="transition-colors hover:text-foreground"
            >
              Chuyên mục
            </Link>
            <HeaderWordBankLink />
          </nav>
        </div>

        {/* Right Action Icons & Session Controls */}
        <div className="flex items-center gap-2 lg:gap-3">
          <SearchCommandDialog />

          <ThemeToggle />

          {/* User Session State */}
          <HeaderAccount />
        </div>
      </div>
    </header>
  );
}
