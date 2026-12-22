'use client';

import React, { useState } from 'react';
import Image, { type ImageProps } from 'next/image';
import { canOptimizeImage } from '@/lib/image-hosts';

type ArticleThumbnailProps = Omit<ImageProps, 'onError'> & {
  /** Shown instead of the image when it fails to load (a dead link, a 404 from the image host). */
  fallback: React.ReactNode;
};

/**
 * A `next/image` that swaps to a placeholder when the image cannot be loaded, so a broken
 * thumbnail never leaves its alt text spread over the card and its badges. Images from hosts
 * outside src/lib/image-hosts.ts skip the optimizer and load straight from their host.
 */
export function ArticleThumbnail({ fallback, alt, ...imageProps }: ArticleThumbnailProps) {
  const [failed, setFailed] = useState(false);

  if (failed) return <>{fallback}</>;

  const unoptimized =
    imageProps.unoptimized ?? (typeof imageProps.src === 'string' && !canOptimizeImage(imageProps.src));

  return <Image alt={alt} {...imageProps} unoptimized={unoptimized} onError={() => setFailed(true)} />;
}
