import { useEffect, useRef, type RefObject } from 'react';

/** A new field is not rendered yet when it is added, so its name is focused after a later render. */
export function useNewFieldFocus(root: RefObject<HTMLDivElement | null>): (id: string) => void {
  const pendingFocusRef = useRef<string | null>(null);

  useEffect(() => focusNewField(root, pendingFocusRef));

  return (id) => {
    pendingFocusRef.current = id;
  };
}

function focusNewField(
  root: RefObject<HTMLDivElement | null>,
  pendingFocusRef: RefObject<string | null>,
): void {
  const id = pendingFocusRef.current;

  if (id === null) {
    return;
  }

  const input = Array.from(
    root.current?.querySelectorAll<HTMLInputElement>('[data-field-name]') ?? [],
  ).find((element) => element.dataset['fieldName'] === id);

  if (input === undefined) {
    return;
  }

  pendingFocusRef.current = null;
  input.focus();
}
