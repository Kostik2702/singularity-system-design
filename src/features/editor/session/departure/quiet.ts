import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type { QuietDeparture } from '@/common/types/features/editor/session/session-departure';
import { attempt, shouldStay } from '@/features/editor/session/operations';
import { tellRefusalSince } from '@/features/editor/session/pending-reversal';
import { laterPressesReleased } from '@/features/editor/session/pointer';
import { askBeforeLeaving } from './question';
import {
  waitForGesture,
  saveUnsaved,
  waitUntilSettled,
  markOpening,
  stopDeparting,
  whileDeparting,
  isWorkAtStake,
} from './steps';

export function leaveQuietly<Result>(
  context: SessionContext,
  departure: QuietDeparture<Result>,
): void {
  const { postpones } = departure;

  // When the question is asked from the operation below, its answer settles the promise
  void attempt(context, () => whileDeparting(context, () => runQuietWay(context, departure)), {
    postpones,
  }).then((done) => {
    if (!departure.isAsked) {
      departure.resolve(done);
    }
  }, departure.reject);
}

async function runQuietWay<Result>(
  context: SessionContext,
  departure: QuietDeparture<Result>,
): Promise<Result | null> {
  const { operations, reversal } = context;
  const { go, to, current } = departure;

  markOpening(context, to);
  const chosenAt = reversal.refusal;
  const hasWaited = await waitForGesture(context);

  if (hasWaited && tellRefusalSince(context, chosenAt)) {
    return stopDeparting(context, to);
  }

  if (hasWaited || departure.isWaiting) {
    const isSettled = await waitUntilSettled(context, current);

    if (!isSettled) {
      return stopDeparting(context, to);
    }
  }

  if (isCreationAtStake(context, departure)) {
    await operations.pointerHeld;
    await laterPressesReleased(operations.pressesAtCreate);

    // The click of that press may have saved the schema or switched the autosave on: decided anew
    const isSettled = await waitUntilSettled(context, current);

    if (!isSettled) {
      return stopDeparting(context, to);
    }
  }

  if (isWorkAtStake(context, current)) {
    return askAfter(context, departure);
  }

  const isSaved = await saveUnsaved(current);

  return isSaved ? await go(false) : askAfter(context, departure);
}

function isCreationAtStake<Result>(
  context: SessionContext,
  { postpones, current }: QuietDeparture<Result>,
): boolean {
  return postpones !== undefined && isWorkAtStake(context, current);
}

/** A creation that leaves nothing behind goes on instead of asking. */
async function askAfter<Result>(
  context: SessionContext,
  departure: QuietDeparture<Result>,
): Promise<Result | null> {
  const { operations } = context;
  const { go, isCalledOff, postpones, current } = departure;

  if (postpones) {
    await operations.pointerHeld;
    await laterPressesReleased(operations.pressesAtCreate);

    // Nobody leaves the open schema: nothing to ask
    if (shouldStay(context)) {
      // So it stays even if what held it is closed by the end: its changes would be dropped
      operations.isUnasked = true;

      return go(false);
    }
  }

  // A way out that was called off asks nothing
  if (isCalledOff?.()) {
    return null;
  }

  departure.isAsked = true;
  askBeforeLeaving(context, departure, current?.persistence.failure ?? null);

  return null;
}
