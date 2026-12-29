import type { SessionContext } from '@/common/types/features/editor/session-context';
import type { Session } from '@/common/types/features/editor/project-session';
import type { DepartureStep } from '@/common/types/features/editor/session-departure';
import {
  headToSchema,
  isStillHeading,
  stopAwaiting,
} from '@/features/editor/session/awaited-schema';
import { halfSaved } from '@/features/editor/session/leave-question';
import { watchEdits } from '@/features/editor/session/operations';
import { sayIfUntold } from '@/features/editor/session/pending-reversal';
import { isHeldOnSheet, pointerReleased } from '@/features/editor/session/pointer';
import { setState } from '@/features/editor/session/session-context';

export function isWorkAtStake(context: SessionContext, current: Session | null): boolean {
  return (
    current !== null && !context.callbacks.getAutosave() && current.persistence.hasUnsavedChanges()
  );
}

export function markOpening(context: SessionContext, to: string | undefined): void {
  headToSchema(context, to);
  context.awaited.beingOpened = to ?? null;
}

/** The way out to `target` stops here; a schema chosen meanwhile stays on its way. */
export function stopDeparting(context: SessionContext, target: string | undefined): null {
  const { awaited } = context;

  awaited.beingOpened = null;

  if (isStillHeading(context, target)) {
    awaited.heading = null;
    stopAwaiting(context);
  }

  return null;
}

/**
 * A button held on the sheet: what is being dragged or connected reaches the document at the release only, so a
 * way out decides what to save after it, however long it is held (SSD-952). The sheet stays live for that.
 * A creation and a renaming wait by their own rules (`operations.pointerHeld`). True: it waited, so a write or a
 * reversal may have been started meanwhile.
 */
export async function waitForGesture(context: SessionContext): Promise<boolean> {
  if (context.operations.postponing || !isHeldOnSheet()) {
    return false;
  }

  setState(context, { unlocked: true });
  await pointerReleased({ isAny: true, isEndless: true });
  setState(context, { unlocked: false });

  return true;
}

export async function whileDeparting<Result>(
  context: SessionContext,
  task: () => Promise<Result>,
): Promise<Result> {
  context.sessions.departing = true;

  try {
    return await task();
  } finally {
    context.sessions.departing = false;
    context.awaited.beingOpened = null;
  }
}

/** Waits for the reversal and for the save under way until neither is left; false: the way out stops. */
export async function waitUntilSettled(
  context: SessionContext,
  current: Session | null,
): Promise<boolean> {
  for (;;) {
    const underWay = current?.persistence.underWay() ?? null;

    if (context.reversal.pending !== null) {
      const end = await context.reversal.pending;

      if (end.refused) {
        sayIfUntold(context, end);

        return false;
      }

      // the reversal that was waited for is not an edit made during the creation (SSD-876)
      context.operations.editedSince = watchEdits(context);
    } else if (underWay === null) {
      return true;
    } else {
      await underWay;
    }
  }
}

/**
 * The way out after "Don't save" (FR-8). From the answer until the end of `go` no new save of this schema
 * starts, neither by the way out nor by the timer; a save under way is waited for and the disk is looked at
 * after it: with half of a linked step there `halfway` runs instead of `go`. When the way out did not happen
 * (the other schema was not opened or created), the schema stays, unsaved and saved as usual again.
 */
export async function discardThen<Result>(
  context: SessionContext,
  go: DepartureStep<Result>,
  halfway: () => null,
): Promise<Result | null> {
  const current = context.state.session;

  if (current === null) {
    return await go(true);
  }

  const release = current.persistence.hold();

  try {
    const underWay = current.persistence.underWay();

    if (underWay !== null) {
      await underWay;
    }

    return halfSaved(context) ? halfway() : await go(true);
  } finally {
    if (context.state.session === current && !context.sessions.discarded.has(current.key)) {
      release();
    }
  }
}

/** Writes the unsaved changes of the session; false when some are left. */
export async function saveUnsaved(current: Session | null): Promise<boolean> {
  if (current === null) {
    return true;
  }

  return await current.persistence.saveAll();
}
