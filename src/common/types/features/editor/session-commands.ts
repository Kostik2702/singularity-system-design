import type { RefObject } from 'react';
import type { CanvasApi } from '../../canvas/canvas-api';
import type { NodeCornerAt } from '../../canvas/keep-clear';
import type { EditorSession } from './editor-session';
import type { Session } from './project-session';

/**
 * The wait of a reversal for the contracts, one for the session: it lives above the views, so it outlasts the
 * sheet that started it. `isHeld` is the guard (current at the call); `pending` is what the screen draws.
 */
export interface ReversalGate {
  pending: boolean;
  isHeld(): boolean;
  hold(next: boolean): void;
}

export interface SessionCommandsInput {
  session: Session;
  /** A switch of the sheet is under way: no history moves and no node is added meanwhile. */
  busy: boolean;
  report: EditorSession['report'];
  canvas: Pick<CanvasApi, 'screenToSheet'>;
  /** The element whose middle is where a new node goes. */
  sheetRef: RefObject<HTMLElement | null>;
  /** Measures the page and gives `cornerAt` for one added node (`useClearPlacement`). */
  measureCorner: () => NodeCornerAt;
  /** The gate of the session; without one the hook keeps its own, which lasts only as long as the hook. */
  reversal?: ReversalGate;
}
