import type { SaveStatusContext } from '@/common/types/editor/persistence-context';
import { deriveStatus } from './status';

/** Waits also for the calls of `save` / `flush` / `close` that may still start a write. */
export async function waitUntilIdle(context: SaveStatusContext): Promise<void> {
  for (;;) {
    if (context.writer.inFlight !== null) {
      await context.writer.inFlight;
    } else if (context.settling.size > 0) {
      await Promise.allSettled(context.settling);
    } else {
      return;
    }
  }
}

/** One watch at a time. */
export function watchSaveEnd(context: SaveStatusContext): void {
  if (
    context.isWatchingEnd ||
    context.writer.inFlight === null ||
    context.endListeners.size === 0
  ) {
    return;
  }

  context.isWatchingEnd = true;

  void waitUntilIdle(context).then(() => {
    context.isWatchingEnd = false;

    for (const listener of [...context.endListeners]) {
      listener();
    }
  });
}

export function refreshStatus(context: SaveStatusContext): void {
  // Before the early return below: a repeated write does not change the status
  watchSaveEnd(context);

  if (context.writer.inFlight === null && !context.writer.hasUnsavedChanges) {
    context.writer.clearError();
  }

  const next = deriveStatus({
    isWriting: context.writer.inFlight !== null,
    isDirty: context.writer.hasUnsavedChanges,
    hasFailed: context.writer.lastError !== null,
  });

  if (next === context.status) {
    return;
  }

  context.status = next;

  for (const listener of [...context.listeners]) {
    listener();
  }
}
