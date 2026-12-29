import type { KeyboardEvent } from 'react';

/** The `keyCode` of a key press that an input method took for itself. */
const IME_KEY_CODE = 229;

/**
 * Нажатие принадлежит составному вводу (IME), а не полю. Признаков два: WebKit шлёт завершающий Enter уже после
 * конца ввода, без `isComposing`, только с keyCode 229; так же проверяет Radix.
 */
export function isComposingKey(event: KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.keyCode === IME_KEY_CODE;
}
