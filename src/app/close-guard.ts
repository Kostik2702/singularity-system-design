import type {
  CloseGuardContext,
  CloseGuardOptions,
  CloseGuard,
  CloseGuardState,
  Departure,
  UnsavedFailure,
} from '../common/types/app/close-guard';
import type { CloseRequest } from '../common/types/app/platform';
import type { UnsavedWork } from '../common/types/features/app-context/app-context';
import { CLOSE_QUESTION } from '../common/constants/app/close-question';
import { CLOSE_ANSWER } from '../common/constants/app/close-answer';
import {
  CLOSED,
  ask,
  failureOf,
  isHalfSaved,
  openUsualQuestion,
  patiently,
  setState,
  takeAnswer,
  usualState,
} from './close-question';

export { CLOSE_WAIT_LIMIT_MS } from './close-question';

/** The decision logic of closing the window; no React, no Tauri. */
export function createCloseGuard(options: CloseGuardOptions): CloseGuard {
  const context = createCloseGuardContext(options);

  return {
    getState: () => context.state,
    subscribe: (listener) => addListener(context, listener),
    answer: (answer) => takeAnswer(context, answer),
    onCloseRequest: (request) => handleCloseRequest(context, request),
    onBeforeUnload: (event) => handleBeforeUnload(context, event),
    onCloseFailed: () => handleCloseFailed(context),
  };
}

function createCloseGuardContext(options: CloseGuardOptions): CloseGuardContext {
  const { getWork, getAutosave, whenIdle } = options;

  return {
    getWork,
    getAutosave,
    whenIdle,
    state: CLOSED,
    deciding: false,
    waiting: null,
    frozenWork: new Set(),
    releases: new Set(),
    listeners: new Set(),
  };
}

function addListener(context: CloseGuardContext, listener: () => void): () => void {
  context.listeners.add(listener);

  return () => context.listeners.delete(listener);
}

async function handleCloseRequest(
  context: CloseGuardContext,
  request: CloseRequest,
): Promise<void> {
  if (context.deciding) {
    // The first request is still being decided: this one must neither ask again nor close.
    request.preventDefault();

    return;
  }

  // Decided already, and this screen has taken no edit of the schema since: the window closes with no new
  // question. A rename or a setting begun meanwhile is not waited for: the first call may cut it off as well.
  // Another screen's work, opened meanwhile, is not frozen and is asked about.
  const current = context.getWork();

  if (current !== null && context.frozenWork.has(current)) {
    return;
  }

  context.deciding = true;

  try {
    await decide(context, request);
  } catch (error) {
    // Keep the window: closing after an unexpected failure could lose the work.
    request.preventDefault();
    console.error('Close guard failed', error);
  } finally {
    context.deciding = false;
    setState(context, CLOSED);
  }
}

function handleBeforeUnload(context: CloseGuardContext, event: BeforeUnloadEvent): void {
  const work = context.getWork();

  if (work === null || !work.hasUnsavedChanges()) {
    return;
  }

  // Cannot wait here: start the write and warn while anything is unsaved.
  if (context.getAutosave()) {
    void work.flush();
  }

  event.preventDefault();
  event.returnValue = '';
}

/** The window stays after all: the frozen work and the held writes are let go. */
function handleCloseFailed(context: CloseGuardContext): void {
  const frozen = [...context.frozenWork];

  context.frozenWork.clear();

  for (const release of context.releases) {
    release();
  }

  context.releases.clear();

  for (const work of frozen) {
    work.unfreeze();
    work.releaseDrafts?.();
  }
}

/**
 * The window will close: no edit may reach the document after this point, or the document and the
 * disk part (the screen stays mounted until the window is gone). Called on every way out that does not
 * `preventDefault()`, before `decide` returns.
 */
function freezeForClose(context: CloseGuardContext, work: UnsavedWork | null): void {
  if (work === null) {
    return;
  }

  work.freeze();
  context.frozenWork.add(work);
}

async function decide(context: CloseGuardContext, request: CloseRequest): Promise<void> {
  const asked = context.getWork();

  // Before anything that may move the focus. Let go again unless the window is going: "Cancel" keeps the
  // text in the field, and the discard of a group > 1 draft is the window going away with it.
  asked?.holdDrafts?.();

  try {
    await decideHeld(context, request, asked);
  } finally {
    if (asked !== null && !context.frozenWork.has(asked)) {
      asked.releaseDrafts?.();
    }
  }
}

async function decideHeld(
  context: CloseGuardContext,
  request: CloseRequest,
  asked: UnsavedWork | null,
): Promise<void> {
  const failedBefore = operationErrorOf(asked);
  // Queued writes first: closing between the two writes of a rename, or before the last settings
  // write, loses work even when nothing is unsaved. Asked after the wait: the screen may have changed.
  // Also with autosave off `flush` is called: it waits for the operations of the screen and the writes
  // in flight, and writes by itself only when autosave is on.
  const waited = await patiently(context, flushAfterQueued(context), CLOSED);

  if (!waited.done) {
    freezeForClose(context, context.getWork());

    return;
  }

  const work = waited.value;

  if (work === null) {
    return;
  }

  // An operation that failed after the request: its notice is on a screen that is about to go away.
  const failed = work === asked ? operationErrorOf(work) : null;

  if (failed !== null && failed !== failedBefore) {
    const answer = await ask(
      context,
      { error: failed, contracts: false },
      CLOSE_QUESTION.operation,
    );

    if (answer === CLOSE_ANSWER.cancel) {
      request.preventDefault();

      return;
    }
  }

  if (!work.hasUnsavedChanges()) {
    freezeForClose(context, work);

    return;
  }

  const failure = context.getAutosave() ? failureOf(work) : null;

  return askAboutUnsaved(context, { request, work }, failure);
}

function operationErrorOf(work: UnsavedWork | null): Error | null {
  return work?.operationError?.() ?? null;
}

/** The writes queued by the app, then those of the screen that is there by then. */
async function flushAfterQueued(context: CloseGuardContext): Promise<UnsavedWork | null> {
  await context.whenIdle?.();
  const current = context.getWork();

  await current?.flush();

  return current;
}

/** The usual question; asked again for as long as its answer leaves something unsaved. */
async function askAboutUnsaved(
  context: CloseGuardContext,
  departure: Departure,
  failure: UnsavedFailure,
): Promise<void> {
  const question = openUsualQuestion(context, departure.work, failure);
  const answer = await question.answered;

  // Read after the wait: a write that ends while the question is open changes what is half saved.
  const { unwatch, halfSaved } = question;

  unwatch?.();

  if (answer === CLOSE_ANSWER.cancel) {
    departure.request.preventDefault();

    return;
  }

  const busy = usualState(null, halfSaved, true);

  if (answer === CLOSE_ANSWER.discard) {
    return discardChanges(context, departure, busy);
  }

  return saveAndClose(context, departure, busy);
}

async function discardChanges(
  context: CloseGuardContext,
  departure: Departure,
  busy: CloseGuardState,
): Promise<void> {
  const { work } = departure;
  // No new write from here on; the one under way is waited for, and the disk is looked at after it
  const hold = work.holdWrites?.();

  if (hold !== undefined) {
    context.releases.add(hold.release);
  }

  if (hold?.done) {
    setState(context, busy);

    if (!(await patiently(context, hold.done, busy)).done) {
      freezeForClose(context, work);

      return;
    }
  }

  if (!isHalfSaved(work)) {
    freezeForClose(context, work);

    return;
  }

  // half of a linked step is on disk now: asked again, without "Don't save"
  hold?.release();

  return askAboutUnsaved(context, departure, failureOf(work));
}

async function saveAndClose(
  context: CloseGuardContext,
  departure: Departure,
  busy: CloseGuardState,
): Promise<void> {
  const { work } = departure;

  setState(context, busy);

  if (!(await patiently(context, work.save(), busy)).done || !work.hasUnsavedChanges()) {
    freezeForClose(context, work);

    return;
  }

  return askAboutUnsaved(context, departure, failureOf(work));
}
