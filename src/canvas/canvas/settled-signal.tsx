import { useNodesInitialized, useViewportStore } from '@xyflow/react';
import { useEffect, useRef } from 'react';
import type { SettledSignalProps } from '@/common/types/canvas/canvas';
import { useLatest } from '@/canvas/sheet-controller';

// How long the view must hold still before the sheet counts as placed.
const SETTLED_QUIET_MS = 64;

/**
 * Says `onSettled` once the view has held still for `SETTLED_QUIET_MS`. App nodes come with `measured` set
 * (flow-nodes.ts), so `useNodesInitialized()` is true from the first render and the signal comes that long
 * after mount. The wait stays as a safety net for nodes without `measured`.
 */
export function SettledSignal({ empty, onSettled }: SettledSignalProps) {
  const [x, y, zoom] = useViewportStore((state) => state.transform);
  const isInitialized = useNodesInitialized();
  const latest = useLatest(onSettled);
  const said = useRef(false);
  // an empty sheet has no fit to wait for
  const isReady = empty || isInitialized;

  useEffect(() => {
    if (!isReady || said.current) {
      return;
    }

    const timer = setTimeout(() => {
      said.current = true;
      latest.current();
    }, SETTLED_QUIET_MS);

    return () => clearTimeout(timer);
  }, [isReady, x, y, zoom, latest]);

  return null;
}
