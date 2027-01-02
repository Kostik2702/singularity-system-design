import type {
  SchemaChangeKind,
  SessionContext,
  SupersedeOptions,
} from '@/common/types/features/editor/session/session-context';
import type {
  AttemptOptions,
  OperationPress,
  OperationRun,
} from '@/common/types/features/editor/session/session-operation';
import type {
  ProjectSessionState,
  SchemaOperationResult,
} from '@/common/types/features/editor/session/project-session';
import type { ProjectError } from '@/common/types/storage/projects/project';
import { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import { ProjectOpError } from '@/features/editor/screen/errors';
import { arrive, callOff } from './awaited-schema';
import { hand } from './later-nodes';
import { isHeldOnSheet, pointer, pointerReleased } from './pointer';
import { hasWorked, setState } from './session-context';

/**
 * The controls of the right column (`data-keeps-schema`): a press on one works on the open schema.
 */
const CONTROL = 'button, input, textarea, select, label, [role=combobox]';

/**
 * One operation at a time. `postpones` outlives a pressed pointer; `isSchemaKept` leaves a sheet
 * held by a button live until the release. See docs/code/editing-session.md.
 */
async function exclusive(
  context: SessionContext,
  task: () => Promise<void>,
  options: AttemptOptions,
): Promise<void> {
  if (context.state.isBusy) {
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

/** `null` when another operation was running. `isBusy` is taken in the same tick. */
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

function beginOperation(context: SessionContext, options: AttemptOptions): OperationRun {
  const { operations, later } = context;
  const { postpones, isSchemaKept = postpones !== undefined } = options;
  const messages = keptMessages(context);

  operations.isFollowing = true;
  operations.isUnasked = false;
  operations.isPostponing = postpones !== undefined;
  operations.pointerHeld = operations.isPostponing ? pointerReleased() : Promise.resolve();
  const held = operations.pointerHeld;
  // What the press that began it started goes on on a live screen
  const isPressed = operations.isPostponing && pointer.isPressed && pointer.isFresh;

  notePress(context, isPressed);
  later.canTakeNodes = isPressed || postpones === NOTICE_KIND.create;
  operations.hasEditedSince = watchEdits(context);
  const isInHand = isSchemaKept && !isPressed && isHeldOnSheet();
  const run: OperationRun = { postpones, held, isFinished: false, thrown: null };

  setState(context, { isBusy: true, isUnlocked: isPressed || isInHand, ...messages });
  unlockWhileHeld(context, run, { isPressed, isInHand });

  return run;
}

/** A confirmed operation that follows another keeps what that one said. */
function keptMessages({
  state,
  operations,
}: SessionContext): Pick<ProjectSessionState, 'notice' | 'sheetAside'> {
  if (!operations.isFollowing) {
    return { notice: null, sheetAside: null };
  }

  return { notice: state.notice, sheetAside: state.sheetAside };
}

function notePress({ operations }: SessionContext, isPressed: boolean): void {
  operations.hasPressedControl =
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
    void run.held.then(() => setState(context, { isUnlocked: hasWorked(context) }));
  }

  // A release that comes after the end changes nothing: the next operation decides anew
  if (isInHand) {
    void pointerReleased({ isAny: true, isEndless: true }).then(() => {
      if (!run.isFinished) {
        setState(context, { isUnlocked: hasWorked(context) });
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

  // The open schema takes every type kept during its renaming, however late it came (the write may
  // end long before the release) and however the write ended.
  if (run.postpones === NOTICE_KIND.rename) {
    hand(context);
  }

  operations.isPostponing = false;
  run.isFinished = true;
  setState(context, { isBusy: false, isUnlocked: false });

  // The screen adds the kept types before the schema is left or written by the guard of the window
  if (later.handed !== null && later.handed.nodes.length > 0) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  runNext(context);
}

function runNext(context: SessionContext): void {
  const { operations, sessions } = context;
  const step = operations.confirmed.shift();

  if (step !== undefined) {
    step();

    return;
  }

  operations.isFollowing = false;
  const answered = operations.answeredLater;

  operations.answeredLater = null;

  if (answered !== null) {
    answered();
  } else if (context.state.leaveQuestion === null) {
    const next = operations.postponed;

    operations.postponed = null;

    if (next !== null && operations.failureCount === next.failureCount && !sessions.isFrozen) {
      next.run();
    }
  }

  // Nothing runs that could still bring it
  if (!context.state.isBusy && !operations.isFollowing) {
    arrive(context);
  }
}

/** `null` means it did not run: not done, and no error. */
export function outcome(done: SchemaOperationResult | null): SchemaOperationResult {
  return done ?? { ok: false, error: null };
}

/** Also records the failure for the close guard. */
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

    return (
      now?.schemaRevision !== before?.schemaRevision ||
      now?.contractsRevision !== before?.contractsRevision
    );
  };
}

/** The new schema is not opened over what the user does with the open one. */
export function shouldStay(context: SessionContext): boolean {
  const { openHolders, confirmed } = context.operations;

  return hasWorked(context) || openHolders.size > 0 || confirmed.length > 0;
}

export function supersede(context: SessionContext, { isClosing }: SupersedeOptions = {}): void {
  for (const held of [...context.operations.openHolders]) {
    held.newer?.(isClosing);
  }
}

export function holdOpen(context: SessionContext, newer?: (isClosing?: true) => void): () => void {
  supersede(context);
  const held = { newer };

  context.operations.openHolders.add(held);

  return () => {
    context.operations.openHolders.delete(held);
  };
}

export function inTurn(
  context: SessionContext,
  run: () => Promise<SchemaOperationResult>,
): Promise<SchemaOperationResult> {
  if (!context.operations.isFollowing) {
    return run();
  }

  return new Promise((resolve, reject) => {
    context.operations.confirmed.push((shouldDrop) => {
      if (shouldDrop) {
        resolve({ ok: false, error: null });
      } else {
        run().then(resolve, reject);
      }
    });
  });
}
