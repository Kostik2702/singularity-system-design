import type { CaughtError } from './project-session';
import type { PostponingKind } from './session-context';

export interface AttemptOptions {
  postpones?: PostponingKind;
  /** The open schema stays open under the operation. Absent: it does when the operation `postpones`. */
  isSchemaKept?: boolean;
}

/** One operation, from its start to its end. */
export interface OperationRun {
  postpones: PostponingKind | undefined;
  /** Settles when the pointer that was down at its start is released. */
  held: Promise<void>;
  isFinished: boolean;
  thrown: CaughtError | null;
}

/** What a button that is down when an operation starts means for the screen. */
export interface OperationPress {
  /** The press that began the operation is still down. */
  isPressed: boolean;
  /** Another press holds the sheet, and the open schema stays. */
  isInHand: boolean;
}
