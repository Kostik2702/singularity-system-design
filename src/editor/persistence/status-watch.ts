import type { SaveStatusContext } from '../../common/types/editor/persistence-context';
import { deriveStatus } from './status';

/** Waits until no write runs and no call of `save` / `flush` / `close` may start one more. */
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

/** Tells the `onSaveEnd` listeners when the saving under way has ended; one watch at a time. */
export function watchSaveEnd(context: SaveStatusContext): void {
  if (context.watchingEnd || context.writer.inFlight === null || context.endListeners.size === 0) {
    return;
  }

  context.watchingEnd = true;
  void waitUntilIdle(context).then(() => {
    context.watchingEnd = false;

    for (const listener of [...context.endListeners]) {
      listener();
    }
  });
}

export function refreshStatus(context: SaveStatusContext): void {
  // before the early return below: a repeated write does not change the status
  watchSaveEnd(context);

  if (context.writer.inFlight === null && !context.writer.unsaved) {
    context.writer.clearError();
  }

  const next = deriveStatus({
    writing: context.writer.inFlight !== null,
    dirty: context.writer.unsaved,
    failed: context.writer.lastError !== null,
  });

  if (next === context.status) {
    return;
  }

  context.status = next;

  for (const listener of [...context.listeners]) {
    listener();
  }
}
