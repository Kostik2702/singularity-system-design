import type {
  SaveSchedulerOptions,
  SaveScheduler,
  SaveSchedulerContext,
  ScheduledWriteEnd,
} from '../../common/types/editor/scheduler';

export function createScheduler(options: SaveSchedulerOptions): SaveScheduler {
  const context = createSchedulerContext(options);

  return {
    get disposed() {
      return context.disposed;
    },
    begin: () => beginSchedule(context),
    schemaChanged: () => restartQuietPeriod(context),
    writeContracts: () => writeContractsAlone(context),
    settle: (mayStart, afterDetach) => settleWrites(context, mayStart, afterDetach),
    detach: () => stopSchedule(context),
  };
}

function createSchedulerContext(options: SaveSchedulerOptions): SaveSchedulerContext {
  const { writer, delayMs, isDirty, getAutosave, onChange } = options;

  return {
    writer,
    delayMs,
    isDirty,
    getAutosave,
    onChange,
    disposed: false,
    timer: null,
    rerun: false,
    contractsRun: null,
  };
}

function clearTimer(context: SaveSchedulerContext): void {
  if (context.timer !== null) {
    clearTimeout(context.timer);
  }

  context.timer = null;
}

function armTimer(context: SaveSchedulerContext): void {
  context.timer = setTimeout(() => handleTimer(context), context.delayMs);
}

function handleTimer(context: SaveSchedulerContext): void {
  const { getAutosave, isDirty } = context;

  context.timer = null;

  if (context.disposed || !getAutosave()) {
    return;
  }

  if (context.writer.inFlight !== null) {
    context.rerun = true;

    return;
  }

  if (isDirty()) {
    startWrite(context);
  }
}

function startWrite(context: SaveSchedulerContext): void {
  const { onChange } = context;

  clearTimer(context);
  context.rerun = false;
  context.writer.start((isOk) => handleWriteEnd(context, { isOk }));
  onChange();
}

/** Something is unsaved and may be written unasked. */
function wantsAutosave(context: SaveSchedulerContext): boolean {
  const { isDirty, getAutosave } = context;

  return isDirty() && getAutosave();
}

function handleWriteEnd(context: SaveSchedulerContext, { isOk }: ScheduledWriteEnd): void {
  const { onChange } = context;
  // decided after the writer recorded the outcome: after an undo during the write the store looks clean
  const repeat = isOk && context.rerun && wantsAutosave(context);

  context.rerun = false;

  if (repeat) {
    startWrite(context);
  }

  onChange();
}

function beginSchedule(context: SaveSchedulerContext): void {
  const { isDirty } = context;

  if (isDirty()) {
    armTimer(context);
  }
}

function restartQuietPeriod(context: SaveSchedulerContext): void {
  const { isDirty } = context;

  // the timer is always armed and `getAutosave` is read when it fires, so a switch of the
  // setting between the edit and the firing is honoured
  clearTimer(context);

  // during a write the store may look clean (undo to the state before it): the timer still has
  // to look at the result
  if (isDirty() || context.writer.inFlight !== null) {
    armTimer(context);
  }
}

function writeContractsAlone(context: SaveSchedulerContext): void {
  const { onChange } = context;

  // the timer of the sheet stays armed, and what it asked for during the cycle stands also after a failure
  context.writer.start(() => handleWriteEnd(context, { isOk: true }), { isContractsOnly: true });
  context.contractsRun = context.writer.inFlight;
  onChange();
}

/** After `detach` only the final flush (`afterDetach`) may start a write. */
function isStopped(context: SaveSchedulerContext, afterDetach: boolean): boolean {
  return context.disposed && !afterDetach;
}

async function settleWrites(
  context: SaveSchedulerContext,
  mayStart: () => boolean,
  afterDetach = false,
): Promise<void> {
  const { isDirty } = context;

  for (;;) {
    const running = context.writer.inFlight;

    if (running !== null) {
      const isWritten = await running;

      if (!isWritten && running !== context.contractsRun) {
        return;
      }

      continue;
    }

    if (isStopped(context, afterDetach) || !isDirty() || !mayStart()) {
      return;
    }

    startWrite(context);
  }
}

function stopSchedule(context: SaveSchedulerContext): void {
  context.disposed = true;
  context.rerun = false;
  clearTimer(context);
}
