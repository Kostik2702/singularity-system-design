import type { ReactFlowInstance } from '@xyflow/react';
import type { RefObject } from 'react';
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

/** The element of the sheet and the handle the press fell on. */
export interface SheetPress {
  sheet: Element;
  handle: Element;
}

/** The hold of one drag on the sheet. */
export interface SheetWatch {
  /** Takes the listeners off at once. */
  remove: () => void;
  /** The drag is over: the listeners stay while another button is down. */
  end: () => void;
}

/** What the listeners of one watch share. */
export interface SheetWatchState {
  readonly handle: Element;
  readonly pointerId: number;
  readonly stray: (event: PointerEvent) => void;
  readonly remove: () => void;
  /** The buttons that are down, as `PointerEvent.buttons`. */
  held: number;
  /** The button of the last event, as `PointerEvent.button`. */
  changed: number;
  isOver: boolean;
}

/** What a handler reads of a pointer event: of React or of the sheet. */
export type DragPointer = Pick<PointerEvent, 'pointerId' | 'buttons' | 'clientX' | 'clientY'>;

/** What the handlers of the bends of one edge are given, made at each render. */
export interface BendDragContext {
  readonly drag: RefObject<WaypointDrag | null>;
  readonly sheetWatch: RefObject<SheetWatch | null>;
  readonly edgeId: string;
  readonly waypoints: readonly Point[];
  readonly send: WaypointCommandSender;
  readonly onMoving: (moving: boolean) => void;
  readonly screenToFlowPosition: ReactFlowInstance['screenToFlowPosition'];
  /** The bends as last rendered. */
  readonly shown: RefObject<readonly Point[]>;
}
