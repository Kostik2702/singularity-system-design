import { useReactFlow } from '@xyflow/react';
import type { RefObject } from 'react';
import type { Point } from './geometry';
import { placeClear } from './keep-clear';

/**
 * Where the top-left corner of a node of a type goes when it is centred on a point of the sheet but
 * must not stand under `stamp` or outside `view`. Must be called below a <CanvasProvider>. The
 * function is for event handlers: it reads the two elements when it is called, not when it is made.
 */
export function useClearPlacement(
  view: RefObject<Element | null>,
  stamp: RefObject<Element | null>,
): (center: Point, typeKey: string) => Point {
  const { screenToFlowPosition } = useReactFlow();
  return (center, typeKey) =>
    placeClear(center, typeKey, view.current, stamp.current, (screen) =>
      screenToFlowPosition(screen, { snapToGrid: false }),
    );
}
