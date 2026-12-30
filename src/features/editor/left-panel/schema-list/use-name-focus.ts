import { useEffect, useRef, useState, type RefObject } from 'react';
import { isOverlayOpen } from '@/canvas';
import { DOM_EVENT } from '@/common/constants/shared/dom-event';
import type {
  NameFieldFocus,
  NameFieldSelection,
} from '@/common/types/features/editor/left-panel/name-editor';
import { isFocusFree } from '@/features/editor/left-panel/focus-row';

export function useNameFocus(isPending: boolean): NameFieldFocus {
  const ref = useRef<HTMLInputElement>(null);
  const hasBeenPending = useRef(false);
  const isMounted = useRef(false);
  // Under a window only a press confirms: one made past the field while the field is there
  const hasPressedPast = useRef(false);
  // The selection of the field while a window that nobody pressed for has its focus
  const [under, setUnder] = useState<NameFieldSelection | null>(null);

  useEffect(() => {
    if (under === null) {
      return;
    }

    return watchOverlayClose(() => {
      setUnder(null);
      ref.current?.focus();
      ref.current?.setSelectionRange(...under);
    });
  }, [under]);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  useEffect(() => {
    function notePress(event: Event) {
      hasPressedPast.current = event.target !== ref.current;
    }

    document.addEventListener(DOM_EVENT.pointerdown, notePress, true);

    return () => document.removeEventListener(DOM_EVENT.pointerdown, notePress, true);
  }, []);

  useEffect(() => {
    isMounted.current = true;

    return () => {
      isMounted.current = false;
    };
  }, []);

  // After a failed write the field gets the focus back. Not inside the commit (a focus event there
  // re-enters React), and not from whatever took the focus meanwhile (a dialog).
  useEffect(() => {
    const shouldRetry = hasBeenPending.current && !isPending;

    hasBeenPending.current = isPending;

    if (!shouldRetry) {
      return;
    }

    const timer = setTimeout(() => refocus(ref), 0);

    return () => clearTimeout(timer);
  }, [isPending]);

  return { ref, isMounted, hasPressedPast, setUnder };
}

/** Returns what stops the watch. */
function watchOverlayClose(onClose: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;

  function check() {
    if (timer !== undefined || isOverlayOpen()) {
      return;
    }

    // Two ticks: the window gives the focus back after the first one, and may select the whole text
    timer = setTimeout(() => {
      timer = setTimeout(() => {
        timer = undefined;

        if (!isOverlayOpen()) {
          onClose();
        }
      }, 0);
    }, 0);
  }

  const observer = new MutationObserver(check);

  observer.observe(document.body, { childList: true, subtree: true, attributes: true });
  check();

  return () => {
    observer.disconnect();
    clearTimeout(timer);
  };
}

function refocus(ref: RefObject<HTMLInputElement | null>) {
  if (isFocusFree() || document.activeElement === ref.current) {
    ref.current?.focus();
  }
}
