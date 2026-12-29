import type { ContractsPhase } from '../../../common/types/editor/store';
import type { SessionContractsContext } from '../../../common/types/features/editor/session-contracts-context';
import { CONTRACTS_PHASE } from '../../../common/constants/editor/contracts-phase';
import { joinOrBeginLoad } from './load';

export function enterView(context: SessionContractsContext): Promise<void> {
  const { isCurrent } = context;

  context.inView = true;
  disarmRelease(context);

  if (!isCurrent() || context.starting) {
    return Promise.resolve();
  }

  return joinOrBeginLoad(context) ?? Promise.resolve();
}

export function leaveView(context: SessionContractsContext): void {
  const { store, isCurrent } = context;

  context.inView = false;

  if (!isCurrent()) {
    return;
  }

  const { kind } = store.getState().contracts;

  if (kind === CONTRACTS_PHASE.loading) {
    // the load is also the one of a loader that joined it: it ends and the loader decides what to release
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

/** The loader of `SessionContracts.withContracts`. */
export async function runWithContracts<T>(
  context: SessionContractsContext,
  run: (phase: ContractsPhase) => T,
): Promise<T | null> {
  const { store, isCurrent } = context;

  if (!isCurrent() || context.starting) {
    return null;
  }

  context.loaders += 1;

  try {
    const pending = joinOrBeginLoad(context);

    if (pending !== null) {
      await pending;
    }

    // the session is gone (its late result never reached the store), or the load was dropped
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

/** A `ready` document with no loader left and the view not entered. */
function isDocumentUnused(context: SessionContractsContext): boolean {
  const { store, isCurrent } = context;

  if (context.loaders !== 0 || context.inView) {
    return false;
  }

  return isCurrent() && store.getState().contracts.kind === CONTRACTS_PHASE.ready;
}

/** Releases a `ready` document now, or as soon as its part is settled. */
function releaseOrArm(context: SessionContractsContext): void {
  const { store, contractsSettled } = context;

  if (contractsSettled()) {
    store.getState().releaseContracts();
  } else {
    armRelease(context);
  }
}

function armRelease(context: SessionContractsContext): void {
  context.releaseWhenSettled = true;
  // Asked from a microtask, not inside the notification: the writer marks the part saved in that very
  // `set`, and a release nested in it would hand the listeners that follow a state that is already old.
  context.unwatch ??= context.store.subscribe(() =>
    queueMicrotask(() => releaseIfSettled(context)),
  );
}

function disarmRelease(context: SessionContractsContext): void {
  const { unwatch } = context;

  context.releaseWhenSettled = false;
  unwatch?.();
  context.unwatch = null;
}

/** The part may have just settled; asked after the writer finished its own bookkeeping of the write. */
function releaseIfSettled(context: SessionContractsContext): void {
  if (!context.releaseWhenSettled) {
    return;
  }

  const { store, isCurrent, contractsSettled } = context;
  const { kind } = store.getState().contracts;

  if (!isCurrent() || kind !== CONTRACTS_PHASE.ready) {
    disarmRelease(context);

    return;
  }

  if (!contractsSettled()) {
    return;
  }

  // refused when a step of the contracts is left: held until the next `leave`, as at an ordinary one
  store.getState().releaseContracts();
  disarmRelease(context);
}
