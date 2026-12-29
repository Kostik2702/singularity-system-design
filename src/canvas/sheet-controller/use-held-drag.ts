import { useCallback, useRef, useState } from 'react';
import type { Point } from '@/common/types/canvas/point';
import { NO_DRAG } from '@/canvas/geometry';

/** `dragged` is as of the last render, `draggedRef` as of now. */
export function useHeldDrag() {
  const [dragged, setDragged] = useState<ReadonlyMap<string, Point>>(NO_DRAG);
  // A key press is told from the end of a drag by whether a stream came before, so the handler must read the
  // positions as of the last change, not render: the ref is written at once, unlike `useLatest`.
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
