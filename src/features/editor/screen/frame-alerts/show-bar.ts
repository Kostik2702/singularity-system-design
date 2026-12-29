import { createContext, useContext, useLayoutEffect, type RefObject } from 'react';
import type { EditorNotice as ScreenNotice } from '../../../../common/types/features/editor/screen-notices';

/** Told by a bar that has just appeared, or has got a new message; nothing to do outside the area. */
export const ShowBar = createContext<(bar: HTMLElement) => void>(() => {});

export function useShowNewBar(bar: RefObject<HTMLDivElement | null>, message?: ScreenNotice) {
  const show = useContext(ShowBar);

  useLayoutEffect(() => {
    if (bar.current) {
      show(bar.current);
    }
  }, [show, bar, message]);
}
