import { useReducer } from 'react';
import type { StoreBarProps } from '../../../../common/types/features/editor/frame-alerts';
import { WarningBar } from './warning-bar';

/** A store lives from one opening of a schema to the next: a bar closed for it stays closed that long (SSD-910). */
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
