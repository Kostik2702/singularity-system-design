import { describe, expect, it } from 'vitest';
import type {
  ChangePatches,
  HistoryScope,
  MergePolicy,
  PartPatches,
} from '@/common/types/editor/history';
import type { HistoryPatch } from '@/common/types/editor/history-patches';
import { createHistory } from './history';

const WINDOW = 1000;
const SCHEMA: HistoryScope = { kind: 'schema' };

function edges(...ids: string[]): HistoryScope {
  return { kind: 'contracts', edges: ids };
}

function patch(value: number): HistoryPatch {
  return { op: 'replace', path: ['v'], value };
}

function change(value: number): ChangePatches {
  return { undo: [patch(-value)], redo: [patch(value)] };
}

function onlySchema(value: number): PartPatches {
  return { schema: change(value) };
}

function onlyContracts(value: number): PartPatches {
  return { contracts: change(value) };
}

function both(value: number): PartPatches {
  return { schema: change(value), contracts: change(value) };
}

function field(name: string): MergePolicy {
  return {
    key: JSON.stringify(['f', name]),
    isGesture: false,
  };
}

function setup(limit = 200) {
  return createHistory({ limit, mergeWindow: WINDOW });
}

describe('history by parts: stamps', () => {
  it('a step of one part makes only that part dirty, and the other one is not touched', () => {
    const history = setup();

    history.record({ patches: onlyContracts(1), merge: null, time: 0, scope: edges('e1') });
    expect([
      history.isDirtyPart('schema'),
      history.isDirtyPart('contracts'),
      history.isDirty,
    ]).toEqual([false, true, true]);
    history.markSaved('contracts');
    history.record({ patches: onlySchema(2), merge: null, time: 0, scope: SCHEMA });
    expect([history.isDirtyPart('schema'), history.isDirtyPart('contracts')]).toEqual([
      true,
      false,
    ]);
  });

  it('an undo to the saved state of the part makes it clean again, redo makes it dirty', () => {
    const history = setup();

    history.record({ patches: onlyContracts(1), merge: null, time: 0, scope: edges('e1') });
    history.markSaved('contracts');
    history.record({ patches: onlyContracts(2), merge: null, time: 0, scope: edges('e1') });
    expect(history.isDirtyPart('contracts')).toBe(true);
    history.undo();
    expect(history.isDirtyPart('contracts')).toBe(false);
    history.undo();
    expect(history.isDirtyPart('contracts')).toBe(true);
    history.redo();
    expect(history.isDirtyPart('contracts')).toBe(false);
  });

  it('a step of both parts moves both; the undo of a step of one part leaves the other as it is', () => {
    const history = setup();

    history.record({ patches: both(1), merge: null, time: 0, scope: edges('e1') });
    history.record({ patches: onlySchema(2), merge: null, time: 0, scope: SCHEMA });
    history.markSaved('schema');
    history.markSaved('contracts');
    history.undo();
    expect([history.isDirtyPart('schema'), history.isDirtyPart('contracts')]).toEqual([
      true,
      false,
    ]);
    history.undo();
    expect([history.isDirtyPart('schema'), history.isDirtyPart('contracts')]).toEqual([true, true]);
  });

  it('rev: a step takes a new stamp of the parts it changes, an undo returns the earlier one', () => {
    const history = setup();
    const [schemaRevisionBefore, contractsRevisionBefore] = [
      history.revision('schema'),
      history.revision('contracts'),
    ];

    history.record({ patches: onlyContracts(1), merge: null, time: 0, scope: edges('e1') });
    expect(history.revision('contracts')).not.toBe(contractsRevisionBefore);
    expect(history.revision('schema')).toBe(schemaRevisionBefore);
    const revisionOfContracts = history.revision('contracts');

    history.record({ patches: both(2), merge: null, time: 0, scope: edges('e1') });
    expect(history.revision('schema')).not.toBe(schemaRevisionBefore);
    expect(history.revision('contracts')).not.toBe(revisionOfContracts);
    history.undo();
    expect([history.revision('schema'), history.revision('contracts')]).toEqual([
      schemaRevisionBefore,
      revisionOfContracts,
    ]);
    history.redo();
    history.undo();
    history.undo();
    expect([history.revision('schema'), history.revision('contracts')]).toEqual([
      schemaRevisionBefore,
      contractsRevisionBefore,
    ]);
  });

  it('markSaved does not change rev: it is the stamp, not the saved flag', () => {
    const history = setup();

    history.record({ patches: onlyContracts(1), merge: null, time: 0, scope: edges('e1') });
    const revision = history.revision('contracts');

    history.markSaved('contracts');
    expect(history.revision('contracts')).toBe(revision);
  });

  it('reset: all entries gone, both parts clean, every stamp new', () => {
    const history = setup();

    history.record({ patches: both(1), merge: null, time: 0, scope: edges('e1') });
    const before = [history.revision('schema'), history.revision('contracts')];

    history.reset();
    expect([
      history.canUndo,
      history.canRedo,
      history.isDirty,
      history.steps('schema'),
      history.steps('contracts'),
    ]).toEqual([false, false, false, 0, 0]);
    expect(history.revision('schema')).not.toBe(before[0]);
    expect(history.revision('contracts')).not.toBe(before[1]);
  });

  it('a saved state cut off by a new change after an undo cannot come back: the part stays dirty', () => {
    const history = setup();

    history.record({ patches: onlyContracts(1), merge: null, time: 0, scope: edges('e1') });
    history.markSaved('contracts');
    history.undo();
    history.record({ patches: onlyContracts(2), merge: null, time: 0, scope: edges('e1') });
    history.undo();
    expect(history.isDirtyPart('contracts')).toBe(true);
  });
});

describe('history by parts: steps and the scope of the steps', () => {
  it('steps counts the entries that touch the part, undone ones too', () => {
    const history = setup();

    history.record({ patches: onlySchema(1), merge: null, time: 0, scope: SCHEMA });
    history.record({ patches: onlyContracts(2), merge: null, time: 0, scope: edges('e1') });
    history.record({ patches: both(3), merge: null, time: 0, scope: edges('e1') });
    expect([history.steps('schema'), history.steps('contracts')]).toEqual([2, 2]);
    history.undo();
    history.undo();
    expect([history.steps('schema'), history.steps('contracts')]).toEqual([2, 2]);
    history.undo();
    expect([history.steps('schema'), history.steps('contracts')]).toEqual([2, 2]);
    history.record({ patches: onlySchema(4), merge: null, time: 0, scope: SCHEMA });
    expect([history.steps('schema'), history.steps('contracts')]).toEqual([1, 0]);
  });

  it('an entry dropped by the limit no longer counts', () => {
    const history = setup(2);

    history.record({ patches: onlyContracts(1), merge: null, time: 0, scope: edges('e1') });
    history.record({ patches: onlySchema(2), merge: null, time: 0, scope: SCHEMA });
    expect(history.steps('contracts')).toBe(1);
    history.record({ patches: onlySchema(3), merge: null, time: 0, scope: SCHEMA });
    expect(history.steps('contracts')).toBe(0);
  });

  it('peekUndo and peekRedo give the scope of the entry that undo and redo would take', () => {
    const history = setup();

    expect([history.peekUndo(), history.peekRedo()]).toEqual([null, null]);
    history.record({ patches: onlySchema(1), merge: null, time: 0, scope: SCHEMA });
    history.record({ patches: onlyContracts(2), merge: null, time: 0, scope: edges('e1', 'e2') });
    expect(history.peekUndo()).toEqual(edges('e1', 'e2'));
    expect(history.peekRedo()).toBeNull();
    history.undo();
    expect(history.peekUndo()).toEqual(SCHEMA);
    expect(history.peekRedo()).toEqual(edges('e1', 'e2'));
    history.undo();
    expect(history.peekUndo()).toBeNull();
    history.redo();
    expect(history.peekUndo()).toEqual(SCHEMA);
  });

  it('undo and redo hand back the entry by parts', () => {
    const history = setup();

    history.record({ patches: both(1), merge: null, time: 0, scope: edges('e1') });
    const entry = history.undo();

    expect(entry?.schema?.undo).toEqual([patch(-1)]);
    expect(entry?.contracts?.undo).toEqual([patch(-1)]);
    const again = history.redo();

    expect(again?.schema?.redo).toEqual([patch(1)]);
    expect(again?.contracts?.redo).toEqual([patch(1)]);
    history.undo();
    history.record({ patches: onlySchema(2), merge: null, time: 0, scope: SCHEMA });
    expect(history.undo()?.contracts).toBeUndefined();
  });

  it('does not rewrite the object it was given when entries merge', () => {
    const history = setup();
    const first = onlyContracts(1);
    const firstContracts = first.contracts!;

    history.record({ patches: first, merge: field('a'), time: 0, scope: edges('e1') });
    history.record({ patches: onlyContracts(2), merge: field('a'), time: 1, scope: edges('e1') });
    expect(firstContracts).toEqual(change(1));
    expect(first).toEqual(onlyContracts(1));
  });
});

describe('history by parts: merging', () => {
  it('equal keys inside the window are one entry; the other key or the late edit is a new one', () => {
    const history = setup();

    history.record({ patches: onlyContracts(1), merge: field('a'), time: 0, scope: edges('e1') });
    history.record({
      patches: onlyContracts(2),
      merge: field('a'),
      time: WINDOW,
      scope: edges('e1'),
    });
    history.record({
      patches: onlyContracts(3),
      merge: field('b'),
      time: WINDOW + 1,
      scope: edges('e1'),
    });
    history.record({
      patches: onlyContracts(4),
      merge: field('b'),
      time: 2 * WINDOW + 2,
      scope: edges('e1'),
    });
    expect(history.steps('contracts')).toBe(3);
    expect(history.undo()?.contracts?.undo).toEqual([patch(-4)]);
    expect(history.undo()?.contracts?.undo).toEqual([patch(-3)]);
    expect(history.undo()?.contracts?.undo).toEqual([patch(-2), patch(-1)]);
  });

  it('the parts and the edges of the merged entries are joined', () => {
    const history = setup();

    history.record({ patches: onlyContracts(1), merge: field('a'), time: 0, scope: edges('e1') });
    history.record({ patches: both(2), merge: field('a'), time: 1, scope: edges('e2', 'e1') });
    expect(history.steps('schema')).toBe(1);
    expect(history.steps('contracts')).toBe(1);
    expect(history.peekUndo()).toEqual(edges('e1', 'e2'));
    const entry = history.undo()!;

    expect(entry.contracts?.undo).toEqual([patch(-2), patch(-1)]);
    expect(entry.schema?.undo).toEqual([patch(-2)]);
  });

  it('the part that the merge touches first is clean before it: its undo goes back to that state', () => {
    const history = setup();

    history.record({ patches: onlyContracts(1), merge: field('a'), time: 0, scope: edges('e1') });
    history.markSaved('schema');
    history.record({ patches: onlySchema(2), merge: field('a'), time: 1, scope: edges('e1') });
    expect(history.isDirtyPart('schema')).toBe(true);
    history.undo();
    expect([history.isDirtyPart('schema'), history.isDirtyPart('contracts')]).toEqual([
      false,
      false,
    ]);
  });

  it('markSaved of a part ends the merging only for an entry that touches the part', () => {
    const history = setup();

    history.record({ patches: onlySchema(1), merge: field('a'), time: 0, scope: SCHEMA });
    history.markSaved('contracts');
    history.record({ patches: onlySchema(2), merge: field('a'), time: 1, scope: SCHEMA });
    expect(history.steps('schema')).toBe(1);
    history.markSaved('schema');
    history.record({ patches: onlySchema(3), merge: field('a'), time: 2, scope: SCHEMA });
    expect(history.steps('schema')).toBe(2);
  });

  it('a drag gesture merges whatever the pause and survives markSaved of its part', () => {
    const history = setup();
    const drag: MergePolicy = { key: 'drag', isGesture: true };

    history.record({ patches: onlySchema(1), merge: drag, time: 0, scope: SCHEMA });
    history.markSaved('schema');
    history.record({ patches: onlySchema(2), merge: drag, time: 10 * WINDOW, scope: SCHEMA });
    expect(history.steps('schema')).toBe(1);
    expect(history.isDirtyPart('schema')).toBe(true);
  });
});
