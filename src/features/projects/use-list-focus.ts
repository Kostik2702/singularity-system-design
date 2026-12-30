import { useEffect, useRef, type RefObject } from 'react';
import type { ProjectListState } from '@/common/types/features/projects/project-list';
import { LOAD_STATUS } from '@/common/constants/features/load-status';
import { DOM_SELECTOR } from '@/common/constants/shared/dom-selector';

/**
 * Once per visit, a focus that is nowhere goes to the first row you can open, else a create button,
 * so the keyboard starts from content. A window above the screen puts this off; after it the
 * question is asked again, as the window may have had nowhere to return the focus to.
 */
export function useListFocus(
  status: ProjectListState['status'],
  isWindowOpen: boolean,
): RefObject<HTMLElement | null> {
  const mainRef = useRef<HTMLElement>(null);
  const isFocusPlaced = useRef(false);

  useEffect(() => {
    if (isWindowOpen) {
      isFocusPlaced.current = false;

      return;
    }

    if (status === LOAD_STATUS.loading || isFocusPlaced.current) {
      return;
    }

    const place = () => {
      isFocusPlaced.current = true;
      focusFirst(mainRef.current);
    };

    if (document.querySelector(DOM_SELECTOR.dialog) === null) {
      place();

      return;
    }

    // A closing window is still here with the focus in it, and returns the focus in a zero timer of its
    // own. Two timers in a row come after that one, whichever was set first.
    let timer = setTimeout(() => {
      timer = setTimeout(place);
    });

    return () => clearTimeout(timer);
  }, [status, isWindowOpen]);

  return mainRef;
}

function focusFirst(main: HTMLElement | null): void {
  const active = document.activeElement;

  if (active !== null && active !== document.body) {
    return;
  }

  const target =
    main?.querySelector<HTMLElement>('[data-testid="project-row"]:not(:disabled)') ??
    main?.querySelector<HTMLElement>('[data-testid="create-project-empty"]') ??
    main?.querySelector<HTMLElement>('[data-testid="create-project"]');

  // A long list scrolled by hand stays where it is: in WebKit this also runs after a window opened by
  // a click, which gave its button no focus.
  target?.focus({ preventScroll: true });
}
