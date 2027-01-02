import type { WindowOnlyPart } from '@/common/types/editor/window-only-part';
import type { Point } from '@/common/types/canvas/point';
import type { Persistence } from '@/common/types/editor/persistence';
import type { EditorStore } from '@/common/types/editor/store';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { ProjectError, Project } from '@/common/types/storage/projects/project';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import type { DRAFT_FLUSH_REQUEST } from '@/common/constants/features/contracts/draft-flush-request';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { LEAVE_ANSWER } from '@/common/constants/features/editor/leave-answer';
import type { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import type {
  OpeningRemoval,
  EditorNotice,
  SheetAsideNotice,
} from '@/common/types/features/editor/screen/screen-notices';
import type { SessionContracts } from '@/common/types/features/editor/session-contracts/session-contracts';

/** One open schema: its own editor state (and so its own history) and its own saving. */
export interface Session {
  /** Changes with every opening, also of the same schema: it keys the React subtree. */
  key: number;
  schemaId: string;
  store: EditorStore;
  persistence: Persistence;
  /** Nothing of them is read or written until `enter`. */
  contracts: SessionContracts;
  /** How much the opening of the file left out; absent for a just created schema. */
  opened?: Readonly<Record<OpeningRemoval, number>>;
  /**
   * A way out and the close of the window wait for the reversal. Absent in a session put together
   * by hand.
   */
  trackReversal?(ended: Promise<ReversalEnd>): void;
}

/** How a reversal that waited for the contracts ended; it settles after its notice was shown. */
export interface ReversalEnd {
  notice: EditorNotice | null;
  /** The edge is not reversed: a way out that waits for it stops. */
  isRefused: boolean;
  /** `notice` was not shown as its sheet is gone: whoever stops on the refusal shows it. */
  isUntold: boolean;
}

/**
 * What the window asks of the contracts view draft: put it in (`leave`), keep it in its field while
 * the guard asks (`hold`), let go (`release`).
 */
export type WindowDraftRequest =
  | typeof DRAFT_FLUSH_REQUEST.leave
  | typeof DRAFT_FLUSH_REQUEST.hold
  | typeof DRAFT_FLUSH_REQUEST.release;

export type LeaveAnswer = ValueOf<typeof LEAVE_ANSWER>;

/** A palette type chosen while a schema was being created or renamed. */
export interface LaterNode {
  type: string;
  /** The screen point where the type was let go; absent: the middle of the sheet. */
  at?: Point;
}

export interface LeaveQuestion {
  name: string;
  /** The failed write with autosave on; null with autosave off. */
  error: Error | null;
  /**
   * Half of a linked step is on disk: the question offers no "Don't save", and `shouldDiscard` is
   * ignored. Absent counts as false.
   */
  hasHalfSavedLink?: boolean;
  /** `error` is of a write of the contracts alone. Absent counts as false. */
  hasRefusedContracts?: boolean;
  /** The part that is nowhere but in this window: the question names it. Absent: it speaks of the changes. */
  windowOnlyPart?: WindowOnlyPart;
}

/**
 * `error` is null also without a failure: the operation was refused as another one runs, or the
 * user answered "Cancel" before leaving the open schema.
 */
export type SchemaOperationResult = SchemaOperationDone | SchemaOperationFailed;

export interface SchemaOperationDone {
  ok: true;
}

export interface SchemaOperationFailed {
  ok: false;
  error: ProjectError | null;
}

export interface LostBarOptions {
  isAutosaveOn: boolean;
}

/** A new object whenever one of the fields changes. */
export interface ProjectSessionState {
  /** As the list shows it: without the schemas of `removed`, except the open one. */
  project: Project;
  /** Null while one is loading, when the project has none, or when opening failed. */
  session: Session | null;
  /**
   * The first schema is still awaited, or the neighbour of one deleted meanwhile is being opened.
   */
  isLoading: boolean;
  /** A switch, creation, deletion or leaving is under way: the sheet must not be edited. */
  isBusy: boolean;
  /**
   * The sheet and the right column stay open despite `isBusy`, so the press that began the create or
   * rename is carried through.
   */
  isUnlocked?: boolean;
  /**
   * True from the choice of another schema, or the deletion of the open one, until it opens or
   * fails to; a wait for a creation counts.
   */
  isSwitching?: boolean;
  /**
   * The latest such change did not happen: the chosen schema is not open, or the deleted one still
   * is.
   */
  isMissed?: boolean;
  notice: EditorNotice | null;
  /** Apart from `notice`: one `git pull` changes both files of a schema, and each has its bar. */
  sheetAside: SheetAsideNotice | null;
  /** Open while the user decides what happens to the unsaved changes of a schema about to be left. */
  leaveQuestion: LeaveQuestion | null;
  /**
   * Schemas removed from the project outside this window and not back yet; the open one can be
   * among them.
   */
  removed: ReadonlySet<string>;
  /**
   * Lost schemas that a sheet write of this window brought back, oldest first, until
   * `takeReturned`; one deleted or lost again drops out.
   */
  returned: readonly string[];
  /** The lost schema whose bar was closed: no bar for it until it is lost again. */
  hushed: string | null;
  /** The window guard is deciding, or the window is going: nothing new comes up over it. */
  isClosing: boolean;
}

export interface ProjectSessionCommands {
  report(notice: EditorNotice | null): void;
  /** Closes the bar of the copy of a sheet. */
  closeSheetAside(): void;
  select(id: string): void;
  create(name: string): Promise<SchemaOperationResult>;
  rename(id: string, name: string): Promise<SchemaOperationResult>;
  remove(id: string): Promise<SchemaOperationResult>;
  /**
   * Waits for a running save, without a limit, then asks about changes that would be lost.
   * See docs/code/editor-state.md.
   */
  leave(): void;
  /**
   * The first schema, once read, is not opened while held: the rebuilt screen would lose an open
   * name field or delete question. Returns the release.
   */
  holdFirst(): () => void;
  /**
   * The schema stays after a creation while held: what was begun over it would be lost.
   * See docs/code/editor-state.md.
   */
  holdOpen?(newer?: (isClosing?: true) => void): () => void;
  /**
   * Keeps a palette type for the schema open after the running create or rename; false: add it now.
   */
  addLater?(node: LaterNode): boolean;
  /** Whether `addLater` would keep a type now; keeps nothing. */
  canTakeLater?(): boolean;
  /** The kept types of the open session `key`, handed out once; null: none were handed to it. */
  takeLater?(key: number): LaterNode[] | null;
  /** Takes `id` out of `returned`: it was told, or is not to be. */
  takeReturned(id: string): void;
  /** Closes the bar of the lost open schema. */
  hush(): void;
  /** For the button of that bar: writes the lost open schema and does not announce its return. */
  saveLost(): void;
  /** Ignored while no question is open. */
  answerLeave(answer: LeaveAnswer): void;
  /**
   * One stable object that reads the CURRENT session. It outlives the screen: after `dispose` it
   * still waits for the final write and reports its result.
   */
  unsavedWork: SessionUnsavedWork;
}

export interface SessionUnsavedWork extends UnsavedWork {
  /**
   * Of a create, rename, delete or waited reversal: a new object each time, null before the first.
   */
  operationError(): Error | null;
  /**
   * Puts a half-typed queue name into the document before the window goes; null: no view. The view
   * brings it, as the editor cannot import the contracts feature statically.
   */
  setDraftFlusher(flush: ((request: WindowDraftRequest) => void) | null): void;
  /**
   * While the window guard asks, a half-typed name of a group > 1 stays in its field;
   * `releaseDrafts` follows a "Cancel".
   */
  holdDrafts(): void;
  releaseDrafts(): void;
}

export interface ProjectSession extends ProjectSessionCommands {
  getSnapshot(): ProjectSessionState;
  subscribe(listener: () => void): () => void;
  /** A screen passes new functions on a new render; they are read at the moment of use. */
  setCallbacks(callbacks: ProjectSessionCallbacks): void;
  /**
   * The read yields to the user: it waits for a running action and opens nothing once another
   * schema was opened or the first one deleted.
   */
  start(): void;
  /**
   * Closes the open session without waiting; it keeps writing and never rejects.
   * See docs/code/editor-state.md.
   */
  dispose(): void;
}

export interface ProjectSessionCallbacks {
  /** Read at every decision of the autosave. */
  isAutosaveOn: () => boolean;
  onLeave: () => void;
}

export interface ProjectSessionOptions extends ProjectSessionCallbacks {
  storage: StorageAdapter;
  initial: Project;
}

export interface WayOut {
  go(shouldDiscard: boolean): unknown;
  /** The schema it opens; absent: out of the project. */
  to?: string;
  /** It was called off after it was chosen. */
  isCalledOff?(): boolean;
}

/** A way out with `operations.failureCount` at its choice: a failure since then calls it off. */
export interface ChosenWayOut extends WayOut {
  failureCount: number;
}

export interface PostponedWayOut extends ChosenWayOut {
  run(): void;
}

export interface PressedOperation {
  presses: number;
  failureCount: number;
}

export interface OpenHold {
  newer?: (isClosing?: true) => void;
}

export interface HandedNodes {
  key: number;
  nodes: LaterNode[];
}

export interface CaughtError {
  error: unknown;
}

export interface OperationOptions extends Pick<WayOut, 'to' | 'isCalledOff'> {
  again?: () => void;
  postpones?: typeof NOTICE_KIND.create;
}
