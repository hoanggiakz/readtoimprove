'use client';

import React, { useState } from 'react';
import Image, { type ImageProps } from 'next/image';

type ArticleThumbnailProps = Omit<ImageProps, 'onError'> & {
  /** Shown instead of the image when it fails to load (a dead link, a 404 from the image host). */
  fallback: React.ReactNode;
};

/**
 * A `next/image` that swaps to a placeholder when the image cannot be loaded, so a broken
 * thumbnail never leaves its alt text spread over the card and its badges.
 */
export function ArticleThumbnail({ fallback, alt, ...imageProps }: ArticleThumbnailProps) {
  const [failed, setFailed] = useState(false);

  if (failed) return <>{fallback}</>;

  return <Image alt={alt} {...imageProps} onError={() => setFailed(true)} />;
}
