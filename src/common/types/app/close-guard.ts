import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { CLOSE_ANSWER } from '@/common/constants/app/close-answer';
import type { CLOSE_QUESTION } from '@/common/constants/app/close-question';
import type { CloseRequest } from './platform';

/** `wait` answers the question "the wait is long, close anyway?"; there `discard` means "close anyway". */
export type CloseAnswer = ValueOf<typeof CLOSE_ANSWER>;

/** Which question is open: `slow` — the wait for the writes is long; `operation` — an operation failed. */
export type CloseQuestion = typeof CLOSE_QUESTION.slow | typeof CLOSE_QUESTION.operation;

export interface CloseGuardState {
  open: boolean;
  /** A write is under way: the answers wait. */
  busy: boolean;
  /** The last write failed and the changes are still unsaved; for `operation`, the failed operation. */
  error: Error | null;
  /** Absent: the usual question about unsaved changes. */
  kind?: CloseQuestion;
  /** Present (true) only for the usual question while half of a linked step is on disk (С-27): no "discard". */
  linkedHalfSaved?: true;
  /** Present (true) only when `error` is of a write of the contracts alone. */
  contractsRefused?: true;
}

export interface CloseGuardOptions {
  /**
   * The unsaved work of the screen. An operation error that appears while the window waits is asked
   * about, because the screen that would show it is about to go away.
   */
  getWork(): UnsavedWork | null;
  /** Read at the moment of the request, not once. */
  getAutosave(): boolean;
  /**
   * Resolves when the writes queued by the app itself (the settings file) are done. Optional: without
   * it only the unsaved work is waited for. Must not hang on a failed write: report it and resolve.
   */
  whenIdle?(): Promise<void>;
}

export interface CloseGuard {
  getState(): CloseGuardState;
  subscribe(listener: () => void): () => void;
  /** The user's answer to the open question; ignored while no question is open or a write is running. */
  answer(answer: CloseAnswer): void;
  /** The window asks to close. It closes when this settles without `preventDefault()`. */
  onCloseRequest(request: CloseRequest): Promise<void>;
  /** The page is going away (browser). */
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
export type PatientWait<T> = FinishedWait<T> | AbandonedWait;

export interface FinishedWait<T> {
  done: true;
  value: T;
}

export interface AbandonedWait {
  done: false;
}

/** What lives between the close requests of one window. */
export interface CloseGuardContext {
  readonly getWork: CloseGuardOptions['getWork'];
  readonly getAutosave: CloseGuardOptions['getAutosave'];
  readonly whenIdle: CloseGuardOptions['whenIdle'];
  state: CloseGuardState;
  deciding: boolean;
  /** Takes the answer to the open question; null while none is open. */
  waiting: ((answer: CloseAnswer) => void) | null;
  /** The work frozen by a decision to close, until the window is gone or the close fails. */
  readonly frozenWork: Set<UnsavedWork>;
  /** The holds of the writes taken by "Don't save", for the same time. */
  readonly releases: Set<() => void>;
  readonly listeners: Set<() => void>;
}

/** One close request that found unsaved changes, and the work they are in. */
export interface Departure {
  readonly request: CloseRequest;
  readonly work: UnsavedWork;
}

/** The usual question while it is open. */
export interface UsualQuestion {
  readonly answered: Promise<CloseAnswer>;
  /** Stops following the writes; absent when the work does not tell of them. */
  unwatch: (() => void) | undefined;
  /** What the question says now of half of a linked step on disk. */
  halfSaved: boolean;
}
