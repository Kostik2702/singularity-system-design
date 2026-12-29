import type { Writer } from './persistence-writer';

export interface SaveSchedulerOptions {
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
export interface SaveScheduler {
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

/** How a cycle ended, as the scheduler counts it. */
export interface ScheduledWriteEnd {
  isOk: boolean;
}

export interface SaveSchedulerContext extends Readonly<SaveSchedulerOptions> {
  disposed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  // the autosave timer fired while a write was running: write again right after it
  rerun: boolean;
  // the last cycle of the contracts alone: its failure says nothing of the sheet, so `settle` goes on after it
  contractsRun: Promise<boolean> | null;
}
