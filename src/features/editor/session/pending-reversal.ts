import type { SessionContext } from '../../../common/types/features/editor/session-context';
import type { ReversalEnd } from '../../../common/types/features/editor/project-session';
import { stopAwaiting } from './awaited-schema';
import { setState } from './session-context';

export function trackReversal(context: SessionContext, done: Promise<ReversalEnd>): void {
  const { reversal, operations, awaited } = context;
  let dropped = false;
  const left = new Promise<null>((resolve) => {
    reversal.drop = () => {
      dropped = true;
      reversal.pending = null;
      resolve(null);
    };
  });
  // noted also for a dropped one: its sheet may still show it, and `install` takes it down
  const said = done.then((end) => {
    reversal.notice = end.notice;

    return end;
  });

  reversal.pending = Promise.race([said, left]).then((end) => {
    if (end === null || dropped) {
      return { notice: null, refused: true, untold: false };
    }

    reversal.pending = null;

    if (end.refused) {
      reversal.refusal = end;
      operations.failure = new Error('The edge is not reversed');
      awaited.heading = null;

      // the schema chosen and still waiting will not be opened; a way out under way says so itself
      if (operations.postponed?.to !== undefined) {
        stopAwaiting(context);
      }
    }

    return end;
  });
}

export function sayIfUntold(context: SessionContext, end: ReversalEnd): void {
  if (end.untold) {
    setState(context, { notice: end.notice });
  }
}

/** A reversal was refused since `chosenAt`: it has ended, so `waitUntilSettled` cannot see it (SSD-822). */
export function refusedSince(context: SessionContext, chosenAt: ReversalEnd | null): boolean {
  const { refusal } = context.reversal;

  // never set back to null: null here means that none came since `chosenAt`
  if (refusal === null || refusal === chosenAt) {
    return false;
  }

  sayIfUntold(context, refusal);

  return true;
}
