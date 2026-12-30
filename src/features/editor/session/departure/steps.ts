import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type { Session } from '@/common/types/features/editor/session/project-session';
import type { DepartureStep } from '@/common/types/features/editor/session/session-departure';
import {
  headToSchema,
  isStillHeading,
  stopAwaiting,
} from '@/features/editor/session/awaited-schema';
import { hasHalfSaved } from '@/features/editor/session/leave-question';
import { watchEdits } from '@/features/editor/session/operations';
import { sayIfUntold } from '@/features/editor/session/pending-reversal';
import { isHeldOnSheet, pointerReleased } from '@/features/editor/session/pointer';
import { setState } from '@/features/editor/session/session-context';

export function isWorkAtStake(context: SessionContext, current: Session | null): boolean {
  return (
    current !== null && !context.callbacks.isAutosaveOn() && current.persistence.hasUnsavedChanges()
  );
}

export function markOpening(context: SessionContext, to: string | undefined): void {
  headToSchema(context, to);
  context.awaited.beingOpened = to ?? null;
}

/** A schema chosen meanwhile stays on its way. */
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
 * What is dragged or connected reaches the document only at the release, so a way out waits for it,
 * with the sheet live. `true`: it waited, so a write or a reversal may have started.
 */
export async function waitForGesture(context: SessionContext): Promise<boolean> {
  if (context.operations.isPostponing || !isHeldOnSheet()) {
    return false;
  }

  setState(context, { isUnlocked: true });
  await pointerReleased({ isAny: true, isEndless: true });
  setState(context, { isUnlocked: false });

  return true;
}

export async function whileDeparting<Result>(
  context: SessionContext,
  task: () => Promise<Result>,
): Promise<Result> {
  context.sessions.isDeparting = true;

  try {
    return await task();
  } finally {
    context.sessions.isDeparting = false;
    context.awaited.beingOpened = null;
  }
}

/** `false`: the way out stops. */
export async function waitUntilSettled(
  context: SessionContext,
  current: Session | null,
): Promise<boolean> {
  for (;;) {
    const underWay = current?.persistence.underWay() ?? null;

    if (context.reversal.pending !== null) {
      const end = await context.reversal.pending;

      if (end.isRefused) {
        sayIfUntold(context, end);

        return false;
      }

      // The reversal that was waited for is not an edit made during the creation
      context.operations.hasEditedSince = watchEdits(context);
    } else if (underWay === null) {
      return true;
    } else {
      await underWay;
    }
  }
}

/**
 * After "Don't save": no new save of this schema starts, by the way out or the timer, until `go`
 * ends. With half of a linked step on disk `halfway` runs instead.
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

    return hasHalfSaved(context) ? halfway() : await go(true);
  } finally {
    if (context.state.session === current && !context.sessions.discarded.has(current.key)) {
      release();
    }
  }
}

/** `false` when some changes are left. */
export async function saveUnsaved(current: Session | null): Promise<boolean> {
  if (current === null) {
    return true;
  }

  return await current.persistence.saveAll();
}
