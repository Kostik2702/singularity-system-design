import { useEffect, useRef, type KeyboardEvent } from 'react';
import { KEYBOARD_KEY } from '@/common/constants/shared/keyboard-key';

const AUTOFOCUS_GRACE_MS = 400;

export function useBackButtonFocus() {
  const backRef = useRef<HTMLButtonElement>(null);
  const focusedAt = useRef(0);

  // A screen swap removes the focused element; the project button takes the focus over from `body`.
  useEffect(() => {
    const active = document.activeElement;

    if (active === null || active === document.body) {
      backRef.current?.focus();
      focusedAt.current = Date.now();
    }
  }, []);

  // The Enter that opened the project must not reach the newly focused button and send the user
  // back. Auto-repeat outlives the grace window (~0.5 s), so a repeating keydown is swallowed.
  const swallowEarlyKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const isPressKey = event.key === KEYBOARD_KEY.enter || event.key === KEYBOARD_KEY.space;

    if (isPressKey && (event.repeat || Date.now() - focusedAt.current < AUTOFOCUS_GRACE_MS)) {
      event.preventDefault();
    }
  };

  return { backRef, swallowEarlyKey };
}
