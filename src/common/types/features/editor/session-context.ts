import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { NOTICE_KIND } from '@/common/constants/features/notice-kind';
import type { EditorNotice } from './screen-notices';
import type { ProjectWriteQueue } from './project-write-queue';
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
  /** The schema that `start` opens by itself; `loading` says whether it is still awaited. */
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
  /** Lost schemas whose sheet this window has written while `project.json` still has no entry of them (G-30). */
  unlisted: Set<string>;
  /** The lost schema that the user asked to save: its return is not told (G-27). */
  savingId: string | null;
}

/** The schemas known to be lost and those a write brought back, as the state tells them. */
export type LostSchemaSets = Pick<ProjectSessionState, 'removed' | 'returned'>;

export interface AwaitedSchemaContext {
  /** Whether the schema on its way has come; null: none is on its way (SSD-924). */
  arrived: (() => boolean) | null;
  /** The chosen schema that is on its way: the same one is not chosen twice (G-32). */
  heading: string | null;
  /** The deletions confirmed and not ended yet, one entry each. */
  deleting: Set<Pick<ProjectSchemaEntry, 'id'>>;
  /** The schema that the way out under way opens: nothing calls it off but its own end. */
  beingOpened: string | null;
  /** Schemas this window has deleted: a second yes to the same question is done already (SSD-905). */
  deleted: Set<string>;
}

export interface AwaitingStop {
  /** The chosen schema is passed over: nothing is missed. */
  isSilent?: true;
}

export interface SupersedeOptions {
  /** By the close of the window: what already holds goes on holding. */
  isClosing?: true;
}

export interface PendingReversalContext {
  /** The reversal that waits for the contracts; null when none, also once its schema or the screen is gone. */
  pending: Promise<ReversalEnd> | null;
  /** The latest refused one (a postponed way out compares it with the one at its choice) and the latest notice. */
  refusal: ReversalEnd | null;
  notice: EditorNotice | null;
  /** Its schema or the screen is gone: whoever waits for it stops at once, and nothing of it is told. */
  drop: () => void;
}

export interface LaterNodesContext {
  /** A create, or a renaming begun by a press: only these keep a type of the palette for later (SSD-837). */
  takesNodes: boolean;
  waiting: LaterNode[];
  /** The kept types, given to the session that is open once it is decided which one that is. */
  handed: HandedNodes | null;
}

export interface FirstSchemaHoldContext {
  holds: number;
  /** Settles when the last holder let go, and the press that made it let go is over (SSD-382). Null: never held. */
  unheld: Promise<void> | null;
  lift: () => void;
}

/** The operations that may hold their end for a release of the pointer. */
export type PostponingKind = typeof NOTICE_KIND.create | typeof NOTICE_KIND.rename;

/** A change of a schema of the project, whose failure is told. */
export type SchemaChangeKind = PostponingKind | typeof NOTICE_KIND.delete;

export interface OperationsContext {
  /** The running select / create / rename / remove / leave; settles also when it failed. */
  running: Promise<unknown>;
  /** The latest failure of create / rename / delete or of a waited reversal. */
  failure: Error | null;
  /** Counts the operations that ended without doing what was asked; a postponed way out reads it (SSD-382). */
  failureCount: number;
  /**
   * The way out clicked while an operation ran: it goes after it and what was confirmed, unless a renaming or a
   * deletion failed since it was chosen (`failureCount` of the way out: the one of that moment).
   */
  postponed: PostponedWayOut | null;
  /**
   * Set while the running operation is one a press began. The click of that press was chosen at the press, so
   * before a failure that came in between (SSD-382).
   */
  begunByPress: PressedOperation | null;
  /** The answer to the question, waiting for the end of what runs and was confirmed (SSD-949, G-24). */
  answeredLater: (() => void) | null;
  /** The running operation is a create / rename, so it may hold its end for a release of the pointer. */
  postponing: boolean;
  /** Settles when the pointer that was down at the start of the running create / rename is released. */
  pointerHeld: Promise<void>;
  /** Whether the open schema changed since the running operation was asked for: at the press, or at the answer. */
  editedSince: () => boolean;
  /** The press that began the running create / rename went to a control of the right column. */
  pressedControl: boolean;
  /** The holders of `holdOpen`. */
  openHolders: Set<OpenHold>;
  /** Renamings and deletions confirmed during an operation, run after it one by one (SSD-905). `drop`: never. */
  confirmed: ((drop?: true) => void)[];
  /** From an operation to the end of the last confirmed one, the ticks between them included. */
  following: boolean;
  /** The running creation asked nothing about the unsaved changes: the open schema stayed then (SSD-905). */
  unasked: boolean;
  /** The presses seen when the latest creation was asked for: a later one is waited for before the schema changes. */
  pressesAtCreate: number;
}

export interface OpenSessionsContext {
  /** The key of the latest session made. */
  keyCounter: number;
  /** The way out went through: a first schema read after it is not opened. */
  departed: boolean;
  /**
   * Set once the way out is decided (the window closes, or `leave` has saved and is about to hand over).
   * A late event of the screen that is still mounted (a bend drag, a key) must not change the document
   * after its last write. Moves that came BEFORE the decision stay (SSD-178).
   */
  frozen: boolean;
  /**
   * Sessions whose changes the user gave up ("Don't save"). Nothing of them reaches the disk any more,
   * whoever asks: neither the autosave nor the final flush of `close` (it writes while autosave is on),
   * and the guard of the window no longer counts them as unsaved.
   */
  discarded: Set<number>;
  /**
   * A way out is under way (it waits for a save, saves, or opens what comes next): Delete must not take
   * anything off a sheet that is shown as unavailable (FR-7).
   */
  departing: boolean;
}

export interface LeaveQuestionContext {
  /** The one open question: what to do with its answer. Null while none is open. */
  onAnswer: ((answer: LeaveAnswer) => void) | null;
  /** Stops following the saves made under the open question. */
  unwatchSaves: () => void;
}

export interface UnsavedWorkContext {
  /**
   * The guard of the window (`beforeunload` on the window, Tauri's close request) asks before the draft of the
   * contracts view reacts to the same event, so it is put into the document first, by whichever question
   * comes first: group 1 is fixed, group > 1 is not put in (it goes away with the window, as "Revert") and stays
   * in its field while the guard asks, so that "Cancel" keeps it (SSD-552, SSD-587).
   */
  flushDrafts: ((request: WindowDraftRequest) => void) | null;
}
