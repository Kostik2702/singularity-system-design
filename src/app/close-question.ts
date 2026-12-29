// The question of the window that closes: what it shows, how it is asked and answered.
import type {
  CloseQuestion,
  CloseAnswer,
  CloseGuardContext,
  CloseGuardState,
  UnsavedFailure,
  UsualQuestion,
  PatientWait,
} from '../common/types/app/close-guard';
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

export const CLOSED: CloseGuardState = { open: false, busy: false, error: null };

export function setState(context: CloseGuardContext, next: CloseGuardState): void {
  context.state = next;

  for (const listener of [...context.listeners]) {
    listener();
  }
}

/** The usual question about unsaved changes. */
export function usualState(failure: UnsavedFailure, hasHalfSaved: boolean): CloseGuardState {
  const state: CloseGuardState = { open: true, busy: false, error: failure?.error ?? null };

  if (hasHalfSaved) {
    state.linkedHalfSaved = true;
  }

  if (failure?.contracts) {
    state.contractsRefused = true;
  }

  return state;
}

/** The usual question while its answer is being carried out. */
export function busyState(hasHalfSaved: boolean): CloseGuardState {
  return { ...usualState(null, hasHalfSaved), busy: true };
}

/** A question other than the usual one. */
export function questionState(kind: CloseQuestion, error: Error | null): CloseGuardState {
  return { open: true, busy: false, error, kind };
}

/** The failed write as the question tells it; work without `failure` speaks of the schema. */
export function failureOf(work: UnsavedWork): UnsavedFailure {
  const error = work.lastError();

  return work.failure?.() ?? (error && { error, contracts: false });
}

export function isHalfSaved(work: UnsavedWork): boolean {
  return work.linkedHalfSaved?.() === true;
}

export function ask(context: CloseGuardContext, state: CloseGuardState): Promise<CloseAnswer> {
  setState(context, state);

  return new Promise((resolve) => {
    context.waiting = resolve;
  });
}

/** Asks the usual question and keeps what it says true while it is open. */
export function openUsualQuestion(
  context: CloseGuardContext,
  work: UnsavedWork,
  failure: UnsavedFailure,
): UsualQuestion {
  // Read at each question: a failed save may leave half of a linked step, or the retry may finish it
  const halfSaved = isHalfSaved(work);
  const answered = ask(context, usualState(failure, halfSaved));
  const question: UsualQuestion = { answered, unwatch: undefined, halfSaved };

  // A save may run under the question (Ctrl+S, the timer): its end changes what the question says (FR-8)
  question.unwatch = work.onWritesEnd?.(() => {
    if (context.waiting === null) {
      return;
    }

    question.halfSaved = isHalfSaved(work);
    setState(context, usualState(failureOf(work), question.halfSaved));
  });

  return question;
}

export function takeAnswer(context: CloseGuardContext, answer: CloseAnswer): void {
  const { state, waiting } = context;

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

  context.waiting = null;
  waiting(answer);
}

/**
 * Waits for `pending`; when that takes longer than the limit, asks whether to close anyway. `idle` is
 * the state to go back to after the question. `done: false` — the person chose to close without waiting.
 */
export async function patiently<T>(
  context: CloseGuardContext,
  pending: Promise<T>,
  idle: CloseGuardState,
): Promise<PatientWait<T>> {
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
    const question = ask(context, questionState(CLOSE_QUESTION.slow, null));
    const answer = await Promise.race([question, outcome]);

    context.waiting = null;
    setState(context, idle);

    if (typeof answer === 'object') {
      return answer;
    }

    if (answer === CLOSE_ANSWER.discard) {
      return { done: false };
    }
  }
}
