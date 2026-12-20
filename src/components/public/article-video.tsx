import React from 'react';
import { ExternalLink } from 'lucide-react';
import { getExternalVideoUrl, getYouTubeEmbedUrl, parseYouTubeUrl } from '@/lib/youtube';

interface ArticleVideoProps {
  videoUrl: string | null | undefined;
  title: string;
}

/** The article's video: a YouTube player, or a plain link when the video is hosted elsewhere. */
export function ArticleVideo({ videoUrl, title }: ArticleVideoProps) {
  const video = parseYouTubeUrl(videoUrl);

  if (video) {
    return (
      <div className="space-y-2">
        <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-border/80 bg-black shadow-md">
          {/* YouTube refuses to play without a referrer, so the policy is set here too. */}
          <iframe
            src={getYouTubeEmbedUrl(video)}
            title={`Video: ${title}`}
            loading="lazy"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
            className="absolute inset-0 h-full w-full"
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Nghe video trước, rồi đọc lời tiếng Anh và bản dịch bên dưới.{' '}
          <a
            href={`https://www.youtube.com/watch?v=${video.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-primary hover:underline"
          >
            <span>Mở trên YouTube</span>
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        </p>
      </div>
    );
  }

  const externalUrl = getExternalVideoUrl(videoUrl);
  if (!externalUrl) return null;

  return (
    <a
      href={externalUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
    >
      <span>Xem video của bài này</span>
      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
    </a>
  );
}
