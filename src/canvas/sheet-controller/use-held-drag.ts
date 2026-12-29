import { useCallback, useRef, useState } from 'react';
import type { Point } from '@/common/types/canvas/point';
import { NO_DRAG } from '@/canvas/geometry';

/** The positions of the nodes being dragged: `dragged` as of the last render, `draggedRef` as of now. */
export function useHeldDrag() {
  const [dragged, setDragged] = useState<ReadonlyMap<string, Point>>(NO_DRAG);
  // The handler tells a key press from the end of a drag by whether a stream came before, so it
  // must read the held positions as of the last change, not as of the last render. That is why this
  // is written at once, not after the render like `useLatest`.
  const draggedRef = useRef(dragged);
  const updateDragged = useCallback(
    (update: (previous: ReadonlyMap<string, Point>) => ReadonlyMap<string, Point>) => {
      draggedRef.current = update(draggedRef.current);
      setDragged(draggedRef.current);
    },
    [],
  );

  return { dragged, draggedRef, updateDragged };
}
