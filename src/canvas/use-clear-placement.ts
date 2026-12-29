import { useReactFlow } from '@xyflow/react';
import type { RefObject } from 'react';
import type { NodeCornerAt } from '../common/types/canvas/keep-clear';
import { placeClear } from './keep-clear';

/**
 * Measures `view` and `stamp` when called and gives where the top-left corner of a node of a type goes
 * when it is centred on a point of the sheet but must not stand under `stamp` or outside `view`. Must be
 * called below a <CanvasProvider>. The function returned by the hook is for event handlers: one call
 * for one action.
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
