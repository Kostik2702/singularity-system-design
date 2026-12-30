import { useReducer } from 'react';
import type { StoreBarProps } from '@/common/types/features/editor/screen/frame-alerts';
import { WarningBar } from './warning-bar';

/** A store lives for one opening of a schema: a bar closed for it stays closed that long. */
export function StoreBar({ store, closed, children }: StoreBarProps) {
  const [, redraw] = useReducer((times: number) => times + 1, 0);

  if (closed.has(store)) {
    return null;
  }

  function dismiss() {
    closed.add(store);
    redraw();
  }

  return <WarningBar onDismiss={dismiss}>{children}</WarningBar>;
}
