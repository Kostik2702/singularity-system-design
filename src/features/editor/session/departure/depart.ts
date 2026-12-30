import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type { OperationOptions } from '@/common/types/features/editor/session/project-session';
import type {
  DepartureStep,
  SessionDeparture,
} from '@/common/types/features/editor/session/session-departure';
import { headToSchema, stopAwaiting } from '@/features/editor/session/awaited-schema';
import { supersede } from '@/features/editor/session/operations';
import { tellRefusalSince } from '@/features/editor/session/pending-reversal';
import { pointer } from '@/features/editor/session/pointer';
import { askBeforeLeaving } from './question';
import { leaveQuietly } from './quiet';
import { isWorkAtStake } from './steps';

/**
 * The one way out of the open schema: `go` runs once unsaved changes are settled. Resolves with
 * `null` when `go` did not run. See docs/code/editing-session.md.
 */
export function depart<Result = void>(
  context: SessionContext,
  go: DepartureStep<Result>,
  { again, postpones, to, isCalledOff }: OperationOptions = {},
): Promise<Result | null> {
  return new Promise((resolve, reject) => {
    chooseWay(context, { go, again, postpones, to, isCalledOff, resolve, reject });
  });
}

function chooseWay<Result>(context: SessionContext, departure: SessionDeparture<Result>): void {
  const { again, isCalledOff } = departure;

  if (isCalledOff?.()) {
    departure.resolve(null);

    return;
  }

  const canBePostponed =
    context.operations.isFollowing && again !== undefined && context.state.leaveQuestion === null;

  if (canBePostponed) {
    postpone(context, departure, again);
    departure.resolve(null);

    return;
  }

  if (context.state.isBusy || context.state.leaveQuestion !== null) {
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
  // The autosave setting and the unsaved changes of now decide only when nothing is waited for
  const isWaiting =
    context.reversal.pending !== null || (current?.persistence.underWay() ?? null) !== null;

  // A creation asks only once the pointer is let go
  if (!isWaiting && isWorkAtStake(context, current) && !isPressedCreation(departure)) {
    askBeforeLeaving(context, departure, null);

    return;
  }

  leaveQuietly(context, { ...departure, current, isWaiting, isAsked: false });
}

function isPressedCreation<Result>({ postpones }: SessionDeparture<Result>): boolean {
  return postpones !== undefined && pointer.isPressed && pointer.isFresh;
}

function postpone<Result>(
  context: SessionContext,
  { go, to, isCalledOff }: SessionDeparture<Result>,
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
    isCalledOff,
    failureCount,
    run: () => {
      // A reversal refused since this choice keeps the user here; an earlier one does not
      if (!tellRefusalSince(context, chosenAt)) {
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

  // The latest choice stands: a way out of the project calls the chosen schema off (the open one
  // still to be deleted stays awaited)
  if (to === undefined) {
    awaited.heading = null;
    stopAwaiting(context);

    return;
  }

  // Chosen before a failure (at the press): off already, so it is not on its way
  if (failureCount !== operations.failureCount) {
    awaited.heading = null;

    return;
  }

  // The open one, chosen while nothing replaces it, is not on its way
  if (isOnItsWay(context, to)) {
    headToSchema(context, to);
  }
}

function isOnItsWay({ operations, awaited, state }: SessionContext, to: string): boolean {
  return awaited.arrived !== null || operations.isPostponing || to !== state.session?.schemaId;
}
