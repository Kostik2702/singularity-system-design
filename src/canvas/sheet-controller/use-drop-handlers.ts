import { useCallback, type DragEvent, type RefObject } from 'react';
import type { Point } from '../../common/types/canvas/point';
import type { DropWiring } from '../../common/types/canvas/sheet-controller';
import { ID_PREFIX, newId } from '../../model';
import { placeClear } from '../keep-clear';
import { acceptsNodeDrag, handleDrop } from '../palette-drop';
import { useLatest } from './use-latest';

/** How the sheet takes a node dragged from the palette; `keepClearOf` lies over the sheet. */
export function useDropHandlers(
  { deps, getSchema, selectionDeps, screenToFlowPosition }: DropWiring,
  keepClearOf?: RefObject<Element | null>,
) {
  const onDragOver = useCallback((event: DragEvent) => {
    if (!acceptsNodeDrag(event)) {
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }, []);

  const keepClearRef = useLatest(keepClearOf);
  const onDrop = useCallback(
    (event: DragEvent) => {
      // the corner is snapped once, in handleDrop; snapping the pointer here too would add the errors up
      const toFlowPosition = (screenPoint: Point) =>
        screenToFlowPosition(screenPoint, { snapToGrid: false });

      handleDrop(event, {
        ...deps,
        getSchema,
        select: selectionDeps.select,
        toFlowPosition,
        newId: () => newId(ID_PREFIX.node),
        // the sheet is the element the handler is on; whatever lies over it hides a node under it
        cornerAt: placeClear(
          event.currentTarget,
          keepClearRef.current?.current ?? null,
          toFlowPosition,
        ),
      });
    },
    [deps, getSchema, selectionDeps, screenToFlowPosition, keepClearRef],
  );

  return { onDragOver, onDrop };
}
