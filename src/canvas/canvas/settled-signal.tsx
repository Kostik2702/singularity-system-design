import { useNodesInitialized, useViewportStore } from '@xyflow/react';
import { useEffect, useRef } from 'react';
import type { SettledSignalProps } from '@/common/types/canvas/canvas';
import { useLatest } from '@/canvas/sheet-controller';

const SETTLED_QUIET_MS = 64;

/**
 * App nodes come with `measured`, so `useNodesInitialized()` is true from the first render and `onSettled`
 * comes `SETTLED_QUIET_MS` after mount. The wait stays as a safety net for nodes without `measured`.
 */
export function SettledSignal({ isEmpty, onSettled }: SettledSignalProps) {
  const [x, y, zoom] = useViewportStore((state) => state.transform);
  const isInitialized = useNodesInitialized();
  const latest = useLatest(onSettled);
  const isSaid = useRef(false);
  // an empty sheet has no fit to wait for
  const isReady = isEmpty || isInitialized;

  useEffect(() => {
    if (!isReady || isSaid.current) {
      return;
    }

    const timer = setTimeout(() => {
      isSaid.current = true;
      latest.current();
    }, SETTLED_QUIET_MS);

    return () => clearTimeout(timer);
  }, [isReady, x, y, zoom, latest]);

  return null;
}
