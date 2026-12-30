import { useCallback, useRef } from 'react';
import type { WarningBarProps } from '@/common/types/features/editor/screen/frame-alerts';
import { ShowBar } from './show-bar';

/**
 * Scrolls by itself, so the sheet and the red bars stay on screen. 31.7vh cuts a line of text more
 * often than a third, showing there is more. Scroll padding keeps the focus ring inside.
 */
export function BarArea({ children }: Pick<WarningBarProps, 'children'>) {
  const box = useRef<HTMLDivElement>(null);
  // The area scrolls to a new bar, but not from under the focus. No `scrollIntoView`: it moves the
  // page too. Initial bars run their effect before the box has its ref, so they do not scroll.
  const show = useCallback((bar: HTMLElement) => {
    const area = box.current;

    if (!area || area.contains(document.activeElement)) {
      return;
    }

    area.scrollTop += bar.getBoundingClientRect().top - area.getBoundingClientRect().top;
  }, []);

  return (
    <ShowBar value={show}>
      <div
        ref={box}
        data-testid="warning-bars"
        className="max-h-[31.7vh] scroll-py-1.5 overflow-y-auto overscroll-contain"
      >
        {children}
      </div>
    </ShowBar>
  );
}
