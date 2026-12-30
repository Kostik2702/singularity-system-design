import type {
  SaveSchedulerOptions,
  SaveScheduler,
  SaveSchedulerContext,
  ScheduledWriteEnd,
} from '@/common/types/editor/scheduler';

export function createScheduler(options: SaveSchedulerOptions): SaveScheduler {
  const context = createSchedulerContext(options);

  return {
    get isDisposed() {
      return context.isDisposed;
    },
    begin: () => beginSchedule(context),
    schemaChanged: () => restartQuietPeriod(context),
    writeContracts: () => writeContractsAlone(context),
    settle: (mayStart, isAfterDetach) => settleWrites(context, mayStart, isAfterDetach),
    detach: () => stopSchedule(context),
  };
}

function createSchedulerContext(options: SaveSchedulerOptions): SaveSchedulerContext {
  const { writer, delayMs, isDirty, isAutosaveOn, onChange } = options;

  return {
    writer,
    delayMs,
    isDirty,
    isAutosaveOn,
    onChange,
    isDisposed: false,
    timer: null,
    shouldRerun: false,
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
  const { isAutosaveOn, isDirty } = context;

  context.timer = null;

  if (context.isDisposed || !isAutosaveOn()) {
    return;
  }

  if (context.writer.inFlight !== null) {
    context.shouldRerun = true;

    return;
  }

  if (isDirty()) {
    startWrite(context);
  }
}

function startWrite(context: SaveSchedulerContext): void {
  const { onChange } = context;

  clearTimer(context);
  context.shouldRerun = false;
  context.writer.start((isOk) => handleWriteEnd(context, { isOk }));
  onChange();
}

function shouldAutosave(context: SaveSchedulerContext): boolean {
  const { isDirty, isAutosaveOn } = context;

  return isDirty() && isAutosaveOn();
}

function handleWriteEnd(context: SaveSchedulerContext, { isOk }: ScheduledWriteEnd): void {
  const { onChange } = context;
  // Decided after the writer recorded the outcome: after an undo during the write the store looks
  // clean
  const shouldRepeat = isOk && context.shouldRerun && shouldAutosave(context);

  context.shouldRerun = false;

  if (shouldRepeat) {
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

  // The timer is always armed and reads `isAutosaveOn` when it fires, so a switch of the setting
  // between the edit and the firing is honoured
  clearTimer(context);

  // During a write the store may look clean (undo to the state before it): the timer still has to
  // look at the result
  if (isDirty() || context.writer.inFlight !== null) {
    armTimer(context);
  }
}

function writeContractsAlone(context: SaveSchedulerContext): void {
  const { onChange } = context;

  // The timer of the sheet stays armed, and what it asked for during the cycle stands also after a
  // failure
  context.writer.start(() => handleWriteEnd(context, { isOk: true }), { isContractsOnly: true });
  context.contractsRun = context.writer.inFlight;
  onChange();
}

/** After `detach` only the final flush (`isAfterDetach`) may start a write. */
function isStopped(context: SaveSchedulerContext, isAfterDetach: boolean): boolean {
  return context.isDisposed && !isAfterDetach;
}

async function settleWrites(
  context: SaveSchedulerContext,
  mayStart: () => boolean,
  isAfterDetach = false,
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

    if (isStopped(context, isAfterDetach) || !isDirty() || !mayStart()) {
      return;
    }

    startWrite(context);
  }
}

function stopSchedule(context: SaveSchedulerContext): void {
  context.isDisposed = true;
  context.shouldRerun = false;
  clearTimer(context);
}
