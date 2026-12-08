import { useReactFlow } from '@xyflow/react';
import {
  createContext,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import type { EditorCommand } from '../editor';
import { newId } from '../model';
import { useTranslation } from '../i18n';
import type { PathPoint } from './edge-path';
import { HANDLE_SIZE } from './metrics';
import { movedWaypoint, nudgedWaypoint, snapPoint, withoutWaypoint } from './waypoint-edit';

/** How the handles send a command: the sheet dispatches it and reports a rejection. `gesture` is of one drag. */
export type WaypointCommandSender = (
  command: EditorCommand,
  options?: { gesture?: string },
) => void;

/** Set by the sheet; an edge drawn without it (outside a sheet) has no handles and no double-click to add one. */
export const WaypointCommandContext = createContext<WaypointCommandSender | null>(null);

interface Drag {
  pointerId: number;
  gesture: string;
  index: number;
  /** The bends as they were when the pointer went down: every move is made from them, not from the last move. */
  start: readonly PathPoint[];
}

export interface WaypointHandlesProps {
  edgeId: string;
  waypoints: readonly PathPoint[];
  send: WaypointCommandSender;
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
export function WaypointHandles({ edgeId, waypoints, send }: WaypointHandlesProps) {
  const { t } = useTranslation();
  const { screenToFlowPosition } = useReactFlow();
  const drag = useRef<Drag | null>(null);

  const at = (event: { clientX: number; clientY: number }) =>
    snapPoint(screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false }));
  const set = (next: readonly PathPoint[], gesture?: string) =>
    send(
      { type: 'setEdgeWaypoints', id: edgeId, waypoints: next },
      gesture === undefined ? undefined : { gesture },
    );

  const remove = (index: number, element: Element) => {
    // after Delete the focus must not fall back to the page: the edge is still selected, and the
    // next Delete there would remove the edge. It goes to the neighbour, else to the edge.
    const siblings = element.parentElement?.querySelectorAll<SVGElement>('[data-waypoint-index]');
    const neighbour = index === waypoints.length - 1 ? siblings?.[index - 1] : undefined;
    (
      neighbour ??
      (waypoints.length === 1 ? element.closest<SVGElement>('.react-flow__edge') : null)
    )?.focus();
    set(withoutWaypoint(waypoints, index));
  };

  const onPointerDown = (event: PointerEvent<SVGGElement>, index: number) => {
    if (event.button !== 0) return;
    drag.current = { pointerId: event.pointerId, gesture: newId('g'), index, start: waypoints };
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
      drag.current = null;
      return;
    }
    set(movedWaypoint(current.start, current.index, at(event)), current.gesture);
  };

  const onPointerEnd = (event: PointerEvent<SVGGElement>) => {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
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
