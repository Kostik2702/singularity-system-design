import type { SessionContext } from '@/common/types/features/editor/session-context';
import type { OperationOptions } from '@/common/types/features/editor/project-session';
import type {
  DepartureStep,
  SessionDeparture,
} from '@/common/types/features/editor/session-departure';
import { headToSchema, stopAwaiting } from '@/features/editor/session/awaited-schema';
import { supersede } from '@/features/editor/session/operations';
import { refusedSince } from '@/features/editor/session/pending-reversal';
import { pointer } from '@/features/editor/session/pointer';
import { askBeforeLeaving } from './question';
import { leaveQuietly } from './quiet';
import { isWorkAtStake } from './steps';

/**
 * Runs `go` (the way out of the open schema) after the question of its unsaved changes is settled.
 * A waiting reversal and a save under way are waited for first, without a time limit, and the rest is decided
 * after them, by what is unsaved and by the autosave setting of that moment (FR-5); with autosave off no save
 * is started by the way out. Autosave off and something unsaved: ask. Otherwise save quietly, and ask only when that fails (the
 * error goes into the question). The question is asked OUTSIDE `exclusive`: `flush` of the window
 * waits for the running operation, and an operation that waits for an answer would hang the close.
 * An answer starts its operation in the same breath (`answerLeave` calls `exclusive` at once), or at the
 * end of what runs and was confirmed, so `operations.running` holds it either way. It goes where the latest way out
 * chosen meanwhile goes, and nowhere when a rename or a deletion failed since that one was chosen (since the
 * question, if none).
 * Settles with what `go` returned, or `null` when `go` did not run (busy, "Cancel", unsaved changes left).
 * `again` runs the same way out once more; with it, a call that meets a running operation
 * is postponed to the end of that operation instead of being refused (SSD-382). `postpones`: this
 * departure is a creation: no way out takes its place.
 */
export function depart<Result = void>(
  context: SessionContext,
  go: DepartureStep<Result>,
  { again, postpones, to, off }: OperationOptions = {},
): Promise<Result | null> {
  return new Promise((resolve, reject) => {
    chooseWay(context, { go, again, postpones, to, off, resolve, reject });
  });
}

function chooseWay<Result>(context: SessionContext, departure: SessionDeparture<Result>): void {
  const { again, off } = departure;

  if (off?.()) {
    departure.resolve(null);

    return;
  }

  const canBePostponed =
    context.operations.following && again !== undefined && context.state.leaveQuestion === null;

  if (canBePostponed) {
    postpone(context, departure, again);
    departure.resolve(null);

    return;
  }

  if (context.state.busy || context.state.leaveQuestion !== null) {
    departure.resolve(null);

    return;
  }

  leaveOpenSchema(context, departure);
}

function leaveOpenSchema<Result>(
  context: SessionContext,
  departure: SessionDeparture<Result>,
): void {
  const current = context.state.session;
  // the autosave setting and the unsaved changes of now decide only when nothing is waited for
  const isWaiting =
    context.reversal.pending !== null || (current?.persistence.underWay() ?? null) !== null;

  // a creation asks only once the pointer is let go (SSD-878)
  if (!isWaiting && isWorkAtStake(context, current) && !isPressedCreation(departure)) {
    askBeforeLeaving(context, departure, null);

    return;
  }

  leaveQuietly(context, { ...departure, current, isWaiting, isAsked: false });
}

function isPressedCreation<Result>({ postpones }: SessionDeparture<Result>): boolean {
  return postpones !== undefined && pointer.pressed && pointer.fresh;
}

/** Keeps the way out until the running operation and what was confirmed have ended. */
function postpone<Result>(
  context: SessionContext,
  { go, to, off }: SessionDeparture<Result>,
  again: () => void,
): void {
  const { operations, reversal } = context;

  supersede(context);
  const failureCount = failureCountAtChoice(context);

  headAfterChoice(context, to, failureCount);
  const chosenAt = reversal.refusal;

  operations.postponed = {
    go,
    to,
    off,
    failureCount,
    run: () => {
      // a reversal refused since this choice keeps the user here; an earlier one does not (SSD-822)
      if (!refusedSince(context, chosenAt)) {
        again();
      }
    },
  };
}

function failureCountAtChoice({ operations }: SessionContext): number {
  const { begunByPress } = operations;

  return begunByPress?.presses === pointer.presses
    ? begunByPress.failureCount
    : operations.failureCount;
}

function headAfterChoice(
  context: SessionContext,
  to: string | undefined,
  failureCount: number,
): void {
  const { operations, awaited } = context;

  // the latest choice stands: a way out of the project calls the chosen schema off (the open one still to be
  // deleted stays awaited)
  if (to === undefined) {
    awaited.heading = null;
    stopAwaiting(context);

    return;
  }

  // chosen before a failure (at the press): off already, so it is not on its way
  if (failureCount !== operations.failureCount) {
    awaited.heading = null;

    return;
  }

  // the open one, chosen while nothing replaces it, is not on its way
  if (isOnItsWay(context, to)) {
    headToSchema(context, to);
  }
}

function isOnItsWay({ operations, awaited, state }: SessionContext, to: string): boolean {
  return awaited.arrived !== null || operations.postponing || to !== state.session?.schemaId;
}
