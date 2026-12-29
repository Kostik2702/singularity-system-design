import type { ChosenWayOut, LeaveAnswer, OperationOptions, Session } from './project-session';

/** The way out itself; `isDiscarding`: the user gave up the unsaved changes. */
export type DepartureStep<Result> = (isDiscarding: boolean) => Promise<Result> | Result;

/** One way out of the open schema, from its call to the settling of its promise. */
export interface SessionDeparture<Result> extends OperationOptions {
  go: DepartureStep<Result>;
  resolve: (done: Result | null) => void;
  reject: (reason: unknown) => void;
}

/** A way out that is not postponed and does not ask at once. */
export interface QuietDeparture<Result> extends SessionDeparture<Result> {
  /** The session that was open when it began. */
  current: Session | null;
  /** A reversal or a save was under way when it began. */
  isWaiting: boolean;
  /** The question was asked from its operation: the answer settles the promise. */
  isAsked: boolean;
}

/** An answer to the question of the unsaved changes, with what was known when it was asked. */
export interface LeaveReply<Result> {
  departure: SessionDeparture<Result>;
  answer: LeaveAnswer;
  /** `operations.failureCount` when the question was asked. */
  failureCount: number;
}

/** What an answer other than "Cancel" carries out. */
export interface AnsweredDeparture {
  way: ChosenWayOut;
  answer: LeaveAnswer;
  /** `way` failed or was called off since it was chosen: it is not gone, only the changes are written. */
  isStopped: boolean;
  /** Asks the same question once more. */
  askAgain: () => null;
}
