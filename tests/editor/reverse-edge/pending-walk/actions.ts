// The actions a walk draws from: the person on the sheet, the disk, and the contracts view.
import { isContractsPath } from '@/storage/testing/paths';
import type { Walk } from './session';
import { enter, leave, remove, retry, reverse, startOver } from './view-actions';

function name(walk: Walk) {
  walk.names += 1;

  return walk.store
    .getState()
    .dispatch({ type: 'updateNode', id: 'a', patch: { name: `n${walk.names}` } });
}

function deleteEdge(walk: Walk) {
  if (!walk.isInView && walk.random() < 0.3) {
    walk.store.getState().dispatch({ type: 'removeEdges', ids: ['e1'] });
  }
}

function undo(walk: Walk) {
  if (!walk.isPending && walk.store.getState().canUndo) {
    walk.store.getState().undo();

    if (walk.store.getState().redoScope?.kind !== 'schema') {
      walk.seen.redoSteps += 1;
    }
  }
}

function redo(walk: Walk) {
  if (!walk.isPending && walk.store.getState().canRedo) {
    walk.store.getState().redo();
  }
}

function save(walk: Walk) {
  if (walk.store.getState().undoScope?.kind === 'contracts') {
    walk.seen.savedWithSteps += 1;
  }

  void walk.persistence.save();
}

function hold(walk: Walk) {
  walk.held ??= walk.storage.hold('readText', isContractsPath);
}

function free(walk: Walk) {
  if (walk.random() < 0.3) {
    walk.held?.fail();
  } else {
    walk.held?.release();
  }

  walk.held = null;
}

function failContractsWrite(walk: Walk) {
  walk.seen.writeFails += 1;
  walk.storage.failOn('writeText', { match: isContractsPath });
}

export const ACTIONS: [string, (walk: Walk) => unknown][] = [
  ['enter', enter],
  ['leave', leave],
  ['retry', retry],
  ['startOver', startOver],
  ['remove', remove],
  ['name', name],
  ['del', deleteEdge],
  ['undo', undo],
  ['redo', redo],
  ['save', save],
  ['hold', hold],
  ['free', free],
  ['failC', failContractsWrite],
  ['bad', (walk) => walk.storage.inner.writeText(walk.contractsPath, '{ bad')],
  ['good', (walk) => walk.storage.inner.writeText(walk.contractsPath, walk.good)],
  ['reverse', reverse],
];
