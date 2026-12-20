import React from 'react';
import { Headphones } from 'lucide-react';
import { parseYouTubeUrl } from '@/lib/youtube';
import { cn } from '@/lib/utils';

interface VideoBadgeProps {
  videoUrl: string | null | undefined;
  className?: string;
}

/** Marks a listening lesson. Renders nothing unless the article has a video that plays on the page. */
export function VideoBadge({ videoUrl, className }: VideoBadgeProps) {
  if (!parseYouTubeUrl(videoUrl)) return null;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-primary/20 bg-background font-semibold text-primary',
        className
      )}
    >
      <Headphones className="h-3 w-3" aria-hidden="true" />
      <span>Mp4 · Luyện nghe</span>
    </span>
  );
}
