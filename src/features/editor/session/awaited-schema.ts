import type { SessionContext } from '../../../common/types/features/editor/session-context';
import { setState } from './session-context';

/**
 * The chosen schema that waits is off. The sign goes at once, unless one is being opened or the open one is still to
 * be deleted (SSD-959). `silent`: passed over, nothing is missed.
 */
export function stopAwaiting(context: SessionContext, silent?: true): void {
  const { awaited, firstId } = context;

  if (awaited.arrived === null) {
    return;
  }

  // the awaited first schema counts as open
  const open = context.state.session?.schemaId ?? (context.state.loading ? firstId : undefined);
  const next = awaited.beingOpened;

  if (next !== null && next !== open) {
    awaited.arrived = () => context.state.session?.schemaId === next;
  } else if ([...awaited.deleting].some((entry) => entry.id === open)) {
    awaited.arrived = () => context.state.session?.schemaId !== open;
  } else if (silent) {
    awaited.arrived = null;
    setState(context, { switching: false, missed: false });
  } else {
    arrive(context);
  }
}

/** An operation failed: the ways out chosen before it are off, so their schema is chosen anew by a click (FR-4). */
export function callOff(context: SessionContext): void {
  context.operations.failureCount += 1;
  context.awaited.heading = null;
  stopAwaiting(context);
}

export function headFor(
  context: SessionContext,
  arrived: () => boolean,
  to: string | null = null,
): void {
  context.awaited.arrived = arrived;
  context.awaited.heading = to;
  setState(context, { switching: true, missed: false });
}

export function arrive(context: SessionContext): void {
  const { awaited } = context;

  if (awaited.arrived === null) {
    return;
  }

  const missed = !awaited.arrived();

  awaited.arrived = null;
  awaited.heading = null;
  setState(context, { switching: false, missed });
}

/** Deleted here since it was chosen, or its row is still to go: passed over without a word (G-26). */
export function passedOver(context: SessionContext, id: string): boolean {
  const { awaited, queue } = context;

  if (!awaited.deleted.has(id) || queue.project().manifest.schemas.some((e) => e.id === id)) {
    return false;
  }

  if (awaited.beingOpened === id) {
    awaited.beingOpened = null;
  }

  // not over a third one chosen meanwhile
  if (awaited.heading === id || awaited.heading === null) {
    awaited.heading = null;
    stopAwaiting(context, true);
  }

  return true;
}
