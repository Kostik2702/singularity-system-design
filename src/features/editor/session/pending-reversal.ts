import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type { ReversalEnd } from '@/common/types/features/editor/session/project-session';
import { stopAwaiting } from './awaited-schema';
import { setState } from './session-context';

export function trackReversal(context: SessionContext, done: Promise<ReversalEnd>): void {
  const { reversal, operations, awaited } = context;
  let hasDropped = false;
  const left = new Promise<null>((resolve) => {
    reversal.drop = () => {
      hasDropped = true;
      reversal.pending = null;
      resolve(null);
    };
  });
  // Noted also for a dropped one: its sheet may still show it, and `install` takes it down
  const said = done.then((end) => {
    reversal.notice = end.notice;

    return end;
  });

  reversal.pending = Promise.race([said, left]).then((end) => {
    if (end === null || hasDropped) {
      return { notice: null, isRefused: true, isUntold: false };
    }

    reversal.pending = null;

    if (end.isRefused) {
      reversal.refusal = end;
      operations.failure = new Error('The edge is not reversed');
      awaited.heading = null;

      // The schema chosen and still waiting will not be opened; a way out under way says so itself
      if (operations.postponed?.to !== undefined) {
        stopAwaiting(context);
      }
    }

    return end;
  });
}

export function sayIfUntold(context: SessionContext, end: ReversalEnd): void {
  if (end.isUntold) {
    setState(context, { notice: end.notice });
  }
}

/** Such a reversal has ended, so `waitUntilSettled` cannot see it. */
export function tellRefusalSince(context: SessionContext, chosenAt: ReversalEnd | null): boolean {
  const { refusal } = context.reversal;

  // Never set back to null: null here means that none came since `chosenAt`
  if (refusal === null || refusal === chosenAt) {
    return false;
  }

  sayIfUntold(context, refusal);

  return true;
}
