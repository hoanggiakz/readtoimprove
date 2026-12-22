'use client';

import React, { useEffect, useLayoutEffect } from 'react';

/**
 * Shared behaviour of the word cards in the reader: close on Escape (focus
 * goes back to the word) or on a click outside, and stay inside the viewport.
 *
 * The card opens under the word, aligned to its left edge; a word near the
 * right edge would otherwise push it off-screen and make the whole page scroll
 * sideways. Measured from the anchor, not the card, because the card's zoom-in
 * animation scales its bounding box while it opens.
 */
export function useAnchoredPopover(
  popoverRef: React.RefObject<HTMLElement | null>,
  onClose: () => void,
  triggerRef?: React.RefObject<HTMLElement | null>
) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        triggerRef?.current?.focus();
      }
    };

    const handleClickOutside = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node) &&
        (!triggerRef?.current || !triggerRef.current.contains(e.target as Node))
      ) {
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [onClose, popoverRef, triggerRef]);

  useLayoutEffect(() => {
    const popover = popoverRef.current;
    if (!popover) return;

    const place = () => {
      const anchor = popover.offsetParent;
      if (!(anchor instanceof HTMLElement)) return;
      const margin = 16;
      const viewportWidth = document.documentElement.clientWidth;
      const anchorLeft = anchor.getBoundingClientRect().left;
      const width = popover.offsetWidth;
      let left = 0;
      if (anchorLeft + width > viewportWidth - margin) left = viewportWidth - margin - width - anchorLeft;
      if (anchorLeft + left < margin) left = margin - anchorLeft;
      popover.style.left = `${left}px`;
    };

    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [popoverRef]);
}
