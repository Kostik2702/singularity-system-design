import { useEffect, useRef, type FocusEvent } from 'react';

/**
 * Where the focus was going inside the column when the schema changed: a fast disk opens the new one between the blur
 * of a field and the focus of what comes next, and the project button of the new top bar takes it on the way (SSD-878).
 */
export function useKeptFocus(key: number | undefined) {
  const headingRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (headingRef.current?.isConnected) {
      headingRef.current.focus({ preventScroll: true });
    }

    headingRef.current = null;
  }, [key]);

  function keepTarget(event: FocusEvent<HTMLDivElement>) {
    const to = event.relatedTarget;

    headingRef.current = to instanceof HTMLElement && event.currentTarget.contains(to) ? to : null;
  }

  function dropTarget() {
    headingRef.current = null;
  }

  return { keepTarget, dropTarget };
}
