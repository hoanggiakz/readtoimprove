/**
 * The ReadToImprove mark: an open book whose left page (white) stands for
 * English and right page (amber) for Vietnamese, under an arrow pointing up
 * for "improve". The same drawing is in src/app/icon.svg, favicon.ico and
 * apple-icon.png, and in the social image (src/app/api/og/route.tsx).
 */
export const LOGO_BLUE = "#2563EB";
export const LOGO_AMBER = "#FBBF24";

export function LogoMark({ className, title, size }: { className?: string; title?: string; size?: number }) {
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={className}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <rect width="64" height="64" rx="15" fill={LOGO_BLUE} />
      <path
        d="M24 19.5 32 11.5l8 8"
        fill="none"
        stroke="#fff"
        strokeWidth="4.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M29.6 28.2C25 25.2 18.6 23.9 11 24.3v23.4c7.6-.4 14 .9 18.6 3.9z" fill="#fff" />
      <path d="M34.4 28.2c4.6-3 11-4.3 18.6-3.9v23.4c-7.6-.4-14 .9-18.6 3.9z" fill={LOGO_AMBER} />
      <path
        d="M15.5 32.6c3.6-.1 6.8.5 9.6 1.8M15.5 39c3.6-.1 6.8.5 9.6 1.8"
        fill="none"
        stroke={LOGO_BLUE}
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        d="M48.5 32.6c-3.6-.1-6.8.5-9.6 1.8M48.5 39c-3.6-.1-6.8.5-9.6 1.8"
        fill="none"
        stroke="#B45309"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** "ReadToImprove" with "To" in the brand blue. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={className}>
      Read<span className="text-primary">To</span>Improve
    </span>
  );
}
