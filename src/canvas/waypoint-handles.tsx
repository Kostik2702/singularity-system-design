import { useReactFlow } from '@xyflow/react';
import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { ID_PREFIX, newId } from '../model';
import { useTranslation } from '../i18n';
import type { PathPoint } from './edge-path';
import { HANDLE_SIZE } from './metrics';
import { focusAfterRemoval } from './sheet-controller';
import type { WaypointCommandSender } from './sheet-context';
import { movedWaypoint, nudgedWaypoint, snapPoint, withoutWaypoint } from './waypoint-edit';

interface Drag {
  pointerId: number;
  gesture: string;
  index: number;
  /** The bends as they were when the pointer went down: every move is made from them, not from the last move. */
  start: readonly PathPoint[];
  /** Whether the pointer has moved since it went down: only then is the line drawn plain (`onMoving`). */
  moving: boolean;
}

export interface WaypointHandlesProps {
  edgeId: string;
  waypoints: readonly PathPoint[];
  send: WaypointCommandSender;
  /** Told when a drag starts to move a bend and when it ends: the line is not looked for round the nodes meanwhile. */
  onMoving: (moving: boolean) => void;
}

/**
 * The handles of the bends of the selected edge, drawn in the edge's own SVG so that Tab reaches them
 * right after the edge. Each stands at its point of the layout. A drag moves one of them to the
 * pointer, snapped to the grid, and is one history entry (one `gesture`); the arrow keys move the
 * focused one a grid step (Shift: `WAYPOINT_LARGE_STEP`), Delete / Backspace or a double click remove
 * it. The line is made again from the new points by `orthogonalPath` (flow-edge.tsx), so it stays
 * right-angled. The `nokey` class keeps React Flow from reading Delete on a handle as "delete the
 * selected edge".
 *
 * Every move of a drag goes to the store at once and nothing waits for the pointerup, so a drag that is
 * cut off (the window is closed, the screen is left) has already left its last position in the document,
 * where the final save finds it. The drag listens on the handle only (the pointer is captured there) and
 * ends at pointerup, pointercancel, a lost capture or a move with no button down.
 */
export function WaypointHandles({ edgeId, waypoints, send, onMoving }: WaypointHandlesProps) {
  const { t } = useTranslation();
  const { screenToFlowPosition } = useReactFlow();
  const drag = useRef<Drag | null>(null);

  // handles that go away in the middle of a drag (the edge is no longer selected) end it
  useEffect(() => {
    const current = drag;
    return () => {
      if (current.current?.moving) onMoving(false);
    };
  }, [onMoving]);

  const endDrag = () => {
    if (drag.current?.moving) onMoving(false);
    drag.current = null;
  };

  const at = (event: { clientX: number; clientY: number }) =>
    snapPoint(screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false }));
  const set = (next: readonly PathPoint[], gesture?: string) =>
    send(
      { type: 'setEdgeWaypoints', id: edgeId, waypoints: next },
      gesture === undefined ? undefined : { gesture },
    );

  const remove = (index: number, element: Element) => {
    focusAfterRemoval(element, index, waypoints.length);
    set(withoutWaypoint(waypoints, index));
  };

  const onPointerDown = (event: PointerEvent<SVGGElement>, index: number) => {
    if (event.button !== 0) return;
    drag.current = {
      pointerId: event.pointerId,
      gesture: newId(ID_PREFIX.gesture),
      index,
      start: waypoints,
      moving: false,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // jsdom has no pointer capture; a pointer that is not captured still reports its moves to the handle under it
    }
  };

  const onPointerMove = (event: PointerEvent<SVGGElement>) => {
    const current = drag.current;
    if (current === null || current.pointerId !== event.pointerId) return;
    // A move with no button down means the pointerup was lost (released outside the window, over a
    // dialog that came up in the middle of the drag): the drag is over, not continued by hovering.
    if (event.buttons === 0) {
      endDrag();
      return;
    }
    if (!current.moving) {
      current.moving = true;
      onMoving(true);
    }
    set(movedWaypoint(current.start, current.index, at(event)), current.gesture);
  };

  const onPointerEnd = (event: PointerEvent<SVGGElement>) => {
    if (drag.current?.pointerId === event.pointerId) endDrag();
  };

  const onKeyDown = (event: KeyboardEvent<SVGGElement>, index: number) => {
    const point = waypoints[index];
    if (point === undefined) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      remove(index, event.currentTarget);
      return;
    }
    const moved = nudgedWaypoint(point, event.key, event.shiftKey);
    if (moved === null) return;
    event.preventDefault();
    event.stopPropagation();
    set(movedWaypoint(waypoints, index, moved));
  };

  const onDoubleClick = (event: MouseEvent<SVGGElement>, index: number) => {
    event.stopPropagation();
    remove(index, event.currentTarget);
  };

  return (
    <>
      {waypoints.map((point, index) => (
        <g
          // by position: the handle that is dragged or focused stays the same element
          key={index}
          data-testid="canvas-waypoint"
          data-edge-id={edgeId}
          data-waypoint-index={index}
          role="button"
          tabIndex={0}
          aria-label={t('editor.canvas.waypoint', { index: index + 1, count: waypoints.length })}
          aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Delete"
          className="nopan nodrag nokey group cursor-move outline-none"
          style={{ pointerEvents: 'all' }}
          transform={`translate(${point.x} ${point.y})`}
          onPointerDown={(event) => onPointerDown(event, index)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onLostPointerCapture={onPointerEnd}
          onKeyDown={(event) => onKeyDown(event, index)}
          onDoubleClick={(event) => onDoubleClick(event, index)}
          // a click on the handle is not a click on the edge: with the multi-select key it would take the edge off the selection
          onClick={(event) => event.stopPropagation()}
        >
          <circle r={HANDLE_SIZE} fill="transparent" />
          <circle
            r={HANDLE_SIZE / 2}
            className="fill-node stroke-accent stroke-2 group-focus-visible:fill-accent"
          />
        </g>
      ))}
    </>
  );
}
