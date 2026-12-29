// What becomes of the unsaved work of one close request, up to the window that goes or stays.
import type {
  CloseGuardContext,
  CloseGuardState,
  Departure,
  UnsavedFailure,
} from '../../common/types/app/close-guard';
import type { UnsavedWork } from '../../common/types/features/app-context/app-context';
import { CLOSE_ANSWER } from '../../common/constants/app/close-answer';
import {
  busyState,
  failureOf,
  isHalfSaved,
  openUsualQuestion,
  patiently,
  setState,
} from '../close-question';

/**
 * The window will close: no edit may reach the document after this point, or the document and the
 * disk part (the screen stays mounted until the window is gone). Called on every way out that does not
 * `preventDefault()`, before `decide` returns.
 */
export function freezeForClose(context: CloseGuardContext, work: UnsavedWork | null): void {
  if (work === null) {
    return;
  }

  work.freeze();
  context.frozenWork.add(work);
}

/** The usual question; asked again for as long as its answer leaves something unsaved. */
export async function askAboutUnsaved(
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

  const busy = busyState(halfSaved);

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

    const held = await patiently(context, hold.done, busy);

    if (!held.done) {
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

  const saved = await patiently(context, work.save(), busy);

  if (!saved.done || !work.hasUnsavedChanges()) {
    freezeForClose(context, work);

    return;
  }

  return askAboutUnsaved(context, departure, failureOf(work));
}
