import type { Point } from '@/common/types/canvas/point';
import type { Persistence } from '@/common/types/editor/persistence';
import type { EditorStore } from '@/common/types/editor/store';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { ProjectError, Project } from '@/common/types/storage/project';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import type { DRAFT_FLUSH_REQUEST } from '@/common/constants/features/draft-flush-request';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { LEAVE_ANSWER } from '@/common/constants/features/leave-answer';
import type { NOTICE_KIND } from '@/common/constants/features/notice-kind';
import type { OpeningRemoval, EditorNotice } from './screen-notices';
import type { SessionContracts } from './session-contracts';

/** One open schema: its own editor state (and so its own history) and its own saving. */
export interface Session {
  /** Changes with every opening, also of the same schema: keys the React subtree. */
  key: number;
  schemaId: string;
  store: EditorStore;
  persistence: Persistence;
  /** The contracts of this schema: nothing of them is read or written until `enter` (NFR-23). */
  contracts: SessionContracts;
  /** How much the opening of the file left out; absent for a schema that was just created. */
  opened?: Readonly<Record<OpeningRemoval, number>>;
  /**
   * Hands over the reversal that waits for the contracts: a way out and the close of the window wait for it
   * (SSD-822). Absent in a session put together by hand.
   */
  trackReversal?(ended: Promise<ReversalEnd>): void;
}

/** How a reversal that waited for the contracts ended; it settles after its notice was shown. */
export interface ReversalEnd {
  notice: EditorNotice | null;
  /** The edge is still there and is not reversed: a way out that waits for it stops. */
  refused: boolean;
  /** `notice` was not shown, its sheet is gone: whoever stops on the refusal shows it. */
  untold: boolean;
}

/** The three answers of the question asked before the open schema is left with changes that would be lost. */
/** What the window asks of the draft of the contracts view: put it in (`leave`), keep it in its field while the guard asks (`hold`), let go (`release`). */
export type WindowDraftRequest =
  | typeof DRAFT_FLUSH_REQUEST.leave
  | typeof DRAFT_FLUSH_REQUEST.hold
  | typeof DRAFT_FLUSH_REQUEST.release;

export type LeaveAnswer = ValueOf<typeof LEAVE_ANSWER>;

/** A type of the palette chosen while a schema was being created or renamed (SSD-878). */
export interface LaterNode {
  type: string;
  /** The point of the screen where the type was let go; absent: the middle of the sheet. */
  at?: Point;
}

export interface LeaveQuestion {
  /** The current name of the open schema. */
  name: string;
  /** The error of the write that failed (autosave on); null when autosave is off. */
  error: Error | null;
  /**
   * Half of a linked step is on disk (С-27): the question offers no "Don't save", and `discard` is ignored.
   * Absent counts as false.
   */
  linkedHalfSaved?: boolean;
  /** `error` is of a write of the contracts alone. Absent counts as false. */
  contractsRefused?: boolean;
}

/**
 * How create / rename / remove ended, for the caller that waits on it. `error` is null when the
 * operation did not run to the end without failing: it was refused (another one is running) or the
 * user answered "Cancel" to the question before leaving the open schema.
 */
export type SchemaOperationResult = SchemaOperationDone | SchemaOperationFailed;

export interface SchemaOperationDone {
  ok: true;
}

export interface SchemaOperationFailed {
  ok: false;
  error: ProjectError | null;
}

/** What the screen draws; a new object whenever one of the fields changes. */
export interface ProjectSessionState {
  /** As the list shows it: without the schemas of `removed`, the open one excepted (SSD-835). */
  project: Project;
  /** The open schema; null while one is loading, when the project has none, or when opening failed. */
  session: Session | null;
  /** The first schema is still awaited, or the neighbour is being opened after it was deleted meanwhile. */
  loading: boolean;
  /** A switch, creation, deletion or leaving is under way: the sheet must not be edited meanwhile. */
  busy: boolean;
  /**
   * The sheet and the right column are open although `busy`: what the press that began the running create / rename
   * started is carried through (SSD-878).
   */
  unlocked?: boolean;
  /**
   * Another schema is on its way: from the choice of it, or the deletion of the open one, until it opens or does
   * not, the wait for a creation included (SSD-924).
   */
  switching?: boolean;
  /** The latest such change did not happen: the schema chosen is not open, or the deleted one still is. */
  missed?: boolean;
  notice: EditorNotice | null;
  /** Open while the user decides what happens to the unsaved changes of a schema about to be left. */
  leaveQuestion: LeaveQuestion | null;
  /**
   * The schemas known to be lost: removed from the project outside this window and not back yet (SSD-835). The open
   * one can be among them.
   */
  removed: ReadonlySet<string>;
  /**
   * The lost schemas that a write of their sheet by this window brought back, oldest first, each until `takeReturned`;
   * one that is deleted or lost again drops out.
   */
  returned: readonly string[];
  /** The lost schema whose bar was closed: no bar for it until it is lost again (FR-12). */
  hushed: string | null;
  /** The guard of the window is deciding, or the window is going: nothing new comes up over it (FR-21). */
  closing: boolean;
}

export interface ProjectSessionCommands {
  report(notice: EditorNotice | null): void;
  select(id: string): void;
  create(name: string): Promise<SchemaOperationResult>;
  rename(id: string, name: string): Promise<SchemaOperationResult>;
  remove(id: string): Promise<SchemaOperationResult>;
  /**
   * Leaves the project screen. A save under way is waited for first, without a time limit. Then, changes that
   * would be lost (autosave off, or a write that failed) are asked about (`leaveQuestion`); otherwise it saves
   * what is unsaved and calls `onLeave`. `select` and `create` do the same before they drop the open schema.
   */
  leave(): void;
  /**
   * The first schema, once read, is not opened while this is held: a name field or the delete question of the list is
   * open, and the screen rebuilt at the opening would lose it (SSD-870). Returns the release.
   */
  holdFirst(): () => void;
  /**
   * The open schema stays after a creation while this is held: something begun over it would be lost (SSD-905).
   * `newer` is told that something else was chosen since: another holder, or a way out; `closing`: the close of the
   * window, where what already holds goes on holding. Returns the release.
   */
  holdOpen?(newer?: (closing?: true) => void): () => void;
  /** Keeps a type of the palette for the schema that is open after the running create / rename; false: add it now. */
  addLater?(node: LaterNode): boolean;
  /** Whether `addLater` would keep a type at this moment; keeps nothing. */
  takesLater?(): boolean;
  /** The kept types for the open session `key`, handed out once; null: none were handed to it. */
  takeLater?(key: number): LaterNode[] | null;
  /** Takes `id` out of `returned`: it was told, or is not to be. */
  takeReturned(id: string): void;
  /** Closes the bar of the lost open schema. */
  hush(): void;
  /** The button of that bar: writes the lost open schema, and its return is not told (FR-20, G-27). */
  saveLost(): void;
  /** The answer to `leaveQuestion`; ignored while no question is open. */
  answerLeave(answer: LeaveAnswer): void;
  /**
   * One stable object that always reads the CURRENT session; for the close guard of the window. It
   * outlives the screen: after `dispose` it still waits for the final write and reports its result.
   */
  unsavedWork: SessionUnsavedWork;
}

export interface SessionUnsavedWork extends UnsavedWork {
  /** The latest failure of create / rename / delete or of a waited reversal: a new object each time, null before the first. */
  operationError(): Error | null;
  /**
   * The contracts view hands over how to put the half-typed name or channel of a queue message into the
   * document (FR-98): the window is going away. null when the view is gone. The editor cannot import the
   * contracts feature statically (NFR-07), so the view brings it.
   */
  setDraftFlusher(flush: ((request: WindowDraftRequest) => void) | null): void;
  /**
   * The guard of the window is deciding: a half-typed name of a group > 1 stays in its field until the answer
   * (FR-98); `releaseDrafts` after a "Cancel". Optional for the guard, which calls them when present.
   */
  holdDrafts(): void;
  releaseDrafts(): void;
}

export interface ProjectSession extends ProjectSessionCommands {
  getSnapshot(): ProjectSessionState;
  /** Calls `listener` after every change of the state. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Replaces `getAutosave` and `onLeave` (a screen passes new functions on a new render); read at the moment of use. */
  setCallbacks(callbacks: ProjectSessionCallbacks): void;
  /**
   * Opens the first schema of the project, if it has one. The read holds up no action of the user, and it
   * yields to them: it waits for the running one, and opens nothing once another schema was opened or the
   * first one deleted.
   */
  start(): void;
  /**
   * The screen goes away. The open session is closed without waiting: `close` detaches its timer and
   * store at once and, with autosave on, writes until the schema is clean (also what was edited while
   * an earlier write ran) or a write fails. It never rejects; the error stays in `lastError` of the
   * session, which `unsavedWork` still reads.
   */
  dispose(): void;
}

export interface ProjectSessionCallbacks {
  /** Read at the moment of every decision of the autosave. */
  getAutosave: () => boolean;
  onLeave: () => void;
}

export interface ProjectSessionOptions extends ProjectSessionCallbacks {
  storage: StorageAdapter;
  initial: Project;
}

/** Where a way out goes, as the answer to the question of the unsaved changes needs it. */
export interface WayOut {
  go(discard: boolean): unknown;
  /** The schema it opens; absent: out of the project. */
  to?: string;
  /** It was called off after it was chosen. */
  off?(): boolean;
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
  newer?: (closing?: true) => void;
}

export interface HandedNodes {
  key: number;
  nodes: LaterNode[];
}

export interface CaughtError {
  error: unknown;
}

export interface OperationOptions extends Pick<WayOut, 'to' | 'off'> {
  again?: () => void;
  postpones?: typeof NOTICE_KIND.create;
}
