import { useEffect, useRef, type KeyboardEvent } from 'react';
import { KEYBOARD_KEY } from '../../../common/constants/shared/keyboard-key';

const AUTOFOCUS_GRACE_MS = 400;

/** The project button takes the focus when the screen opens; the keys that opened it do not press it. */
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
  // The Enter that opened the project (a double press, a repeat) must not fall through to the button
  // that has just taken the focus and send the user straight back; a click and a later key still work.
  // An auto-repeat of that held Enter outlives the grace window (the repeat delay is ~0.5 s), so a
  // repeating keydown is swallowed regardless of time.
  const swallowEarlyKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const isPressKey = event.key === KEYBOARD_KEY.enter || event.key === KEYBOARD_KEY.space;

    if (isPressKey && (event.repeat || Date.now() - focusedAt.current < AUTOFOCUS_GRACE_MS)) {
      event.preventDefault();
    }
  };

  return { backRef, swallowEarlyKey };
}
