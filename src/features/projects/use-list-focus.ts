import { useEffect, useRef, type RefObject } from 'react';
import type { ProjectListState } from '../../common/types/features/projects/project-list';
import { LOAD_STATUS } from '../../common/constants/features/load-status';

/**
 * Once per visit, when the list is known, and only a focus that is nowhere: the first row you can open
 * (the project you just left is on top), else a create button. Not `body`, so the keyboard starts from
 * content. A window above the screen puts this off until it is gone, and after it the question is
 * asked again: it may have had nowhere to return the focus to. Returns the ref of the content.
 */
export function useListFocus(
  status: ProjectListState['status'],
  windowOpen: boolean,
): RefObject<HTMLElement | null> {
  const mainRef = useRef<HTMLElement>(null);
  const focused = useRef(false);

  useEffect(() => {
    if (windowOpen) {
      focused.current = false;

      return;
    }

    if (status === LOAD_STATUS.loading || focused.current) {
      return;
    }

    const place = () => {
      focused.current = true;
      focusFirst(mainRef.current);
    };

    if (document.querySelector('[role="dialog"]') === null) {
      place();

      return;
    }

    // A closing window is still here with the focus in it, and returns the focus in a zero timer of its
    // own. Two timers in a row come after that one, whichever was set first.
    let timer = setTimeout(() => {
      timer = setTimeout(place);
    });

    return () => clearTimeout(timer);
  }, [status, windowOpen]);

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
