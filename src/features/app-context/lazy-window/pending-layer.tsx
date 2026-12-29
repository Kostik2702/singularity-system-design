import type { MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import type { PendingLayerProps } from '../../../common/types/features/app-context/lazy-window';

/** The clear layer that closes the page to the mouse while the code of a window comes. */
export function PendingLayer({ ref, label }: PendingLayerProps) {
  // the focus stays where it is
  function handleMouseDown(event: MouseEvent) {
    event.preventDefault();
  }

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      data-testid="window-pending"
      className="fixed inset-0 z-50"
      onMouseDown={handleMouseDown}
    />,
    document.body,
  );
}
