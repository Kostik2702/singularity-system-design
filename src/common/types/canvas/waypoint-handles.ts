import type { Point } from './point';
import type { WaypointCommandSender } from './sheet-context';

export interface WaypointDrag {
  pointerId: number;
  gesture: string;
  index: number;
  /** The bends as they were when the pointer went down: every move is made from them, not from the last move. */
  start: readonly Point[];
  /** What the drag has sent and `waypoints` has not shown yet: any other change of the bends is not its own. */
  sent: (readonly Point[])[];
  /** Whether the pointer has moved since it went down: only then is the line drawn plain (`onMoving`). */
  moving: boolean;
  /** Where the pointer was in the last event of the drag, in client px. */
  x: number;
  y: number;
}

export interface WaypointHandlesProps {
  edgeId: string;
  waypoints: readonly Point[];
  send: WaypointCommandSender;
  /** Told when a drag starts to move a bend and when it ends: the line is not looked for round the nodes meanwhile. */
  onMoving: (moving: boolean) => void;
}
