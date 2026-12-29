import { useEffect, useRef, type RefObject } from 'react';

/**
 * The value as of the last render, for a callback that must keep its identity while the value changes. The
 * ref is written after the render is committed.
 */
export function useLatest<Value>(value: Value): RefObject<Value> {
  const ref = useRef(value);

  useEffect(() => {
    ref.current = value;
  }, [value]);

  return ref;
}
