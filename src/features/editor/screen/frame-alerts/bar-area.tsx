import { useCallback, useRef } from 'react';
import type { WarningBarProps } from '../../../../common/types/features/editor/frame-alerts';
import { ShowBar } from './show-bar';

/**
 * The yellow bars, with a scroll of their own: the sheet and the red bars below stay on the screen (SSD-914).
 * 31.7vh, not a third: the edge then cuts a line of text more often, which shows that there is more (G-7). The
 * scroll padding keeps the focus ring of a close button that Tab scrolled to inside the box.
 */
export function BarArea({ children }: Pick<WarningBarProps, 'children'>) {
  const box = useRef<HTMLDivElement>(null);
  // FR-6: the area goes to the start of the new bar, but not from under the focus (G-9). Not `scrollIntoView`:
  // that one moves the page too. The bars that are there from the start run their effect before React sets the
  // ref of the box, so they do not scroll it.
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
