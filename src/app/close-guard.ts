import type {
  CloseQuestion,
  CloseAnswer,
  CloseGuardState,
  UnsavedFailure,
  CloseGuardOptions,
  CloseGuard,
  PatientWait,
} from '../common/types/app/close-guard';
import type { CloseRequest } from '../common/types/app/platform';
import type { UnsavedWork } from '../common/types/features/app-context/app-context';
import { CLOSE_QUESTION } from '../common/constants/app/close-question';
import { CLOSE_ANSWER } from '../common/constants/app/close-answer';

/** How long the window waits for the writes before it asks whether to close anyway, ms. */
export const CLOSE_WAIT_LIMIT_MS = 5000;

/** The answers each question accepts; others are ignored, so that a stray click cannot close the window. */
const ACCEPTED: Record<CloseQuestion | typeof CLOSE_QUESTION.unsaved, readonly CloseAnswer[]> = {
  unsaved: [CLOSE_ANSWER.save, CLOSE_ANSWER.discard, CLOSE_ANSWER.cancel],
  slow: [CLOSE_ANSWER.discard, CLOSE_ANSWER.wait],
  operation: [CLOSE_ANSWER.discard, CLOSE_ANSWER.cancel],
};

const CLOSED: CloseGuardState = { open: false, busy: false, error: null };

/** The failed write as the question tells it; work without `failure` speaks of the schema. */
const failureOf = (work: UnsavedWork): UnsavedFailure => {
  const error = work.lastError();

  return work.failure?.() ?? (error && { error, contracts: false });
};

/** The decision logic of closing the window; no React, no Tauri. */
export function createCloseGuard({
  getWork,
  getAutosave,
  whenIdle,
}: CloseGuardOptions): CloseGuard {
  let state = CLOSED;
  let deciding = false;
  let waiting: ((answer: CloseAnswer) => void) | null = null;
  /** The work frozen by a decision to close, until the window is gone or the close fails. */
  const frozenWork = new Set<UnsavedWork>();
  /** The holds of the writes taken by "Don't save", for the same time. */
  const releases = new Set<() => void>();
  const listeners = new Set<() => void>();

  const set = (next: CloseGuardState) => {
    state = next;

    for (const listener of [...listeners]) {
      listener();
    }
  };

  /** The usual question about unsaved changes, or (with `busy`) the wait for its answer to be done. */
  const usual = (failure: UnsavedFailure, halfSaved: boolean, busy = false): CloseGuardState => ({
    open: true,
    busy,
    error: failure?.error ?? null,
    ...(halfSaved ? { linkedHalfSaved: true as const } : {}),
    ...(failure?.contracts ? { contractsRefused: true as const } : {}),
  });

  const ask = (
    failure: UnsavedFailure,
    kind?: CloseQuestion,
    linkedHalfSaved = false,
  ): Promise<CloseAnswer> => {
    set(
      kind === undefined
        ? usual(failure, linkedHalfSaved)
        : { open: true, busy: false, error: failure?.error ?? null, kind },
    );

    return new Promise((resolve) => {
      waiting = resolve;
    });
  };

  /**
   * Waits for `pending`; when that takes longer than the limit, asks whether to close anyway. `idle` is
   * the state to go back to after the question. `done: false` — the person chose to close without waiting.
   */
  const patiently = async <T>(
    pending: Promise<T>,
    idle: CloseGuardState,
  ): Promise<PatientWait<T>> => {
    const outcome = pending.then((value) => ({ done: true as const, value }));

    for (;;) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<typeof CLOSE_QUESTION.slow>((resolve) => {
        timer = setTimeout(() => resolve(CLOSE_QUESTION.slow), CLOSE_WAIT_LIMIT_MS);
      });
      let first;

      try {
        first = await Promise.race([outcome, limit]);
      } finally {
        clearTimeout(timer);
      }

      if (first !== CLOSE_QUESTION.slow) {
        return first;
      }

      // The wait may end while the question is open: then the question is moot.
      const answer = await Promise.race([ask(null, CLOSE_QUESTION.slow), outcome]);

      waiting = null;
      set(idle);

      if (typeof answer === 'object') {
        return answer;
      }

      if (answer === CLOSE_ANSWER.discard) {
        return { done: false };
      }
    }
  };

  /**
   * The window will close: no edit may reach the document after this point, or the document and the
   * disk part (the screen stays mounted until the window is gone). Called on every way out that does not
   * `preventDefault()`, before `decide` returns.
   */
  const closing = (work: UnsavedWork | null) => {
    if (work === null) {
      return;
    }

    work.freeze();
    frozenWork.add(work);
  };

  const decide = async (request: CloseRequest): Promise<void> => {
    const asked = getWork();

    // Before anything that may move the focus. Let go again unless the window is going: "Cancel" keeps the
    // text in the field, and the discard of a group > 1 draft is the window going away with it.
    asked?.holdDrafts?.();

    try {
      await decideHeld(request, asked);
    } finally {
      if (asked !== null && !frozenWork.has(asked)) {
        asked.releaseDrafts?.();
      }
    }
  };

  const decideHeld = async (request: CloseRequest, asked: UnsavedWork | null): Promise<void> => {
    const failedBefore = asked?.operationError?.() ?? null;
    // Queued writes first: closing between the two writes of a rename, or before the last settings
    // write, loses work even when nothing is unsaved. Asked after the wait: the screen may have changed.
    // Also with autosave off `flush` is called: it waits for the operations of the screen and the writes
    // in flight, and writes by itself only when autosave is on.
    const waited = await patiently(
      (async () => {
        await whenIdle?.();
        const current = getWork();

        await current?.flush();

        return current;
      })(),
      CLOSED,
    );

    if (!waited.done) {
      closing(getWork());

      return;
    }

    const work = waited.value;

    if (work === null) {
      return;
    }

    // An operation that failed after the request: its notice is on a screen that is about to go away.
    const failed = work === asked ? (work.operationError?.() ?? null) : null;

    if (failed !== null && failed !== failedBefore) {
      const answer = await ask({ error: failed, contracts: false }, CLOSE_QUESTION.operation);

      if (answer === CLOSE_ANSWER.cancel) {
        request.preventDefault();

        return;
      }
    }

    if (!work.hasUnsavedChanges()) {
      closing(work);

      return;
    }

    let failure = getAutosave() ? failureOf(work) : null;

    for (;;) {
      // Read at each question: a failed save may leave half of a linked step, or the retry may finish it
      let halfSaved = work.linkedHalfSaved?.() === true;
      const answered = ask(failure, undefined, halfSaved);
      // A save may run under the question (Ctrl+S, the timer): its end changes what the question says (FR-8)
      const unwatch = work.onWritesEnd?.(() => {
        if (waiting === null) {
          return;
        }

        halfSaved = work.linkedHalfSaved?.() === true;
        set(usual(failureOf(work), halfSaved));
      });
      const answer = await answered;

      unwatch?.();

      if (answer === CLOSE_ANSWER.cancel) {
        request.preventDefault();

        return;
      }

      const busy = usual(null, halfSaved, true);

      if (answer === CLOSE_ANSWER.discard) {
        // No new write from here on; the one under way is waited for, and the disk is looked at after it
        const hold = work.holdWrites?.();

        if (hold !== undefined) {
          releases.add(hold.release);
        }

        if (hold?.done) {
          set(busy);

          if (!(await patiently(hold.done, busy)).done) {
            closing(work);

            return;
          }
        }

        if (work.linkedHalfSaved?.() !== true) {
          closing(work);

          return;
        }

        // half of a linked step is on disk now: asked again, without "Don't save"
        hold?.release();
        failure = failureOf(work);
        continue;
      }

      set(busy);

      if (!(await patiently(work.save(), busy)).done || !work.hasUnsavedChanges()) {
        closing(work);

        return;
      }

      failure = failureOf(work);
    }
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    answer(answer) {
      if (!state.open || state.busy || waiting === null) {
        return;
      }

      if (!ACCEPTED[state.kind ?? CLOSE_QUESTION.unsaved].includes(answer)) {
        return;
      }

      // The window must not go while half of a linked step is on disk, however the answer came
      if (answer === CLOSE_ANSWER.discard && state.linkedHalfSaved) {
        return;
      }

      const resolve = waiting;

      waiting = null;
      resolve(answer);
    },
    async onCloseRequest(request) {
      if (deciding) {
        // The first request is still being decided: this one must neither ask again nor close.
        request.preventDefault();

        return;
      }

      // Decided already, and this screen has taken no edit of the schema since: the window closes with no new
      // question. A rename or a setting begun meanwhile is not waited for: the first call may cut it off as well.
      // Another screen's work, opened meanwhile, is not frozen and is asked about.
      const current = getWork();

      if (current !== null && frozenWork.has(current)) {
        return;
      }

      deciding = true;

      try {
        await decide(request);
      } catch (error) {
        // Keep the window: closing after an unexpected failure could lose the work.
        request.preventDefault();
        console.error('Close guard failed', error);
      } finally {
        deciding = false;
        set(CLOSED);
      }
    },
    onBeforeUnload(event) {
      const work = getWork();

      if (work === null || !work.hasUnsavedChanges()) {
        return;
      }

      // Cannot wait here: start the write and warn while anything is unsaved.
      if (getAutosave()) {
        void work.flush();
      }

      event.preventDefault();
      event.returnValue = '';
    },
    onCloseFailed() {
      const frozen = [...frozenWork];

      frozenWork.clear();

      for (const release of releases) {
        release();
      }

      releases.clear();

      for (const work of frozen) {
        work.unfreeze();
        work.releaseDrafts?.();
      }
    },
  };
}
