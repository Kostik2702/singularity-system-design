import type {
  PostponingKind,
  SessionContext,
} from '../../../common/types/features/editor/session-context';
import type {
  CaughtError,
  SchemaOperationResult,
} from '../../../common/types/features/editor/project-session';
import type { ProjectError } from '../../../common/types/storage/project';
import { NOTICE_KIND } from '../../../common/constants/features/notice-kind';
import { ProjectOpError } from '../screen/errors';
import { arrive, callOff } from './awaited-schema';
import { hand } from './later-nodes';
import { heldOnSheet, pointer, pointerReleased } from './pointer';
import { hasWorked, setState } from './session-context';

/** The controls of the right column (`data-keeps-schema`): a press on one works on the open schema. */
const CONTROL = 'button, input, textarea, select, label, [role=combobox]';

/**
 * A way out (`select`, `leave`) asked while an operation runs waits for its end.
 * Only the last one waits: it is the latest intent of the user, and a second click on the same thing
 * must not run twice. It does not run when a rename or a deletion failed after it was chosen (the notice or
 * the question of the failure must stay in front of the user, and `select` would clear the notice); one chosen
 * after the failure runs as any click made over the notice. Nor does it run when the way out was decided
 * meanwhile (the window closes). While the question of the unsaved changes is open it is kept for the answer.
 * `postpones`: such an operation started with a pointer button down does not end before the release
 * (`pointerHeld`): the click of that press then comes while it still runs, and lands in the waiting slot.
 * `operations.running` covers the hold and the postponed way out that starts at the end.
 * What was confirmed during an operation runs after it (SSD-905, SSD-949), each started by the end of the
 * one before in the same tick, so `operations.running` covers them too; the way out goes after the last. Their start
 * keeps the notice of the one before.
 * `keeps`: the open schema stays open under it, so a sheet already held by a button stays live until the release
 * (SSD-958).
 */
async function exclusive(
  context: SessionContext,
  task: () => Promise<void>,
  postpones?: PostponingKind,
  keeps = postpones !== undefined,
): Promise<void> {
  const { operations, later, sessions } = context;

  if (context.state.busy) {
    return;
  }

  const notice = operations.following ? context.state.notice : null;

  operations.following = true;
  operations.unasked = false;
  operations.postponing = postpones !== undefined;
  operations.pointerHeld = operations.postponing ? pointerReleased() : Promise.resolve();
  const held = operations.pointerHeld;
  // what the press that began it started goes on on a live screen (SSD-878)
  const pressed = operations.postponing && pointer.pressed && pointer.fresh;

  operations.pressedControl =
    pressed && pointer.target?.closest?.(CONTROL)?.closest('[data-keeps-schema]') != null;
  operations.begunByPress = pressed
    ? { presses: pointer.presses, failures: operations.failureCount }
    : null;
  later.takesNodes = pressed || postpones === NOTICE_KIND.create;
  operations.editedSince = watchEdits(context);
  const inHand = keeps && !pressed && heldOnSheet();
  let finished = false;

  setState(context, { busy: true, unlocked: pressed || inHand, notice });

  if (pressed) {
    void held.then(() => setState(context, { unlocked: hasWorked(context) }));
  }

  // a release that comes after the end changes nothing: the next operation decides anew
  if (inHand) {
    void pointerReleased(true, true).then(() => {
      if (!finished) {
        setState(context, { unlocked: hasWorked(context) });
      }
    });
  }

  const running = task();
  let thrown: CaughtError | null = null;
  // Settles also when the task failed; the failure is reported by the task itself (a notice).
  const ended = (async () => {
    try {
      await running;
    } catch (error) {
      thrown = { error };
      callOff(context);
    }

    await held;

    // The open schema takes every type kept during its renaming, however late it came (the write may end long
    // before the release) and however the write ended.
    if (postpones === NOTICE_KIND.rename) {
      hand(context);
    }

    operations.postponing = false;
    finished = true;
    setState(context, { busy: false, unlocked: false });

    // the screen adds the kept types before the schema is left or written by the guard of the window
    if (later.handed !== null && later.handed.nodes.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    const step = operations.confirmed.shift();

    if (step !== undefined) {
      step();

      return;
    }

    operations.following = false;
    const answered = operations.answeredLater;

    operations.answeredLater = null;

    if (answered !== null) {
      answered();
    } else if (context.state.leaveQuestion === null) {
      const next = operations.postponed;

      operations.postponed = null;

      if (next !== null && operations.failureCount === next.failed && !sessions.frozen) {
        next.run();
      }
    }

    // nothing runs that could still bring it
    if (!context.state.busy && !operations.following) {
      arrive(context);
    }
  })();

  operations.running = ended;
  await ended;

  if (thrown !== null) {
    throw (thrown as CaughtError).error;
  }
}

/**
 * `exclusive` for a task with a result. `null` when the task did not run: another operation was running.
 * Started in the same tick (`exclusive` takes the `busy` flag before its first wait).
 */
export async function attempt<T>(
  context: SessionContext,
  task: () => Promise<T>,
  postpones?: PostponingKind,
  keeps?: boolean,
): Promise<T | null> {
  let result = null as T | null;

  await exclusive(
    context,
    async () => {
      result = await task();
    },
    postpones,
    keeps,
  );

  return result;
}

/** A failed create / rename / delete as seen by the caller; `null` (not done, no error) when it did not run. */
export function outcome(done: SchemaOperationResult | null): SchemaOperationResult {
  return done ?? { ok: false, error: null };
}

/** A failed create / rename / delete: the notice for the screen, and the record for the close guard; the result for the caller. */
export function failOperation(
  context: SessionContext,
  kind: typeof NOTICE_KIND.create | typeof NOTICE_KIND.rename | typeof NOTICE_KIND.delete,
  error: ProjectError,
): SchemaOperationResult {
  context.operations.failure = new ProjectOpError(error);
  callOff(context);
  setState(context, { notice: { kind, error } });

  return { ok: false, error };
}

export function watchEdits(context: SessionContext): () => boolean {
  const store = context.state.session?.store;
  const before = store?.getState();

  return () => {
    const now = store?.getState();

    return now?.schemaRev !== before?.schemaRev || now?.contractsRev !== before?.contractsRev;
  };
}

/** The new schema is not opened over what the user does with the open one. */
export function stays(context: SessionContext): boolean {
  const { openHolders, confirmed } = context.operations;

  return hasWorked(context) || openHolders.size > 0 || confirmed.length > 0;
}

export function supersede(context: SessionContext, closing?: true): void {
  for (const held of [...context.operations.openHolders]) {
    held.newer?.(closing);
  }
}

export function holdOpen(context: SessionContext, newer?: (closing?: true) => void): () => void {
  supersede(context);
  const held = { newer };

  context.operations.openHolders.add(held);

  return () => void context.operations.openHolders.delete(held);
}

/** Runs a renaming or a deletion, after the operation under way if there is one. */
export function inTurn(
  context: SessionContext,
  run: () => Promise<SchemaOperationResult>,
): Promise<SchemaOperationResult> {
  if (!context.operations.following) {
    return run();
  }

  return new Promise((resolve, reject) => {
    context.operations.confirmed.push((drop) => {
      if (drop) {
        resolve({ ok: false, error: null });
      } else {
        run().then(resolve, reject);
      }
    });
  });
}
