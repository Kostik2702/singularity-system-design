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
const edges = (...ids: string[]): HistoryScope => ({ kind: 'contracts', edges: ids });

const patch = (value: number): HistoryPatch => ({ op: 'replace', path: ['v'], value });
const change = (n: number): ChangePatches => ({ undo: [patch(-n)], redo: [patch(n)] });
const onlySchema = (n: number): PartPatches => ({ schema: change(n) });
const onlyContracts = (n: number): PartPatches => ({ contracts: change(n) });
const both = (n: number): PartPatches => ({ schema: change(n), contracts: change(n) });
const field = (name: string): MergePolicy => ({
  key: JSON.stringify(['f', name]),
  isGesture: false,
});

const setup = (limit = 200) => createHistory({ limit, mergeWindow: WINDOW });

describe('history by parts: stamps', () => {
  it('a step of one part makes only that part dirty, and the other one is not touched', () => {
    const h = setup();

    h.record({ patches: onlyContracts(1), merge: null, time: 0, scope: edges('e1') });
    expect([h.isDirtyPart('schema'), h.isDirtyPart('contracts'), h.isDirty]).toEqual([
      false,
      true,
      true,
    ]);
    h.markSaved('contracts');
    h.record({ patches: onlySchema(2), merge: null, time: 0, scope: SCHEMA });
    expect([h.isDirtyPart('schema'), h.isDirtyPart('contracts')]).toEqual([true, false]);
  });

  it('an undo to the saved state of the part makes it clean again, redo makes it dirty', () => {
    const h = setup();

    h.record({ patches: onlyContracts(1), merge: null, time: 0, scope: edges('e1') });
    h.markSaved('contracts');
    h.record({ patches: onlyContracts(2), merge: null, time: 0, scope: edges('e1') });
    expect(h.isDirtyPart('contracts')).toBe(true);
    h.undo();
    expect(h.isDirtyPart('contracts')).toBe(false);
    h.undo();
    expect(h.isDirtyPart('contracts')).toBe(true);
    h.redo();
    expect(h.isDirtyPart('contracts')).toBe(false);
  });

  it('a step of both parts moves both; the undo of a step of one part leaves the other as it is', () => {
    const h = setup();

    h.record({ patches: both(1), merge: null, time: 0, scope: edges('e1') });
    h.record({ patches: onlySchema(2), merge: null, time: 0, scope: SCHEMA });
    h.markSaved('schema');
    h.markSaved('contracts');
    h.undo();
    expect([h.isDirtyPart('schema'), h.isDirtyPart('contracts')]).toEqual([true, false]);
    h.undo();
    expect([h.isDirtyPart('schema'), h.isDirtyPart('contracts')]).toEqual([true, true]);
  });

  it('rev: a step takes a new stamp of the parts it changes, an undo returns the earlier one', () => {
    const h = setup();
    const [s0, c0] = [h.rev('schema'), h.rev('contracts')];

    h.record({ patches: onlyContracts(1), merge: null, time: 0, scope: edges('e1') });
    expect(h.rev('contracts')).not.toBe(c0);
    expect(h.rev('schema')).toBe(s0);
    const c1 = h.rev('contracts');

    h.record({ patches: both(2), merge: null, time: 0, scope: edges('e1') });
    expect(h.rev('schema')).not.toBe(s0);
    expect(h.rev('contracts')).not.toBe(c1);
    h.undo();
    expect([h.rev('schema'), h.rev('contracts')]).toEqual([s0, c1]);
    h.redo();
    h.undo();
    h.undo();
    expect([h.rev('schema'), h.rev('contracts')]).toEqual([s0, c0]);
  });

  it('markSaved does not change rev: it is the stamp, not the saved flag', () => {
    const h = setup();

    h.record({ patches: onlyContracts(1), merge: null, time: 0, scope: edges('e1') });
    const rev = h.rev('contracts');

    h.markSaved('contracts');
    expect(h.rev('contracts')).toBe(rev);
  });

  it('reset: all entries gone, both parts clean, every stamp new', () => {
    const h = setup();

    h.record({ patches: both(1), merge: null, time: 0, scope: edges('e1') });
    const before = [h.rev('schema'), h.rev('contracts')];

    h.reset();
    expect([h.canUndo, h.canRedo, h.isDirty, h.steps('schema'), h.steps('contracts')]).toEqual([
      false,
      false,
      false,
      0,
      0,
    ]);
    expect(h.rev('schema')).not.toBe(before[0]);
    expect(h.rev('contracts')).not.toBe(before[1]);
  });

  it('a saved state cut off by a new change after an undo cannot come back: the part stays dirty', () => {
    const h = setup();

    h.record({ patches: onlyContracts(1), merge: null, time: 0, scope: edges('e1') });
    h.markSaved('contracts');
    h.undo();
    h.record({ patches: onlyContracts(2), merge: null, time: 0, scope: edges('e1') });
    h.undo();
    expect(h.isDirtyPart('contracts')).toBe(true);
  });
});

describe('history by parts: steps and the scope of the steps', () => {
  it('steps counts the entries that touch the part, undone ones too', () => {
    const h = setup();

    h.record({ patches: onlySchema(1), merge: null, time: 0, scope: SCHEMA });
    h.record({ patches: onlyContracts(2), merge: null, time: 0, scope: edges('e1') });
    h.record({ patches: both(3), merge: null, time: 0, scope: edges('e1') });
    expect([h.steps('schema'), h.steps('contracts')]).toEqual([2, 2]);
    h.undo();
    h.undo();
    expect([h.steps('schema'), h.steps('contracts')]).toEqual([2, 2]);
    h.undo();
    expect([h.steps('schema'), h.steps('contracts')]).toEqual([2, 2]);
    h.record({ patches: onlySchema(4), merge: null, time: 0, scope: SCHEMA });
    expect([h.steps('schema'), h.steps('contracts')]).toEqual([1, 0]);
  });

  it('an entry dropped by the limit no longer counts', () => {
    const h = setup(2);

    h.record({ patches: onlyContracts(1), merge: null, time: 0, scope: edges('e1') });
    h.record({ patches: onlySchema(2), merge: null, time: 0, scope: SCHEMA });
    expect(h.steps('contracts')).toBe(1);
    h.record({ patches: onlySchema(3), merge: null, time: 0, scope: SCHEMA });
    expect(h.steps('contracts')).toBe(0);
  });

  it('peekUndo and peekRedo give the scope of the entry that undo and redo would take', () => {
    const h = setup();

    expect([h.peekUndo(), h.peekRedo()]).toEqual([null, null]);
    h.record({ patches: onlySchema(1), merge: null, time: 0, scope: SCHEMA });
    h.record({ patches: onlyContracts(2), merge: null, time: 0, scope: edges('e1', 'e2') });
    expect(h.peekUndo()).toEqual(edges('e1', 'e2'));
    expect(h.peekRedo()).toBeNull();
    h.undo();
    expect(h.peekUndo()).toEqual(SCHEMA);
    expect(h.peekRedo()).toEqual(edges('e1', 'e2'));
    h.undo();
    expect(h.peekUndo()).toBeNull();
    h.redo();
    expect(h.peekUndo()).toEqual(SCHEMA);
  });

  it('undo and redo hand back the entry by parts', () => {
    const h = setup();

    h.record({ patches: both(1), merge: null, time: 0, scope: edges('e1') });
    const entry = h.undo();

    expect(entry?.schema?.undo).toEqual([patch(-1)]);
    expect(entry?.contracts?.undo).toEqual([patch(-1)]);
    const again = h.redo();

    expect(again?.schema?.redo).toEqual([patch(1)]);
    expect(again?.contracts?.redo).toEqual([patch(1)]);
    h.undo();
    h.record({ patches: onlySchema(2), merge: null, time: 0, scope: SCHEMA });
    expect(h.undo()?.contracts).toBeUndefined();
  });

  it('does not rewrite the object it was given when entries merge', () => {
    const h = setup();
    const first = onlyContracts(1);
    const firstContracts = first.contracts!;

    h.record({ patches: first, merge: field('a'), time: 0, scope: edges('e1') });
    h.record({ patches: onlyContracts(2), merge: field('a'), time: 1, scope: edges('e1') });
    expect(firstContracts).toEqual(change(1));
    expect(first).toEqual(onlyContracts(1));
  });
});

describe('history by parts: merging', () => {
  it('equal keys inside the window are one entry; the other key or the late edit is a new one', () => {
    const h = setup();

    h.record({ patches: onlyContracts(1), merge: field('a'), time: 0, scope: edges('e1') });
    h.record({ patches: onlyContracts(2), merge: field('a'), time: WINDOW, scope: edges('e1') });
    h.record({
      patches: onlyContracts(3),
      merge: field('b'),
      time: WINDOW + 1,
      scope: edges('e1'),
    });
    h.record({
      patches: onlyContracts(4),
      merge: field('b'),
      time: 2 * WINDOW + 2,
      scope: edges('e1'),
    });
    expect(h.steps('contracts')).toBe(3);
    expect(h.undo()?.contracts?.undo).toEqual([patch(-4)]);
    expect(h.undo()?.contracts?.undo).toEqual([patch(-3)]);
    expect(h.undo()?.contracts?.undo).toEqual([patch(-2), patch(-1)]);
  });

  it('the parts and the edges of the merged entries are joined', () => {
    const h = setup();

    h.record({ patches: onlyContracts(1), merge: field('a'), time: 0, scope: edges('e1') });
    h.record({ patches: both(2), merge: field('a'), time: 1, scope: edges('e2', 'e1') });
    expect(h.steps('schema')).toBe(1);
    expect(h.steps('contracts')).toBe(1);
    expect(h.peekUndo()).toEqual(edges('e1', 'e2'));
    const entry = h.undo()!;

    expect(entry.contracts?.undo).toEqual([patch(-2), patch(-1)]);
    expect(entry.schema?.undo).toEqual([patch(-2)]);
  });

  it('the part that the merge touches first is clean before it: its undo goes back to that state', () => {
    const h = setup();

    h.record({ patches: onlyContracts(1), merge: field('a'), time: 0, scope: edges('e1') });
    h.markSaved('schema');
    h.record({ patches: onlySchema(2), merge: field('a'), time: 1, scope: edges('e1') });
    expect(h.isDirtyPart('schema')).toBe(true);
    h.undo();
    expect([h.isDirtyPart('schema'), h.isDirtyPart('contracts')]).toEqual([false, false]);
  });

  it('markSaved of a part ends the merging only for an entry that touches the part', () => {
    const h = setup();

    h.record({ patches: onlySchema(1), merge: field('a'), time: 0, scope: SCHEMA });
    h.markSaved('contracts');
    h.record({ patches: onlySchema(2), merge: field('a'), time: 1, scope: SCHEMA });
    expect(h.steps('schema')).toBe(1);
    h.markSaved('schema');
    h.record({ patches: onlySchema(3), merge: field('a'), time: 2, scope: SCHEMA });
    expect(h.steps('schema')).toBe(2);
  });

  it('a drag gesture merges whatever the pause and survives markSaved of its part', () => {
    const h = setup();
    const drag: MergePolicy = { key: 'drag', isGesture: true };

    h.record({ patches: onlySchema(1), merge: drag, time: 0, scope: SCHEMA });
    h.markSaved('schema');
    h.record({ patches: onlySchema(2), merge: drag, time: 10 * WINDOW, scope: SCHEMA });
    expect(h.steps('schema')).toBe(1);
    expect(h.isDirtyPart('schema')).toBe(true);
  });
});
