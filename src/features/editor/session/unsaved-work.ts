import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type { WriteHold } from '@/common/types/features/app-context/app-context';
import type { SessionUnsavedWork } from '@/common/types/features/editor/session/project-session';
import { DRAFT_FLUSH_REQUEST } from '@/common/constants/features/contracts/draft-flush-request';
import { LEAVE_ANSWER } from '@/common/constants/features/editor/leave-answer';
import { answerLeave, hasHalfSaved } from './leave-question';
import { supersede } from './operations';
import { sayIfUntold } from './pending-reversal';
import { setState } from './session-context';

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
    windowOnlyPart: () => context.state.session?.persistence.windowOnlyPart ?? null,
    hasHalfSavedLink: () => hasHalfSaved(context),
    holdWrites: () => holdWrites(context),
    onWritesEnd: (listener) => context.state.session?.persistence.onSaveEnd(listener) ?? (() => {}),
    flush: () => flush(context),
    save: () => save(context),
    operationError: () => context.operations.failure,
    freeze: () => {
      context.sessions.isFrozen = true;
    },
    unfreeze: () => {
      context.sessions.isFrozen = false;
    },
  };
}

function holdDrafts(context: SessionContext): void {
  // The close of the window is a way out: a second "+" is not opened under its question
  supersede(context, { isClosing: true });
  setState(context, { isClosing: true });
  context.unsaved.flushDrafts?.(DRAFT_FLUSH_REQUEST.hold);
}

function releaseDrafts(context: SessionContext): void {
  setState(context, { isClosing: false });
  context.unsaved.flushDrafts?.(DRAFT_FLUSH_REQUEST.release);
}

function hasUnsavedChanges(context: SessionContext): boolean {
  context.unsaved.flushDrafts?.(DRAFT_FLUSH_REQUEST.leave);
  const current = context.state.session;

  if (current === null || context.sessions.discarded.has(current.key)) {
    return false;
  }

  // A waiting reversal is unsaved work too: a browser tab cannot wait for it, it warns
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
  // A question about leaving must not wait here: the guard of the window asks its own. The second
  // look is for a question the running operation opened (a quiet save that failed).
  answerLeave(context, LEAVE_ANSWER.cancel);
  // A rename is two writes, so the close waits for the operation (with its postponed way out), then
  // the queue, then the writes of the current session. See docs/code/editing-session.md.
  let waited: Promise<unknown>;

  // Once more for a reversal started while a long write was waited for
  do {
    do {
      waited = operations.running;
      await waited;
      answerLeave(context, LEAVE_ANSWER.cancel);

      // After the operation: a delete of the open schema drops the reversal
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
