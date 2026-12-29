import type { SessionContext } from '@/common/types/features/editor/session-context';
import type { QuietDeparture } from '@/common/types/features/editor/session-departure';
import { attempt, stays } from '@/features/editor/session/operations';
import { refusedSince } from '@/features/editor/session/pending-reversal';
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

/** Starts the operation that leaves without a question, unless it finds that one is needed. */
export function leaveQuietly<Result>(
  context: SessionContext,
  departure: QuietDeparture<Result>,
): void {
  const { postpones } = departure;

  // when the question is asked from the operation below, its answer settles the promise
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

  if (hasWaited && refusedSince(context, chosenAt)) {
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

    // the click of that press may have saved the schema or switched the autosave on: decided anew (FR-7)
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

/** Asks from inside the operation; a creation that leaves nothing behind goes on instead. */
async function askAfter<Result>(
  context: SessionContext,
  departure: QuietDeparture<Result>,
): Promise<Result | null> {
  const { operations } = context;
  const { go, off, postpones, current } = departure;

  if (postpones) {
    await operations.pointerHeld;
    await laterPressesReleased(operations.pressesAtCreate);

    // nobody leaves the open schema: nothing to ask
    if (stays(context)) {
      // so it stays even if what held it is closed by the end: its changes would be dropped
      operations.unasked = true;

      return go(false);
    }
  }

  // a way out that was called off asks nothing (G-30)
  if (off?.()) {
    return null;
  }

  departure.isAsked = true;
  askBeforeLeaving(context, departure, current?.persistence.failure ?? null);

  return null;
}
