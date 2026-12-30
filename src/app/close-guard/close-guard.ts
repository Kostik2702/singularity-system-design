import type {
  CloseGuardContext,
  CloseGuardOptions,
  CloseGuard,
} from '@/common/types/app/close-guard';
import type { CloseRequest } from '@/common/types/app/platform';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import { CLOSE_QUESTION } from '@/common/constants/app/close-question';
import { CLOSE_ANSWER } from '@/common/constants/app/close-answer';
import {
  CLOSED,
  ask,
  failureOf,
  patiently,
  questionState,
  setState,
  takeAnswer,
} from '@/app/close-question';
import { askAboutUnsaved, freezeForClose } from './departure';

export { CLOSE_WAIT_LIMIT_MS } from '@/app/close-question';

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
  const { getWork, isAutosaveOn, whenIdle } = options;

  return {
    getWork,
    isAutosaveOn,
    whenIdle,
    state: CLOSED,
    isDeciding: false,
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
  if (context.isDeciding) {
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

  context.isDeciding = true;

  try {
    await decide(context, request);
  } catch (error) {
    // Keep the window: closing after an unexpected failure could lose the work.
    request.preventDefault();
    console.error('Close guard failed', error);
  } finally {
    context.isDeciding = false;
    setState(context, CLOSED);
  }
}

function handleBeforeUnload(context: CloseGuardContext, event: BeforeUnloadEvent): void {
  const work = context.getWork();

  if (work === null || !work.hasUnsavedChanges()) {
    return;
  }

  // Cannot wait here: start the write and warn while anything is unsaved.
  if (context.isAutosaveOn()) {
    void work.flush();
  }

  event.preventDefault();
  event.returnValue = '';
}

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

async function decide(context: CloseGuardContext, request: CloseRequest): Promise<void> {
  const asked = context.getWork();

  // Before anything that may move the focus. Let go again unless the window is going: "Cancel" keeps the
  // text in the field, and the draft of a queue message shared by several connections is
  // discarded by the window going away with it.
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
  // write, loses work. With autosave off `flush` still waits for operations and writes in flight.
  // The screen may change during the wait, so the work is asked for after it.
  const waited = await patiently(context, flushAfterQueued(context), CLOSED);

  if (!waited.isDone) {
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
    const answer = await ask(context, questionState(CLOSE_QUESTION.operation, failed));

    if (answer === CLOSE_ANSWER.cancel) {
      request.preventDefault();

      return;
    }
  }

  if (!work.hasUnsavedChanges()) {
    freezeForClose(context, work);

    return;
  }

  const failure = context.isAutosaveOn() ? failureOf(work) : null;

  return askAboutUnsaved(context, { request, work }, failure);
}

function operationErrorOf(work: UnsavedWork | null): Error | null {
  return work?.operationError?.() ?? null;
}

async function flushAfterQueued(context: CloseGuardContext): Promise<UnsavedWork | null> {
  await context.whenIdle?.();
  const current = context.getWork();

  await current?.flush();

  return current;
}
