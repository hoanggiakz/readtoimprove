import React from 'react';
import { parseYouTubeUrl } from '@/lib/youtube';

/** Tells the editor what readers will see for the video link typed so far. */
export function VideoUrlHint({ id, videoUrl }: { id: string; videoUrl: string }) {
  const unsupported = videoUrl.trim() !== '' && !parseYouTubeUrl(videoUrl);

  return (
    <p id={id} className={`mt-1 text-[11px] ${unsupported ? 'text-amber-400' : 'text-slate-400'}`}>
      {unsupported
        ? 'Không nhận ra video YouTube trong link này: bài viết sẽ chỉ hiện một liên kết, không có trình phát.'
        : 'Link YouTube sẽ phát ngay trong bài và gắn nhãn “Mp4 · Luyện nghe”.'}
    </p>
  );
}
