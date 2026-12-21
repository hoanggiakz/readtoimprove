import Link from "next/link";
import { BookOpen, HeartHandshake, Mail } from "lucide-react";

const CONTACT_EMAIL = "hoanggiakz@gmail.com";
const FACEBOOK_URL = "https://www.facebook.com/hoanggiakz";
const INSTAGRAM_URL = "https://www.instagram.com/_h.giaa/";

/** mailto link with a subject, so reports are easy to tell apart in the inbox. */
const mailto = (subject: string) => `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}`;

const CATEGORY_LINKS = [
  { href: "/categories/business", label: "Kinh tế & Doanh nghiệp" },
  { href: "/categories/personal-finance", label: "Tài chính cá nhân" },
  { href: "/categories/technology", label: "Công nghệ" },
  { href: "/categories/culture-society", label: "Văn hóa & Xã hội" },
  { href: "/categories/travel", label: "Du lịch & Chuyện lạ" },
];

// lucide-react no longer ships brand icons, so these two are drawn here.
function FacebookIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M13.5 21v-7.5h2.6l.4-3h-3V8.6c0-.9.3-1.5 1.5-1.5h1.6V4.4c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.2H7.8v3h2.6V21h3.1z" />
    </svg>
  );
}

function InstagramIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className={className}>
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="0.75" fill="currentColor" stroke="none" />
    </svg>
  );
}

const linkClass = "inline-flex items-center gap-2 hover:text-foreground transition-colors";

export function Footer() {
  const currentYear = new Date().getFullYear();

  return (
    <footer className="border-t bg-muted/40 text-muted-foreground text-sm">
      <div className="container mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-5">
          {/* Brand, mission and the copyright / accuracy policy */}
          <div className="space-y-4 sm:col-span-2">
            <div className="flex items-center gap-2.5 font-bold text-lg text-foreground">
              <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
                <BookOpen className="h-4 w-4" />
              </div>
              <span>ReadToImprove</span>
            </div>
            <p className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <HeartHandshake className="h-3.5 w-3.5" />
              Dự án phi lợi nhuận, miễn phí cho người học tiếng Anh
            </p>
            <p className="text-sm leading-relaxed max-w-md">
              Nền tảng đọc tin tức song ngữ Anh–Việt giúp người học nâng cao phản xạ đọc hiểu và mở rộng vốn từ vựng một
              cách tự nhiên. Trang không thu phí và không dùng nội dung vào mục đích thương mại.
            </p>
            <div className="rounded-lg border border-border bg-card p-3 text-xs leading-relaxed text-muted-foreground max-w-lg space-y-2">
              <p>
                <span className="font-semibold text-foreground">Bản quyền & tính xác thực:</span> Mọi bài viết đều ghi rõ
                nguồn và liên kết tới bài gốc. Nội dung được biên soạn lại theo trình độ, dịch song ngữ và chú giải từ vựng
                chỉ để phục vụ việc học.
              </p>
              <p>
                Nếu bạn là chủ sở hữu nội dung và muốn gỡ bài, hoặc phát hiện thông tin, bản dịch chưa chính xác, vui lòng
                gửi email kèm đường link bài viết tới{" "}
                <a href={mailto("[ReadToImprove] Bản quyền / Tính xác thực")} className="font-medium text-foreground underline underline-offset-2 hover:text-primary">
                  {CONTACT_EMAIL}
                </a>
                .
              </p>
            </div>
          </div>

          {/* Categories */}
          <div className="space-y-3">
            <h3 className="font-semibold text-foreground text-sm">Chuyên mục</h3>
            <ul className="space-y-2 text-sm">
              {CATEGORY_LINKS.map((c) => (
                <li key={c.href}>
                  <Link href={c.href} className="hover:text-foreground transition-colors">
                    {c.label}
                  </Link>
                </li>
              ))}
              <li>
                <Link href="/categories" className="font-medium text-foreground hover:text-primary transition-colors">
                  Tất cả chuyên mục →
                </Link>
              </li>
            </ul>
          </div>

          {/* CEFR levels */}
          <div className="space-y-3">
            <h3 className="font-semibold text-foreground text-sm">Cấp độ CEFR</h3>
            <ul className="space-y-2 text-sm">
              <li>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  B1 — Intermediate
                </span>
              </li>
              <li>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-sky-500" />
                  B2 — Upper Intermediate
                </span>
              </li>
              <li>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-purple-500" />
                  C1 — Advanced
                </span>
              </li>
            </ul>
          </div>

          {/* Contact */}
          <div className="space-y-3">
            <h3 className="font-semibold text-foreground text-sm">Liên hệ</h3>
            <ul className="space-y-2 text-sm">
              <li>
                <a href={mailto("[ReadToImprove] Liên hệ")} className={`${linkClass} break-all`}>
                  <Mail className="h-4 w-4 shrink-0" />
                  {CONTACT_EMAIL}
                </a>
              </li>
              <li>
                <a href={FACEBOOK_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  <FacebookIcon className="h-4 w-4 shrink-0" />
                  Facebook
                </a>
              </li>
              <li>
                <a href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  <InstagramIcon className="h-4 w-4 shrink-0" />
                  Instagram
                </a>
              </li>
            </ul>
            <p className="text-xs leading-relaxed">
              Góp ý, báo lỗi hay yêu cầu gỡ bài: gửi email hoặc nhắn tin qua Facebook.
            </p>
          </div>
        </div>

        {/* Bottom bar */}
        <div className="mt-10 border-t pt-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs">
          <p>© {currentYear} ReadToImprove · Dự án phi lợi nhuận dành cho người học tiếng Anh.</p>
          <p>Bản quyền bài gốc thuộc về các tòa soạn được ghi nguồn trong từng bài.</p>
        </div>
      </div>
    </footer>
  );
}
