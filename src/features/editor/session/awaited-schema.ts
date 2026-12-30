import type {
  AwaitingStop,
  SessionContext,
} from '@/common/types/features/editor/session/session-context';
import { setState } from './session-context';

/**
 * The sign goes at once, unless a schema is being opened or the open one is still to be deleted.
 * `isSilent`: passed over, nothing is missed.
 */
export function stopAwaiting(context: SessionContext, { isSilent }: AwaitingStop = {}): void {
  const { awaited, firstId } = context;

  if (awaited.arrived === null) {
    return;
  }

  // The awaited first schema counts as open
  const open = context.state.session?.schemaId ?? (context.state.isLoading ? firstId : undefined);
  const next = awaited.beingOpened;

  if (next !== null && next !== open) {
    awaited.arrived = () => context.state.session?.schemaId === next;
  } else if ([...awaited.deleting].some((entry) => entry.id === open)) {
    awaited.arrived = () => context.state.session?.schemaId !== open;
  } else if (isSilent) {
    awaited.arrived = null;
    setState(context, { isSwitching: false, isMissed: false });
  } else {
    arrive(context);
  }
}

/** The ways out chosen before the failure are off: their schema is chosen anew by a click. */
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
  setState(context, { isSwitching: true, isMissed: false });
}

export function headToSchema(context: SessionContext, to: string | undefined): void {
  if (to !== undefined) {
    headFor(context, () => context.state.session?.schemaId === to, to);
  }
}

export function isStillHeading(context: SessionContext, id: string | undefined): boolean {
  const { heading } = context.awaited;

  return heading === null || heading === id;
}

export function arrive(context: SessionContext): void {
  const { awaited } = context;

  if (awaited.arrived === null) {
    return;
  }

  const isMissed = !awaited.arrived();

  awaited.arrived = null;
  awaited.heading = null;
  setState(context, { isSwitching: false, isMissed });
}

/** Deleted by this window, and the project does not list it again. */
export function isAlreadyDeleted(context: SessionContext, id: string): boolean {
  const { awaited, queue } = context;

  return (
    awaited.deleted.has(id) && !queue.project().manifest.schemas.some((schema) => schema.id === id)
  );
}

/** Deleted here since it was chosen, or its row is still to go: passed over without a word. */
export function skipDeleted(context: SessionContext, id: string): boolean {
  const { awaited } = context;

  if (!isAlreadyDeleted(context, id)) {
    return false;
  }

  if (awaited.beingOpened === id) {
    awaited.beingOpened = null;
  }

  // Not over a third one chosen meanwhile
  if (isStillHeading(context, id)) {
    awaited.heading = null;
    stopAwaiting(context, { isSilent: true });
  }

  return true;
}
