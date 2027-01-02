import type { WindowOnlyPart } from '@/common/types/editor/window-only-part';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { CLOSE_ANSWER } from '@/common/constants/app/close-answer';
import type { CLOSE_QUESTION } from '@/common/constants/app/close-question';
import type { CloseRequest } from './platform';

/** `wait` answers the question "the wait is long, close anyway?"; there `discard` means "close anyway". */
export type CloseAnswer = ValueOf<typeof CLOSE_ANSWER>;

/** `slow`: the wait for the writes is long. `operation`: an operation failed. */
export type CloseQuestion = typeof CLOSE_QUESTION.slow | typeof CLOSE_QUESTION.operation;

export interface CloseGuardState {
  open: boolean;
  /** A write is under way: the answers wait. */
  isBusy: boolean;
  /** The last write failed and the changes are still unsaved; for `operation`, the failed operation. */
  error: Error | null;
  /** Absent: the usual question about unsaved changes. */
  kind?: CloseQuestion;
  /** Set only on the usual question while half of a linked step is on disk: it offers no "discard". */
  hasHalfSavedLink?: true;
  /** Present (true) only when `error` is of a write of the contracts alone. */
  hasRefusedContracts?: true;
  /** Set only on the usual question: the part that is nowhere but in this window, which the text names. */
  windowOnlyPart?: WindowOnlyPart;
}

export interface CloseGuardOptions {
  /**
   * An operation error that appears while the window waits is asked about here: the screen that would
   * show it is about to go away.
   */
  getWork(): UnsavedWork | null;
  /** Read at the moment of the request, not once. */
  isAutosaveOn(): boolean;
  /**
   * Resolves when the writes queued by the app itself (the settings file) are done. Optional: without
   * it only the unsaved work is waited for. Must not hang on a failed write: report it and resolve.
   */
  whenIdle?(): Promise<void>;
}

export interface CloseGuard {
  getState(): CloseGuardState;
  subscribe(listener: () => void): () => void;
  /** Ignored while no question is open or a write is running. */
  answer(answer: CloseAnswer): void;
  /** The window closes when this settles without `preventDefault()`. */
  onCloseRequest(request: CloseRequest): Promise<void>;
  onBeforeUnload(event: BeforeUnloadEvent): void;
  /**
   * The window was decided to close and the platform could not close it: the screen lives on, so the
   * freeze is taken back and the next request asks again.
   */
  onCloseFailed(): void;
}

export type UnsavedFailure = ReturnType<NonNullable<UnsavedWork['failure']>>;

export interface CloseGuardDialogProps {
  guard: CloseGuard;
}

/** How a wait that the user may give up on ended. */
export type PatientWait<Value> = FinishedWait<Value> | AbandonedWait;

export interface FinishedWait<Value> {
  isDone: true;
  value: Value;
}

export interface AbandonedWait {
  isDone: false;
}

export interface CloseGuardContext {
  readonly getWork: CloseGuardOptions['getWork'];
  readonly isAutosaveOn: CloseGuardOptions['isAutosaveOn'];
  readonly whenIdle: CloseGuardOptions['whenIdle'];
  state: CloseGuardState;
  isDeciding: boolean;
  /** Takes the answer to the open question; null while none is open. */
  waiting: ((answer: CloseAnswer) => void) | null;
  /** The work frozen by a decision to close, until the window is gone or the close fails. */
  readonly frozenWork: Set<UnsavedWork>;
  /** The holds of the writes taken by "Don't save", for the same time. */
  readonly releases: Set<() => void>;
  readonly listeners: Set<() => void>;
}

export interface Departure {
  readonly request: CloseRequest;
  readonly work: UnsavedWork;
}

export interface UsualQuestion {
  readonly answered: Promise<CloseAnswer>;
  /** Stops following the writes; absent when the work does not tell of them. */
  unwatch: (() => void) | undefined;
  /** What the question says now of half of a linked step on disk. */
  hasHalfSaved: boolean;
  /** What the question says now is nowhere but in this window. */
  windowOnlyPart: WindowOnlyPart | null;
}
