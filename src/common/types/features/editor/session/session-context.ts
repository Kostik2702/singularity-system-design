import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import type { EditorNotice } from '@/common/types/features/editor/screen/screen-notices';
import type { ProjectWriteQueue } from '@/common/types/features/editor/screen/project-write-queue';
import type {
  HandedNodes,
  LaterNode,
  LeaveAnswer,
  OpenHold,
  PostponedWayOut,
  PressedOperation,
  ProjectSessionCallbacks,
  ProjectSessionState,
  ReversalEnd,
  WindowDraftRequest,
} from './project-session';

/** What the parts of a project session (`features/editor/session`) keep between their calls. */
export interface SessionContext {
  readonly storage: StorageAdapter;
  /** The schema that `start` opens by itself; `isLoading` says whether it is still awaited. */
  readonly firstId: string | undefined;
  readonly queue: ProjectWriteQueue;
  callbacks: ProjectSessionCallbacks;
  /** Replaced by every change: read it from the context anew after a wait or a change. */
  state: ProjectSessionState;
  listeners: Set<() => void>;
  readonly lost: LostSchemasContext;
  readonly awaited: AwaitedSchemaContext;
  readonly reversal: PendingReversalContext;
  readonly later: LaterNodesContext;
  readonly firstHold: FirstSchemaHoldContext;
  readonly operations: OperationsContext;
  readonly sessions: OpenSessionsContext;
  readonly question: LeaveQuestionContext;
  readonly unsaved: UnsavedWorkContext;
}

export interface LostSchemasContext {
  /** Lost schemas whose sheet this window wrote while `project.json` still has no entry of them. */
  unlisted: Set<string>;
  /** The lost schema the user asked to save: its return is not announced. */
  savingId: string | null;
}

export type LostSchemaSets = Pick<ProjectSessionState, 'removed' | 'returned'>;

export interface AwaitedSchemaContext {
  /** `null`: no schema is on its way. */
  arrived: (() => boolean) | null;
  /** The chosen schema on its way: the same one is not chosen twice. */
  heading: string | null;
  /** Confirmed deletions that have not ended, one entry each. */
  deleting: Set<Pick<ProjectSchemaEntry, 'id'>>;
  /** The schema the running way out opens: only its own end calls it off. */
  beingOpened: string | null;
  /** Schemas this window deleted: a second yes to the same question is done already. */
  deleted: Set<string>;
}

export interface AwaitingStop {
  /** The chosen schema is skipped: nothing is missed. */
  isSilent?: true;
}

export interface SupersedeOptions {
  /** By the close of the window: what already holds goes on holding. */
  isClosing?: true;
}

export interface PendingReversalContext {
  /** Null when no reversal waits, also once its schema or the screen is gone. */
  pending: Promise<ReversalEnd> | null;
  /**
   * The latest refused reversal and the latest notice; a postponed way out compares it with the one
   * at its choice.
   */
  refusal: ReversalEnd | null;
  notice: EditorNotice | null;
  /** Its schema or the screen is gone: waiters stop at once, and nothing of it is told. */
  drop: () => void;
}

export interface LaterNodesContext {
  /** Only a create, or a renaming begun by a press, keeps a palette type for later. */
  canTakeNodes: boolean;
  waiting: LaterNode[];
  /** The kept types, given to the session open once it is decided which one that is. */
  handed: HandedNodes | null;
}

export interface FirstSchemaHoldContext {
  holds: number;
  /**
   * Settles when the last holder let go and the press that made it let go is over. Null: never
   * held.
   */
  unheld: Promise<void> | null;
  lift: () => void;
}

export type PostponingKind = typeof NOTICE_KIND.create | typeof NOTICE_KIND.rename;

export type SchemaChangeKind = PostponingKind | typeof NOTICE_KIND.delete;

export interface OperationsContext {
  /** Settles also when the operation failed. */
  running: Promise<unknown>;
  /** Of a create, rename, delete or waited reversal. */
  failure: Error | null;
  /** Operations that ended without doing what was asked; a postponed way out reads it. */
  failureCount: number;
  /**
   * A way out clicked during an operation: it goes after it and the confirmed ones, unless a rename
   * or deletion failed since (`failureCount` at its choice).
   */
  postponed: PostponedWayOut | null;
  /**
   * Set while a press-begun operation runs: its click counts as chosen at the press, so before any
   * failure in between.
   */
  begunByPress: PressedOperation | null;
  /** The answer to the question, waiting for what runs and was confirmed to end. */
  answeredLater: (() => void) | null;
  /**
   * The running operation is a create or rename, so it may hold its end for a release of the
   * pointer.
   */
  isPostponing: boolean;
  /** Settles when the pointer down at the start of the running create or rename is released. */
  pointerHeld: Promise<void>;
  /**
   * Whether the open schema changed since the operation was asked for, at the press or the answer.
   */
  hasEditedSince: () => boolean;
  /** The press that began the running create or rename was on a control of the right column. */
  hasPressedControl: boolean;
  /** The holders of `holdOpen`. */
  openHolders: Set<OpenHold>;
  /**
   * Renames and deletions confirmed during an operation, run one by one after it. `shouldDrop`: never
   * run.
   */
  confirmed: ((shouldDrop?: true) => void)[];
  /** From an operation to the end of the last confirmed one, the ticks between them included. */
  isFollowing: boolean;
  /** The running creation asked nothing about unsaved changes: the open schema stayed. */
  isUnasked: boolean;
  /**
   * Presses seen when the latest creation was asked for: a later one is waited for before the
   * schema changes.
   */
  pressesAtCreate: number;
}

export interface OpenSessionsContext {
  /** The key of the latest session made. */
  keyCounter: number;
  /** The way out went through: a first schema read after it is not opened. */
  hasDeparted: boolean;
  /**
   * Set once the way out is decided: a late event of the mounted screen (a bend drag, a key) must
   * not change the document after its last write. Earlier moves stay.
   */
  isFrozen: boolean;
  /**
   * Sessions given up by "Don't save": nothing of them reaches the disk, by autosave or the final
   * flush of `close`, and the window guard counts them as saved.
   */
  discarded: Set<number>;
  /** A way out is under way: Delete must not take anything off a sheet shown as unavailable. */
  isDeparting: boolean;
}

export interface LeaveQuestionContext {
  /** Takes the answer of the one open question; null while none is open. */
  onAnswer: ((answer: LeaveAnswer) => void) | null;
  /** Stops following the saves made under the open question. */
  unwatchSaves: () => void;
}

export interface UnsavedWorkContext {
  /**
   * The window guard asks before the contracts view sees the same event, so the draft is put in
   * first.
   * See docs/code/editor-state.md.
   */
  flushDrafts: ((request: WindowDraftRequest) => void) | null;
}
