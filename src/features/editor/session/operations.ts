import type {
  SchemaChangeKind,
  SessionContext,
  SupersedeOptions,
} from '../../../common/types/features/editor/session-context';
import type {
  AttemptOptions,
  OperationPress,
  OperationRun,
} from '../../../common/types/features/editor/session-operation';
import type { SchemaOperationResult } from '../../../common/types/features/editor/project-session';
import type { ProjectError } from '../../../common/types/storage/project';
import { NOTICE_KIND } from '../../../common/constants/features/notice-kind';
import { ProjectOpError } from '../screen/errors';
import { arrive, callOff } from './awaited-schema';
import { hand } from './later-nodes';
import { isHeldOnSheet, pointer, pointerReleased } from './pointer';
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
 * `isSchemaKept`: the open schema stays open under it, so a sheet already held by a button stays live until the release
 * (SSD-958).
 */
async function exclusive(
  context: SessionContext,
  task: () => Promise<void>,
  options: AttemptOptions,
): Promise<void> {
  if (context.state.busy) {
    return;
  }

  const run = beginOperation(context, options);
  const running = task();
  const ended = finishOperation(context, run, running);

  context.operations.running = ended;
  await ended;

  if (run.thrown !== null) {
    throw run.thrown.error;
  }
}

/**
 * `exclusive` for a task with a result. `null` when the task did not run: another operation was running.
 * Started in the same tick (`exclusive` takes the `busy` flag before its first wait).
 */
export async function attempt<Result>(
  context: SessionContext,
  task: () => Promise<Result>,
  options: AttemptOptions = {},
): Promise<Result | null> {
  let result = null as Result | null;

  await exclusive(
    context,
    async () => {
      result = await task();
    },
    options,
  );

  return result;
}

/** Everything that happens before the task starts, in the same tick. */
function beginOperation(context: SessionContext, options: AttemptOptions): OperationRun {
  const { operations, later } = context;
  const { postpones, isSchemaKept = postpones !== undefined } = options;
  const notice = operations.following ? context.state.notice : null;

  operations.following = true;
  operations.unasked = false;
  operations.postponing = postpones !== undefined;
  operations.pointerHeld = operations.postponing ? pointerReleased() : Promise.resolve();
  const held = operations.pointerHeld;
  // what the press that began it started goes on on a live screen (SSD-878)
  const isPressed = operations.postponing && pointer.pressed && pointer.fresh;

  notePress(context, isPressed);
  later.takesNodes = isPressed || postpones === NOTICE_KIND.create;
  operations.editedSince = watchEdits(context);
  const isInHand = isSchemaKept && !isPressed && isHeldOnSheet();
  const run: OperationRun = { postpones, held, isFinished: false, thrown: null };

  setState(context, { busy: true, unlocked: isPressed || isInHand, notice });
  unlockWhileHeld(context, run, { isPressed, isInHand });

  return run;
}

function notePress({ operations }: SessionContext, isPressed: boolean): void {
  operations.pressedControl =
    isPressed && Boolean(pointer.target?.closest?.(CONTROL)?.closest('[data-keeps-schema]'));
  operations.begunByPress = isPressed
    ? { presses: pointer.presses, failureCount: operations.failureCount }
    : null;
}

function unlockWhileHeld(
  context: SessionContext,
  run: OperationRun,
  { isPressed, isInHand }: OperationPress,
): void {
  if (isPressed) {
    void run.held.then(() => setState(context, { unlocked: hasWorked(context) }));
  }

  // a release that comes after the end changes nothing: the next operation decides anew
  if (isInHand) {
    void pointerReleased({ isAny: true, isEndless: true }).then(() => {
      if (!run.isFinished) {
        setState(context, { unlocked: hasWorked(context) });
      }
    });
  }
}

// Settles also when the task failed; the failure is reported by the task itself (a notice).
async function finishOperation(
  context: SessionContext,
  run: OperationRun,
  running: Promise<void>,
): Promise<void> {
  const { operations, later } = context;

  try {
    await running;
  } catch (error) {
    run.thrown = { error };
    callOff(context);
  }

  await run.held;

  // The open schema takes every type kept during its renaming, however late it came (the write may end long
  // before the release) and however the write ended.
  if (run.postpones === NOTICE_KIND.rename) {
    hand(context);
  }

  operations.postponing = false;
  run.isFinished = true;
  setState(context, { busy: false, unlocked: false });

  // the screen adds the kept types before the schema is left or written by the guard of the window
  if (later.handed !== null && later.handed.nodes.length > 0) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  runNext(context);
}

/** What follows an operation: what was confirmed, else the answer to the question, else the way out. */
function runNext(context: SessionContext): void {
  const { operations, sessions } = context;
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

    if (next !== null && operations.failureCount === next.failureCount && !sessions.frozen) {
      next.run();
    }
  }

  // nothing runs that could still bring it
  if (!context.state.busy && !operations.following) {
    arrive(context);
  }
}

/** A failed create / rename / delete as seen by the caller; `null` (not done, no error) when it did not run. */
export function outcome(done: SchemaOperationResult | null): SchemaOperationResult {
  return done ?? { ok: false, error: null };
}

/** A failed create / rename / delete: the notice for the screen, and the record for the close guard; the result for the caller. */
export function failOperation(
  context: SessionContext,
  kind: SchemaChangeKind,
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

export function supersede(context: SessionContext, { isClosing }: SupersedeOptions = {}): void {
  for (const held of [...context.operations.openHolders]) {
    held.newer?.(isClosing);
  }
}

export function holdOpen(context: SessionContext, newer?: (closing?: true) => void): () => void {
  supersede(context);
  const held = { newer };

  context.operations.openHolders.add(held);

  return () => {
    context.operations.openHolders.delete(held);
  };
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
