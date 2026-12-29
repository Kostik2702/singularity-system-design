import { useLayoutEffect, type RefObject } from 'react';

/**
 * `inert` takes the focus off only at the next frame: a key before it would still reach the node.
 */
export function useBlurWhenBusy(sheetRef: RefObject<HTMLElement | null>, isBusy: boolean) {
  useLayoutEffect(() => {
    if (isBusy && sheetRef.current?.contains(document.activeElement)) {
      (document.activeElement as HTMLElement).blur();
    }
  }, [sheetRef, isBusy]);
}
