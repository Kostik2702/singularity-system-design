import type { SessionContext } from '../../../common/types/features/editor/session-context';
import type {
  OperationOptions,
  PostponedWayOut,
  Session,
} from '../../../common/types/features/editor/project-session';
import type { Persistence } from '../../../common/types/editor/persistence';
import { LEAVE_ANSWER } from '../../../common/constants/features/leave-answer';
import { NOTICE_KIND } from '../../../common/constants/features/notice-kind';
import { callOff, headFor, stopAwaiting } from './awaited-schema';
import { askLeave, halfSaved } from './leave-question';
import { attempt, stays, supersede, watchEdits } from './operations';
import { refusedSince, sayIfUntold } from './pending-reversal';
import { heldOnSheet, laterPressesReleased, pointer, pointerReleased } from './pointer';
import { setState } from './session-context';

/**
 * Runs `go` (the way out of the open schema) after the question of its unsaved changes is settled.
 * A waiting reversal and a save under way are waited for first, without a time limit, and the rest is decided
 * after them, by what is unsaved and by the autosave setting of that moment (FR-5); with autosave off no save
 * is started by the way out. Autosave off and something unsaved: ask. Otherwise save quietly, and ask only when that fails (the
 * error goes into the question). The question is asked OUTSIDE `exclusive`: `flush` of the window
 * waits for the running operation, and an operation that waits for an answer would hang the close.
 * An answer starts its operation in the same breath (`answerLeave` calls `exclusive` at once), or at the
 * end of what runs and was confirmed, so `operations.running` holds it either way. It goes where the latest way out
 * chosen meanwhile goes, and nowhere when a rename or a deletion failed since that one was chosen (since the
 * question, if none).
 * Settles with what `go` returned, or `null` when `go` did not run (busy, "Cancel", unsaved changes left).
 * `again` runs the same way out once more; with it, a call that meets a running operation
 * is postponed to the end of that operation instead of being refused (SSD-382). `postpones`: this
 * departure is a creation: no way out takes its place.
 */
export function depart<T = void>(
  context: SessionContext,
  go: (discard: boolean) => Promise<T> | T,
  { again, postpones, to, off }: OperationOptions = {},
): Promise<T | null> {
  const { operations, awaited, reversal } = context;

  return new Promise((resolve, reject) => {
    const heads = (target: string | undefined) => {
      if (target !== undefined) {
        headFor(context, () => context.state.session?.schemaId === target, target);
      }
    };

    /** The way out to `target` stops here; a schema chosen meanwhile stays on its way. */
    const dropped = (target: string | undefined) => {
      awaited.beingOpened = null;

      if (awaited.heading === null || awaited.heading === target) {
        awaited.heading = null;
        stopAwaiting(context);
      }

      return null;
    };

    if (off?.()) {
      resolve(null);

      return;
    }

    if (operations.following && again !== undefined && context.state.leaveQuestion === null) {
      supersede(context);
      const failed =
        operations.begunByPress?.presses === pointer.presses
          ? operations.begunByPress.failures
          : operations.failureCount;

      // the latest choice stands: a way out of the project calls the chosen schema off (the open one still to be
      // deleted stays awaited)
      if (to === undefined) {
        awaited.heading = null;
        stopAwaiting(context);
      }
      // chosen before a failure (at the press): off already, so it is not on its way
      else if (failed !== operations.failureCount) {
        awaited.heading = null;
      }
      // the open one, chosen while nothing replaces it, is not on its way
      else if (
        awaited.arrived !== null ||
        operations.postponing ||
        to !== context.state.session?.schemaId
      ) {
        heads(to);
      }

      const chosenAt = reversal.refusal;

      operations.postponed = {
        go,
        to,
        off,
        failed,
        run: () => {
          // a reversal refused since this choice keeps the user here; an earlier one does not (SSD-822)
          if (reversal.refusal === chosenAt) {
            again();
          } else {
            sayIfUntold(context, reversal.refusal!);
          }
        },
      };
      resolve(null);

      return;
    }

    if (context.state.busy || context.state.leaveQuestion !== null) {
      resolve(null);

      return;
    }

    const ask = (failure: Persistence['failure']) => {
      const failedBefore = operations.failureCount;

      askLeave(context, failure, (answer) => {
        if (answer === LEAVE_ANSWER.cancel) {
          // the way out chosen after the one asked about goes with it (G-25)
          operations.postponed = null;
          awaited.heading = null;
          stopAwaiting(context);
          resolve(null);

          return;
        }

        // The same question once more, with the reason of the failure, when half of a linked step is
        // on disk: the way out stays closed and the screen has no other notice for it
        let reasked = false;
        const askAgain = () => {
          reasked = true;
          ask(context.state.session?.persistence.failure ?? null);

          return null;
        };

        const answered = () => {
          let way: Omit<PostponedWayOut, 'run'> = { go, to, off, failed: failedBefore };

          // a creation is confirmed itself: no way out takes its place, and no failure stops it
          if (!postpones) {
            // one that was called off does not take the place of the one asked about (FR-10)
            if (!operations.postponed?.off?.()) {
              way = operations.postponed ?? way;
            }

            operations.postponed = null;
          }

          const stopped =
            !postpones && (operations.failureCount !== way.failed || way.off?.() === true);

          // the changes are given up only for the way out they were given up for
          if (stopped && answer === LEAVE_ANSWER.discard) {
            resolve(null);

            return;
          }

          const answeredTask = async () => {
            if (!stopped) {
              heads(way.to);
              awaited.beingOpened = way.to ?? null;
            }

            const chosenAt = reversal.refusal;
            const held = await gestureEnds(context);
            const goOn = way.go as typeof go;

            if (answer === LEAVE_ANSWER.discard) {
              return await discardThen(context, goOn, askAgain);
            }

            if (
              held &&
              (refusedSince(context, chosenAt) || !(await settled(context, context.state.session)))
            ) {
              return dropped(way.to);
            }

            if (!(await saved(context.state.session))) {
              awaited.beingOpened = null;
              callOff(context);

              if (halfSaved(context)) {
                return askAgain();
              }

              setState(context, { notice: { kind: NOTICE_KIND.unsaved } });

              return null;
            }

            return stopped ? null : await goOn(false);
          };

          const said = context.state.notice;

          attempt(context, () => whileDeparting(context, answeredTask), postpones).then((done) => {
            if (!reasked) {
              resolve(done);
            }
          }, reject);

          // what failed stays said: nothing new was chosen
          if (stopped) {
            setState(context, { notice: said });
          }
        };

        if (operations.following) {
          operations.answeredLater = answered;
        } else {
          answered();
        }
      });
    };

    const current = context.state.session;
    // the autosave setting and the unsaved changes of now decide only when nothing is waited for
    const waits = reversal.pending !== null || (current?.persistence.underWay() ?? null) !== null;
    const wouldLose = () =>
      current !== null &&
      !context.callbacks.getAutosave() &&
      current.persistence.hasUnsavedChanges();

    // a creation asks only once the pointer is let go (SSD-878)
    if (!waits && wouldLose() && !(postpones && pointer.pressed && pointer.fresh)) {
      ask(null);

      return;
    }

    // when the question is asked from the operation below, its answer settles the promise
    let asked = false;
    const askAfter = async () => {
      if (postpones) {
        await operations.pointerHeld;
        await laterPressesReleased(operations.pressesAtCreate);

        // nobody leaves the open schema: nothing to ask
        if (stays(context)) {
          // so it stays even if what held it is closed by the end: its changes would be dropped
          operations.unasked = true;

          return go(false);
        }
      }

      // a way out that was called off asks nothing (G-30)
      if (off?.()) {
        return null;
      }

      asked = true;
      ask(current?.persistence.failure ?? null);

      return null;
    };

    const quietTask = async () => {
      heads(to);
      awaited.beingOpened = to ?? null;
      const chosenAt = reversal.refusal;
      const held = await gestureEnds(context);

      if (held && refusedSince(context, chosenAt)) {
        return dropped(to);
      }

      if ((held || waits) && !(await settled(context, current))) {
        return dropped(to);
      }

      if (postpones && wouldLose()) {
        await operations.pointerHeld;
        await laterPressesReleased(operations.pressesAtCreate);

        // the click of that press may have saved the schema or switched the autosave on: decided anew (FR-7)
        if (!(await settled(context, current))) {
          return dropped(to);
        }
      }

      if (wouldLose()) {
        return askAfter();
      }

      return (await saved(current)) ? await go(false) : askAfter();
    };

    void attempt(context, () => whileDeparting(context, quietTask), postpones).then((done) => {
      if (!asked) {
        resolve(done);
      }
    }, reject);
  });
}

/**
 * A button held on the sheet: what is being dragged or connected reaches the document at the release only, so a
 * way out decides what to save after it, however long it is held (SSD-952). The sheet stays live for that.
 * A creation and a renaming wait by their own rules (`operations.pointerHeld`). True: it waited, so a write or a
 * reversal may have been started meanwhile.
 */
async function gestureEnds(context: SessionContext): Promise<boolean> {
  if (context.operations.postponing || !heldOnSheet()) {
    return false;
  }

  setState(context, { unlocked: true });
  await pointerReleased(true, true);
  setState(context, { unlocked: false });

  return true;
}

async function whileDeparting<T>(context: SessionContext, task: () => Promise<T>): Promise<T> {
  context.sessions.departing = true;

  try {
    return await task();
  } finally {
    context.sessions.departing = false;
    context.awaited.beingOpened = null;
  }
}

/** Waits for the reversal and for the save under way until neither is left; false: the way out stops. */
async function settled(context: SessionContext, current: Session | null): Promise<boolean> {
  for (;;) {
    const underWay = current?.persistence.underWay() ?? null;

    if (context.reversal.pending !== null) {
      const end = await context.reversal.pending;

      if (end.refused) {
        sayIfUntold(context, end);

        return false;
      }

      // the reversal that was waited for is not an edit made during the creation (SSD-876)
      context.operations.editedSince = watchEdits(context);
    } else if (underWay !== null) {
      await underWay;
    } else {
      return true;
    }
  }
}

/**
 * The way out after "Don't save" (FR-8). From the answer until the end of `go` no new save of this schema
 * starts, neither by the way out nor by the timer; a save under way is waited for and the disk is looked at
 * after it: with half of a linked step there `halfway` runs instead of `go`. When the way out did not happen
 * (the other schema was not opened or created), the schema stays, unsaved and saved as usual again.
 */
async function discardThen<T>(
  context: SessionContext,
  go: (discard: boolean) => Promise<T> | T,
  halfway: () => null,
): Promise<T | null> {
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

    return halfSaved(context) ? halfway() : await go(true);
  } finally {
    if (context.state.session === current && !context.sessions.discarded.has(current.key)) {
      release();
    }
  }
}

/** Writes the unsaved changes of the session; false when some are left. */
async function saved(current: Session | null): Promise<boolean> {
  return current === null || (await current.persistence.saveAll());
}
