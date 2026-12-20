export const YOUTUBE_EMBED_ORIGIN = 'https://www.youtube-nocookie.com';

export interface YouTubeVideo {
  id: string;
  /** Where playback starts, in seconds. 0 means the beginning. */
  startSeconds: number;
}

const WATCH_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const ID_PATHS = new Set(['embed', 'shorts', 'live', 'v']);

/** Reads `90`, `90s`, `1m30s` or `1h2m3s`. */
function parseStartTime(value: string | null): number {
  const match = value?.match(/^(?:(\d{1,2})h)?(?:(\d{1,3})m)?(?:(\d{1,6})s?)?$/);
  if (!match) return 0;
  const [, hours = '0', minutes = '0', seconds = '0'] = match;
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

function parseHttpUrl(rawUrl: string | null | undefined): URL | null {
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

/**
 * Reads the video out of a YouTube link. Returns null for anything that is not a link to one
 * video on a YouTube host, so only a checked 11-character ID ever reaches the iframe URL.
 */
export function parseYouTubeUrl(rawUrl: string | null | undefined): YouTubeVideo | null {
  const url = parseHttpUrl(rawUrl);
  if (!url) return null;

  const segments = url.pathname.split('/').filter(Boolean);
  let id: string | null | undefined;

  if (url.hostname === 'youtu.be') {
    id = segments[0];
  } else if (WATCH_HOSTS.has(url.hostname)) {
    id = segments[0] === 'watch' ? url.searchParams.get('v') : ID_PATHS.has(segments[0]) ? segments[1] : null;
  }

  if (!id || !VIDEO_ID.test(id)) return null;

  return {
    id,
    startSeconds: parseStartTime(url.searchParams.get('t') ?? url.searchParams.get('start')),
  };
}

export function getYouTubeEmbedUrl({ id, startSeconds }: YouTubeVideo): string {
  const params = new URLSearchParams({ rel: '0' });
  if (startSeconds > 0) params.set('start', String(startSeconds));
  return `${YOUTUBE_EMBED_ORIGIN}/embed/${id}?${params}`;
}

/** The link to offer when a video cannot be embedded. Null unless it is a plain web address. */
export function getExternalVideoUrl(rawUrl: string | null | undefined): string | null {
  return parseHttpUrl(rawUrl)?.toString() ?? null;
}
