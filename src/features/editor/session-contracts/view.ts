import type { ContractsPhase } from '@/common/types/editor/store';
import type { SessionContractsContext } from '@/common/types/features/editor/session-contracts/session-contracts-context';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { CONTRACTS_OWNERSHIP } from '@/common/constants/storage/contracts-ownership';
import { joinOrBeginLoad } from './load';

export function enterView(context: SessionContractsContext): Promise<void> {
  const { isCurrent } = context;

  context.isInView = true;
  disarmRelease(context);

  if (!isCurrent() || context.isStartingOver) {
    return Promise.resolve();
  }

  return joinOrBeginLoad(context) ?? Promise.resolve();
}

export function leaveView(context: SessionContractsContext): void {
  const { store, isCurrent } = context;

  context.isInView = false;

  if (!isCurrent()) {
    return;
  }

  const { kind } = store.getState().contracts;

  if (kind === CONTRACTS_PHASE.loading) {
    // The load is also the one of a loader that joined it: it ends and the loader decides what to
    // release
    if (context.loaders > 0) {
      return;
    }

    context.active = null;
    context.loading = null;
    store.getState().cancelContractsLoad();
  } else if (kind === CONTRACTS_PHASE.ready) {
    releaseOrArm(context);
  }
}

export async function runWithContracts<Value>(
  context: SessionContractsContext,
  run: (phase: ContractsPhase) => Value,
): Promise<Value | null> {
  const { store, isCurrent } = context;

  if (!isCurrent() || context.isStartingOver) {
    return null;
  }

  context.loaders += 1;

  try {
    const pending = joinOrBeginLoad(context);

    if (pending !== null) {
      await pending;
    }

    // The session is gone (its late result never reached the store), or the load was dropped
    if (!isCurrent()) {
      return null;
    }

    const phase = store.getState().contracts;

    if (phase.kind !== CONTRACTS_PHASE.ready && phase.kind !== CONTRACTS_PHASE.blocked) {
      return null;
    }

    return run(phase);
  } finally {
    context.loaders -= 1;

    if (isDocumentUnused(context)) {
      releaseOrArm(context);
    }
  }
}

function isDocumentUnused(context: SessionContractsContext): boolean {
  const { store, isCurrent } = context;

  if (context.loaders !== 0 || context.isInView) {
    return false;
  }

  return isCurrent() && store.getState().contracts.kind === CONTRACTS_PHASE.ready;
}

function releaseOrArm(context: SessionContractsContext): void {
  const { hasSettledContracts } = context;

  if (hasSettledContracts()) {
    releaseDocument(context);
  } else {
    armRelease(context);
  }
}

function armRelease(context: SessionContractsContext): void {
  context.shouldReleaseWhenSettled = true;
  // Released from a microtask: the writer marks the part saved in that very `set`, and a release
  // nested in it would hand later listeners an old state.
  context.unwatch ??= context.store.subscribe(() =>
    queueMicrotask(() => releaseIfSettled(context)),
  );
}

function disarmRelease(context: SessionContractsContext): void {
  const { unwatch } = context;

  context.shouldReleaseWhenSettled = false;
  unwatch?.();
  context.unwatch = null;
}

/** Asked after the writer finished its own bookkeeping of the write. */
function releaseIfSettled(context: SessionContractsContext): void {
  if (!context.shouldReleaseWhenSettled) {
    return;
  }

  const { store, isCurrent, hasSettledContracts } = context;
  const { kind } = store.getState().contracts;

  if (!isCurrent() || kind !== CONTRACTS_PHASE.ready) {
    disarmRelease(context);

    return;
  }

  if (!hasSettledContracts()) {
    return;
  }

  // Refused when a step of the contracts is left: held until the next `leave`, as at an ordinary
  // one
  releaseDocument(context);
  disarmRelease(context);
}

// No reference to the released document stays: the next write reads the file
function releaseDocument(context: SessionContractsContext): void {
  const isReleased = context.store.getState().releaseContracts();

  if (isReleased) {
    context.base = { kind: CONTRACTS_OWNERSHIP.absent };
  }
}
