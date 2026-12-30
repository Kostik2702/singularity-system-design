// What the person does with the contracts view, the reversal of an edge included.
import type { Walk } from './session';

export function enter(walk: Walk) {
  walk.isInView = true;
  void walk.contracts.enter().catch(() => undefined);
}

export function leave(walk: Walk) {
  if (!walk.isInView) {
    return;
  }

  const state = walk.store.getState();

  if (
    state.contracts.kind === 'ready' &&
    (state.undoScope?.kind === 'contracts' || state.redoScope?.kind === 'contracts')
  ) {
    walk.seen.leavesWithSteps += 1;
  }

  walk.isInView = false;
  walk.contracts.leave();

  if (state.contracts.kind === 'ready' && walk.store.getState().contracts.kind === 'unloaded') {
    walk.seen.released += 1;
  }
}

export function retry(walk: Walk) {
  if (walk.isInView) {
    void walk.contracts.retry().catch(() => undefined);
  }
}

export function startOver(walk: Walk) {
  if (walk.store.getState().contracts.kind !== 'blocked') {
    return;
  }

  walk.seen.startOvers += 1;
  void walk.contracts.startOver().catch(() => undefined);
}

export function remove(walk: Walk) {
  const phase = walk.store.getState().contracts;
  const contractsFile =
    phase.kind === 'ready' ? (phase.doc.edges['e1']?.[0] as { id: string } | undefined) : undefined;

  if (walk.isInView && contractsFile) {
    walk.store.getState().dispatch({
      type: 'removeContract',
      edgeId: 'e1',
      contractId: contractsFile.id,
    });
  }
}

/** Turns an edge round once the document is there; a blocked one is only counted. */
function turnEdge(walk: Walk, phase: { kind: string }) {
  if (phase.kind === 'blocked') {
    walk.seen.blocked += 1;

    return true;
  }

  walk.store.getState().dispatch({ type: 'reverseEdge', id: walk.random() < 0.7 ? 'e1' : 'e4' });

  return true;
}

export function reverse(walk: Walk) {
  if (walk.isInView || walk.isPending) {
    return;
  }

  const step = (phase: { kind: string }) => turnEdge(walk, phase);

  if (walk.store.getState().contracts.kind === 'ready') {
    step(walk.store.getState().contracts);

    return;
  }

  walk.isPending = true;
  walk.seen.waits += 1;

  if (walk.store.getState().canUndo || walk.store.getState().canRedo) {
    walk.seen.waitsWithHistory += 1;
  }

  walk.waitOver = new Promise((over) => {
    void walk.contracts
      .withContracts(step)
      .then((isApplied) => {
        if (isApplied === null) {
          walk.seen.nulls += 1;
        }
      })
      .finally(() => {
        walk.isPending = false;
        over();
      });
  });
}
