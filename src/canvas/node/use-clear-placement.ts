import { useReactFlow } from '@xyflow/react';
import type { RefObject } from 'react';
import type { NodeCornerAt } from '@/common/types/canvas/node/keep-clear';
import { placeClear } from './keep-clear';

/**
 * Must be called below a `<CanvasProvider>`. The returned function measures `view` and `stamp` when called:
 * it is for event handlers, one call for one action.
 */
export function useClearPlacement(
  view: RefObject<Element | null>,
  stamp: RefObject<Element | null>,
): () => NodeCornerAt {
  const { screenToFlowPosition } = useReactFlow();

  return () =>
    placeClear(view.current, stamp.current, (screen) =>
      screenToFlowPosition(screen, { snapToGrid: false }),
    );
}
