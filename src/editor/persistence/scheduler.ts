import type { Writer } from './writer';

export interface SchedulerOptions {
  writer: Writer;
  /** Quiet period after the LAST schema change before the timer writes, ms. */
  delayMs: number;
  /** Something is unsaved. */
  isDirty: () => boolean;
  /** Read at the moment of every decision, not once. */
  getAutosave: () => boolean;
  /** Called after a write started or ended: the status may have changed. */
  onChange: () => void;
}

/** Decides when the writer runs: the autosave timer, the repeat after a busy timer, the waiting loop. */
export interface Scheduler {
  readonly disposed: boolean;
  /** Arms the timer at the start of the session when something is already unsaved. */
  begin(): void;
  /** The schema changed: restarts the quiet period. */
  schemaChanged(): void;
  /** One cycle of the contracts alone (`Writer.start`), whatever autosave says. Call only while no write runs. */
  writeContracts(): void;
  /**
   * Waits for the running write and keeps writing while `mayStart()` allows; stops at the first
   * failure. After `detach()` nothing is started, unless `afterDetach` (the final flush of `close()`).
   */
  settle(mayStart: () => boolean, afterDetach?: boolean): Promise<void>;
  /** No write starts from the timer any more. */
  detach(): void;
}

export function createScheduler(options: SchedulerOptions): Scheduler {
  const { writer, delayMs, isDirty, getAutosave, onChange } = options;

  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // the autosave timer fired while a write was running: write again right after it
  let rerun = false;
  // the last cycle of the contracts alone: its failure says nothing of the sheet, so `settle` goes on after it
  let contractsRun: Promise<boolean> | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
    }

    timer = null;
  };

  const startWrite = () => {
    clearTimer();
    rerun = false;
    writer.start(afterWrite);
    onChange();
  };

  function afterWrite(ok: boolean) {
    // decided after the writer recorded the outcome: after an undo during the write the store looks clean
    const repeat = ok && rerun && isDirty() && getAutosave();

    rerun = false;

    if (repeat) {
      startWrite();
    }

    onChange();
  }

  const onTimer = () => {
    timer = null;

    if (disposed || !getAutosave()) {
      return;
    }

    if (writer.inFlight !== null) {
      rerun = true;

      return;
    }

    if (isDirty()) {
      startWrite();
    }
  };

  const arm = () => {
    timer = setTimeout(onTimer, delayMs);
  };

  return {
    get disposed() {
      return disposed;
    },
    begin: () => {
      if (isDirty()) {
        arm();
      }
    },
    schemaChanged: () => {
      // the timer is always armed and `getAutosave` is read when it fires, so a switch of the
      // setting between the edit and the firing is honoured
      clearTimer();

      // during a write the store may look clean (undo to the state before it): the timer still has
      // to look at the result
      if (isDirty() || writer.inFlight !== null) {
        arm();
      }
    },
    writeContracts: () => {
      // the timer of the sheet stays armed, and what it asked for during the cycle stands also after a failure
      writer.start(() => afterWrite(true), true);
      contractsRun = writer.inFlight;
      onChange();
    },
    settle: async (mayStart, afterDetach = false) => {
      for (;;) {
        const running = writer.inFlight;

        if (running !== null) {
          if (!(await running) && running !== contractsRun) {
            return;
          }

          continue;
        }

        if ((disposed && !afterDetach) || !isDirty() || !mayStart()) {
          return;
        }

        startWrite();
      }
    },
    detach: () => {
      disposed = true;
      rerun = false;
      clearTimer();
    },
  };
}
