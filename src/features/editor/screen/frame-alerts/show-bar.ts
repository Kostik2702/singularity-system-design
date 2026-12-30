import { createContext, useContext, useLayoutEffect, type RefObject } from 'react';
import type { EditorNotice as ScreenNotice } from '@/common/types/features/editor/screen/screen-notices';

/** Called by a bar that has just appeared or got a new message; does nothing outside the area. */
export const ShowBar = createContext<(bar: HTMLElement) => void>(() => {});

export function useShowNewBar(bar: RefObject<HTMLDivElement | null>, message?: ScreenNotice) {
  const show = useContext(ShowBar);

  useLayoutEffect(() => {
    if (bar.current) {
      show(bar.current);
    }
  }, [show, bar, message]);
}
