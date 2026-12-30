import type { RefObject } from 'react';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { EditorStore } from '@/common/types/editor/store';
import type { CanvasApi } from '@/common/types/canvas/canvas-api';
import type { NodeCornerAt } from '@/common/types/canvas/node/keep-clear';
import type { EditorSession } from '@/common/types/features/editor/session/editor-session';
import type { Session } from '@/common/types/features/editor/session/project-session';

/**
 * One per session, above the views, so it outlasts the sheet that started the wait. `isHeld` is
 * current at the call; `isPending` is what the screen draws.
 */
export interface ReversalGate {
  isPending: boolean;
  isHeld(): boolean;
  hold(isNextOpen: boolean): void;
}

export interface SessionCommandsInput {
  session: Session;
  /** A switch of the sheet is under way: no history moves and no node is added. */
  isBusy: boolean;
  report: EditorSession['report'];
  canvas: Pick<CanvasApi, 'screenToSheet'>;
  /** A new node goes to the middle of this element. */
  sheetRef: RefObject<HTMLElement | null>;
  /** Measures the page and gives `cornerAt` for one added node (`useClearPlacement`). */
  measureCorner: () => NodeCornerAt;
  /** Without it the hook keeps its own gate, which lasts only as long as the hook. */
  reversal?: ReversalGate;
}

export type ReverseEdgeHookInput = Pick<SessionCommandsInput, 'session' | 'report' | 'reversal'>;

export interface ReverseEdgeContext {
  readonly store: EditorStore;
  readonly session: Session;
  readonly report: EditorSession['report'];
  readonly isHeld: ReversalGate['isHeld'];
  readonly hold: ReversalGate['hold'];
  /** False once the sheet is gone: its notice would be a stranger's. */
  readonly isMounted: RefObject<boolean>;
}

/** Sends a command to the sheet; false: it was refused, and the refusal is told. */
export type CommandSender = (command: EditorCommand) => boolean;

export interface AddNodeContext extends Pick<
  SessionCommandsInput,
  'isBusy' | 'canvas' | 'sheetRef' | 'measureCorner'
> {
  store: EditorStore;
  send: CommandSender;
}

export interface InspectorCommandsInput {
  store: EditorStore;
  send: CommandSender;
  report: EditorSession['report'];
}
