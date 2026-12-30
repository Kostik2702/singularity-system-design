// What holds between two actions of a walk.
import { expect } from 'vitest';
import type { Walk } from './session';

export function check(walk: Walk) {
  const state = walk.store.getState();
  const where = `seed ${walk.seed}: ${walk.trace.join(' ')}`;

  if (walk.isPending) {
    expect(state.contracts.kind, where).not.toBe('ready');
  }

  if (state.contracts.kind === 'ready') {
    walk.seen.ready += 1;
  } else {
    for (const scope of [state.undoScope, state.redoScope]) {
      if (scope !== null) {
        expect(scope.kind, where).toBe('schema');
      }
    }
  }
}

// Undo everything, redo everything: a step of the contracts under any other step throws without the document
export function drain(walk: Walk) {
  const stateOf = () => walk.store.getState();

  if (stateOf().contracts.kind === 'ready') {
    return;
  }

  walk.seen.drains += 1;
  let back = 0;

  while (stateOf().canRedo) {
    stateOf().redo();
  }

  while (stateOf().canUndo) {
    stateOf().undo();
    back += 1;
  }

  while (back-- > 0) {
    stateOf().redo();
  }
}
