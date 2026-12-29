import { useEffect, useRef, type RefObject } from 'react';

/**
 * A ref that holds `value` as of the last render. For a callback that must keep its identity while
 * the value changes: it reads the ref when it runs. The ref is written after the render is committed.
 */
export function useLatest<Value>(value: Value): RefObject<Value> {
  const ref = useRef(value);

  useEffect(() => {
    ref.current = value;
  }, [value]);

  return ref;
}
