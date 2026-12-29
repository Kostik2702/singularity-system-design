import type { KeyboardEvent } from 'react';

/** The `keyCode` of a key press that an input method took for itself. */
const IME_KEY_CODE = 229;

/**
 * Two signs of an IME, as Radix checks them: WebKit sends the closing Enter after the composition
 * has ended, without `isComposing`, only with `keyCode` 229.
 */
export function isComposingKey(event: KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.keyCode === IME_KEY_CODE;
}
