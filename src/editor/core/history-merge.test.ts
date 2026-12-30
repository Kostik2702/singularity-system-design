import { describe, expect, it } from 'vitest';
import type {
  ChangePatches,
  HistoryChange,
  HistoryScope,
  PartPatches,
} from '@/common/types/editor/history';
import { createHistory } from './history';

const SCHEMA: HistoryScope = { kind: 'schema' };
const CONTRACTS: HistoryScope = { kind: 'contracts', edges: ['e1'] };

function patches(value: number): ChangePatches {
  return {
    undo: [{ op: 'replace', path: ['v'], value: -value }],
    redo: [{ op: 'replace', path: ['v'], value }],
  };
}

function merged(changed: PartPatches, scope: HistoryScope): HistoryChange {
  return { patches: changed, merge: { key: 'field', isGesture: false }, time: 0, scope };
}

describe('a step that merges changes of both parts', () => {
  it('does not rewrite the patches of a part first touched by the merge', () => {
    const history = createHistory({ limit: 10, mergeWindow: 1000 });
    const second = patches(2);

    history.record(merged({ schema: patches(1) }, SCHEMA));
    history.record(merged({ contracts: second }, CONTRACTS));

    history.record(merged({ contracts: patches(3) }, CONTRACTS));

    expect(second).toEqual(patches(2));
  });

  it.each([
    [
      'the sheet first',
      merged({ schema: patches(1) }, SCHEMA),
      merged({ contracts: patches(2) }, CONTRACTS),
    ],
    [
      'the contracts first',
      merged({ contracts: patches(1) }, CONTRACTS),
      merged({ schema: patches(2) }, SCHEMA),
    ],
  ])('stays a step of the sheet, %s', (_order, first, later) => {
    const history = createHistory({ limit: 10, mergeWindow: 1000 });

    history.record(first);

    history.record(later);

    expect(history.peekUndo()).toEqual(SCHEMA);
  });
});
