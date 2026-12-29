import { useReactFlow } from '@xyflow/react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Point } from '../../common/types/canvas/point';
import type {
  BendDragContext,
  SheetWatch,
  WaypointDrag,
  WaypointHandlesProps,
} from '../../common/types/canvas/waypoint-handles';
import { samePoints } from '../../model';
import { holdBendDrag } from '../bend-drag';
import { endDrag } from './drag-handlers';

/** The drag of a bend of one edge: its state, what ends it from outside, and what its handlers read. */
export function useBendDrag({ edgeId, waypoints, send, onMoving }: WaypointHandlesProps) {
  const { screenToFlowPosition } = useReactFlow();
  const drag = useRef<WaypointDrag | null>(null);
  const sheetWatch = useRef<SheetWatch | null>(null);

  // handles that go away in the middle of a drag (the edge is no longer selected) end it
  useEffect(() => {
    const current = drag;

    return () => {
      if (!current.current?.moving) {
        return;
      }

      holdBendDrag(false);
      onMoving(false);
    };
  }, [onMoving]);
  useEffect(() => {
    const current = drag;
    const watch = sheetWatch;

    return () => {
      current.current = null;
      watch.current?.end();
    };
  }, []);

  // Compared as the bends arrive, not at the next move: a change can be taken back before that.
  const shown = useRef<readonly Point[]>(waypoints);
  const context: BendDragContext = {
    edgeId,
    waypoints,
    send,
    onMoving,
    screenToFlowPosition,
    drag,
    sheetWatch,
    shown,
  };

  useLayoutEffect(() => {
    endOnForeignChange(context);
  });

  return context;
}

/** Ends the drag when the bends changed and the change is not one the drag has sent. */
function endOnForeignChange(context: BendDragContext): void {
  const before = context.shown.current;

  context.shown.current = context.waypoints;
  const current = context.drag.current;

  if (current === null || samePoints(before, context.waypoints)) {
    return;
  }

  // From the end: a command is in the store at once, so what is shown is the last of the equal sends.
  const own = current.sent.map((sent) => samePoints(sent, context.waypoints)).lastIndexOf(true);

  if (own < 0) {
    endDrag(context);
  } else {
    current.sent.splice(0, own + 1);
  }
}
