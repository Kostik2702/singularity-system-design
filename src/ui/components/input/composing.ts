import type { KeyboardEvent } from 'react';

/**
 * Нажатие принадлежит составному вводу (IME), а не полю. Признаков два: WebKit шлёт завершающий Enter уже после
 * конца ввода, без `isComposing`, только с keyCode 229; так же проверяет Radix.
 */
export const isComposingKey = (event: KeyboardEvent): boolean =>
  event.nativeEvent.isComposing || event.keyCode === 229;
