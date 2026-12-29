import type { SessionContext } from '../../../common/types/features/editor/session-context';
import type { WriteHold } from '../../../common/types/features/app-context/app-context';
import type { SessionUnsavedWork } from '../../../common/types/features/editor/project-session';
import { DRAFT_FLUSH_REQUEST } from '../../../common/constants/features/draft-flush-request';
import { LEAVE_ANSWER } from '../../../common/constants/features/leave-answer';
import { answerLeave, halfSaved } from './leave-question';
import { supersede } from './operations';
import { sayIfUntold } from './pending-reversal';
import { setState } from './session-context';

/** What the close guard of the window sees (`ProjectSessionCommands.unsavedWork`). */
export function createUnsavedWork(context: SessionContext): SessionUnsavedWork {
  return {
    setDraftFlusher: (flush) => {
      context.unsaved.flushDrafts = flush;
    },
    holdDrafts: () => holdDrafts(context),
    releaseDrafts: () => releaseDrafts(context),
    hasUnsavedChanges: () => hasUnsavedChanges(context),
    lastError: () => context.state.session?.persistence.lastError ?? null,
    failure: () => context.state.session?.persistence.failure ?? null,
    linkedHalfSaved: () => halfSaved(context),
    holdWrites: () => holdWrites(context),
    onWritesEnd: (listener) => context.state.session?.persistence.onSaveEnd(listener) ?? (() => {}),
    flush: () => flush(context),
    save: () => save(context),
    operationError: () => context.operations.failure,
    freeze: () => {
      context.sessions.frozen = true;
    },
    unfreeze: () => {
      context.sessions.frozen = false;
    },
  };
}

function holdDrafts(context: SessionContext): void {
  // the close of the window is a way out: a second "+" is not opened under its question (SSD-905)
  supersede(context, { isClosing: true });
  setState(context, { closing: true });
  context.unsaved.flushDrafts?.(DRAFT_FLUSH_REQUEST.hold);
}

function releaseDrafts(context: SessionContext): void {
  setState(context, { closing: false });
  context.unsaved.flushDrafts?.(DRAFT_FLUSH_REQUEST.release);
}

function hasUnsavedChanges(context: SessionContext): boolean {
  context.unsaved.flushDrafts?.(DRAFT_FLUSH_REQUEST.leave);
  const current = context.state.session;

  if (current === null || context.sessions.discarded.has(current.key)) {
    return false;
  }

  // a waiting reversal is unsaved work too: a browser tab cannot wait for it, it warns
  return context.reversal.pending !== null || current.persistence.hasUnsavedChanges();
}

function holdWrites(context: SessionContext): WriteHold {
  const persistence = context.state.session?.persistence;

  if (persistence === undefined) {
    return { done: null, release: () => {} };
  }

  const release = persistence.hold();

  return { done: persistence.underWay(), release };
}

async function flush(context: SessionContext): Promise<void> {
  const { operations, reversal, queue } = context;

  context.unsaved.flushDrafts?.(DRAFT_FLUSH_REQUEST.leave);
  // A question about leaving must not wait for an answer here: the guard of the window asks its own.
  // The second look is for a question the running operation opened (a quiet save that failed).
  answerLeave(context, LEAVE_ANSWER.cancel);
  // The window must not close in the middle of an operation: a rename is two writes, and the
  // schema file alone would bring the old name back. The operation first (it may still have to
  // queue its writes), then the queue, then the writes of the session that is current by now.
  // A way out that was postponed starts when the operation ends: wait for that one as well.
  let waited: Promise<unknown>;

  // once more for a reversal started while a long write was waited for
  do {
    do {
      waited = operations.running;
      await waited;
      answerLeave(context, LEAVE_ANSWER.cancel);

      // after the operation: a delete of the open schema drops the reversal
      if (reversal.pending !== null) {
        sayIfUntold(context, await reversal.pending);
      }
    } while (operations.running !== waited || reversal.pending !== null);

    await queue.idle();
    await context.state.session?.persistence.flush();
  } while (reversal.pending !== null);
}

async function save(context: SessionContext): Promise<void> {
  if (context.reversal.pending !== null) {
    await context.reversal.pending;
  }

  const current = context.state.session;

  if (current !== null && !context.sessions.discarded.has(current.key)) {
    await current.persistence.save();
  }
}
