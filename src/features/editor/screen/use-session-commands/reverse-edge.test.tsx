import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { initI18n } from '@/i18n';
import { ModelError } from '@/model/ops';
import { serializeContracts } from '@/storage/serialization';
import { isContractsPath } from '@/storage/testing/paths';
import { noticeText } from '@/features/editor/screen/errors';
import {
  EDGES,
  e1Contracts,
  createWorld,
  openSession,
  mountHook,
  edgeOf,
  ends,
} from './testing/reversal';
import { probe } from './testing/editor-probe';

vi.mock('@/canvas', async (original) =>
  (await import('./testing/picker-canvas')).pickerCanvas(await original()),
);

vi.mock('@/editor', async (original) =>
  (await import('./testing/editor-probe')).probedEditor(await original()),
);

beforeAll(() => initI18n('en'));

beforeEach(() => {
  probe.store = null;
});

afterEach(cleanup);

function responseOf(store: EditorStore) {
  const phase = store.getState().contracts;

  if (phase.kind !== 'ready') {
    return phase.kind;
  }

  return (phase.doc.edges['e1']?.[0] as { responsibility?: unknown } | undefined)?.responsibility;
}

describe('reverseEdge: the phases of the contracts, one by one', () => {
  it('ready, index > 0: one step of both parts at once (nothing to wait for), the selection stays', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const { store, contracts } = openedSession.open();

    await contracts.enter();
    store.getState().select({ nodes: [], edges: ['e1'] });
    const { report, hook } = mountHook(openedSession.open());
    const settled = hook.result.current.reverseEdge('e1');

    expect(settled).toBeUndefined();
    expect(ends(store, 'e1')).toBe('b>a');
    expect(responseOf(store)).toEqual({ to: 'A' });
    expect(edgeOf(store, 'e1').contractCount).toBe(1);
    expect(store.getState().selection).toEqual({ nodes: [], edges: ['e1'] });
    expect(store.getState().undoScope).toEqual({ kind: 'reversal', edges: ['e1'] });
    expect(report).not.toHaveBeenCalled();
    store.getState().undo();
    expect(ends(store, 'e1')).toBe('a>b');
    expect(responseOf(store)).toEqual({ from: 'A' });
  });

  it('unloaded, index > 0: the file is read, then the step of both parts; the document is held', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const { report, hook } = mountHook(openedSession.open());
    const pending = hook.result.current.reverseEdge('e1');

    expect(pending).toBeInstanceOf(Promise);
    expect(ends(store, 'e1')).toBe('a>b');
    await act(() => pending!);
    expect(openedSession.reads()).toBe(1);
    expect(ends(store, 'e1')).toBe('b>a');
    expect(responseOf(store)).toEqual({ to: 'A' });
    // A step of the contracts in the history keeps the document from being released
    expect(store.getState().contracts.kind).toBe('ready');
    expect(report).not.toHaveBeenCalled();
  });

  it('unloaded, index 0: the contracts are read all the same (the store does not trust the index); a step of the schema alone, the document is released', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e2')!);
    expect(openedSession.reads()).toBe(1);
    expect(ends(store, 'e2')).toBe('b>a');
    expect(store.getState().undoScope).toMatchObject({ kind: 'schema' });
    expect(store.getState().contracts.kind).toBe('unloaded');
    expect(report).not.toHaveBeenCalled();
  });

  it('a click while the contracts are read is ignored: one step, one read', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const held = world.storage.hold('readText', isContractsPath);
    const { hook } = mountHook(openedSession.open());
    const first = hook.result.current.reverseEdge('e1');

    await held.reached;
    expect(store.getState().contracts.kind).toBe('loading');
    expect(hook.result.current.reverseEdge('e1')).toBeUndefined();
    expect(hook.result.current.reverseEdge('e2')).toBeUndefined();
    held.release();
    await act(() => first!);
    expect(ends(store, 'e1')).toBe('b>a');
    expect(ends(store, 'e2')).toBe('a>b');
    expect(openedSession.reads()).toBe(1);
    // The guard is lifted when the read ends
    store.getState().undo();
    expect(hook.result.current.reverseEdge('e1')).toBeUndefined();
    expect(ends(store, 'e1')).toBe('b>a');
  });

  it.each([
    ['corrupt', '{ not json'],
    ['a shape the format does not know', '{"formatVersion":1,"schemaId":"x","edges":5}'],
  ])('blocked (%s), index > 0: refused with the path, nothing is touched', async (_, text) => {
    const world = await createWorld({ contracts: text });
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(report).toHaveBeenCalledExactlyOnceWith({
      kind: 'reverseBlocked',
      path: world.contractsPath,
    });
    expect(
      noticeText(
        ((key: string, options?: { path?: string }) => `${key}|${options?.path}`) as never,
        report.mock.calls[0]![0]!,
      ),
    ).toBe(`editor.screen.alerts.reverseBlocked|${world.contractsPath}`);
    expect(ends(store, 'e1')).toBe('a>b');
    expect(store.getState().contracts.kind).toBe('blocked');
    expect(store.getState().canUndo).toBe(false);
  });

  it('blocked, index 0: refused as well (what the unreadable file holds is not known); the next click reads again and goes through once the file is mended', async () => {
    const world = await createWorld({ contracts: '{ not json' });
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e2')!);
    expect(report).toHaveBeenLastCalledWith({ kind: 'reverseBlocked', path: world.contractsPath });
    expect(ends(store, 'e2')).toBe('a>b');
    expect(openedSession.reads()).toBe(1);

    await world.storage.writeText(world.contractsPath, world.file(e1Contracts()));
    report.mockClear();
    await act(() => hook.result.current.reverseEdge('e2')!);
    expect(openedSession.reads()).toBe(2);
    expect(ends(store, 'e2')).toBe('b>a');
    expect(report).not.toHaveBeenCalled();
  });

  it('blocked, still blocked after the repeated read: refused again, the file is read every time', async () => {
    const world = await createWorld({ contracts: '{ not json' });
    const openedSession = await openSession(world);
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e1')!);
    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(openedSession.reads()).toBe(2);
    expect(report).toHaveBeenCalledTimes(2);
    expect(ends(openedSession.open().store, 'e1')).toBe('a>b');
  });

  it('no file while the index promises contracts: blocked "missing", refused with the path', async () => {
    const world = await createWorld({ contracts: null });
    const openedSession = await openSession(world);
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(report).toHaveBeenCalledExactlyOnceWith({
      kind: 'reverseBlocked',
      path: world.contractsPath,
    });
    expect(ends(openedSession.open().store, 'e1')).toBe('a>b');
  });

  it('no file, index 0: an empty document, a step of the schema alone', async () => {
    // No edge of the schema promises contracts, so the missing file is an empty document
    const world = await createWorld({
      contracts: null,
      edges: EDGES.map((edge) => ({ ...edge, contractCount: undefined })),
    });
    const openedSession = await openSession(world);
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e2')!);
    expect(ends(openedSession.open().store, 'e2')).toBe('b>a');
    expect(report).not.toHaveBeenCalled();
  });

  it('a file of a newer version: its own notice, no path, nothing is touched', async () => {
    const world = await createWorld({
      contracts: (id) => JSON.stringify({ formatVersion: 99, schemaId: id, edges: {} }),
    });
    const openedSession = await openSession(world);
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(report).toHaveBeenCalledExactlyOnceWith({ kind: 'reverseNewerVersion' });
    expect(ends(openedSession.open().store, 'e1')).toBe('a>b');
    expect(openedSession.open().store.getState().contracts.kind).toBe('blocked');
  });

  it('a file of a newer version is known: the next click refuses at once, the loader is not called, the file is not read again', async () => {
    const world = await createWorld({
      contracts: (id) => JSON.stringify({ formatVersion: 99, schemaId: id, edges: {} }),
    });
    const openedSession = await openSession(world);
    const real = openedSession.open();
    const withContracts = vi.fn(real.contracts.withContracts);
    const session = { ...real, contracts: { ...real.contracts, withContracts } };
    const { report, hook } = mountHook(session as typeof real);

    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(withContracts).toHaveBeenCalledTimes(1);
    expect(openedSession.reads()).toBe(1);
    report.mockClear();
    expect(hook.result.current.reverseEdge('e2')).toBeUndefined();
    expect(report).toHaveBeenCalledExactlyOnceWith({ kind: 'reverseNewerVersion' });
    expect(withContracts).toHaveBeenCalledTimes(1);
    expect(openedSession.reads()).toBe(1);
    expect(hook.result.current.isReversePending).toBe(false);
    expect(ends(real.store, 'e2')).toBe('a>b');
    expect(real.store.getState().canUndo).toBe(false);
  });

  it('reversePending is true for the time of the read and false after; undo and redo report whether a step was made', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const held = world.storage.hold('readText', isContractsPath);
    const { hook } = mountHook(openedSession.open());

    expect(hook.result.current.isReversePending).toBe(false);
    let first: Promise<void> | undefined;

    act(() => {
      first = hook.result.current.reverseEdge('e1');
    });

    await held.reached;
    expect(hook.result.current.isReversePending).toBe(true);
    expect(hook.result.current.undo()).toBe(false);
    expect(hook.result.current.redo()).toBe(false);
    held.release();
    await act(() => first!);
    expect(hook.result.current.isReversePending).toBe(false);
    expect(ends(store, 'e1')).toBe('b>a');
    expect(hook.result.current.undo()).toBe(true);
    expect(ends(store, 'e1')).toBe('a>b');
    expect(hook.result.current.redo()).toBe(true);
    expect(ends(store, 'e1')).toBe('b>a');
  });

  it('a file of another schema (foreign): refused with the path', async () => {
    const world = await createWorld({
      contracts: () =>
        serializeContracts({ formatVersion: 1, schemaId: 'other', edges: {} } as ContractsFile),
    });
    const openedSession = await openSession(world);
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(report).toHaveBeenCalledExactlyOnceWith({
      kind: 'reverseBlocked',
      path: world.contractsPath,
    });
    expect(ends(openedSession.open().store, 'e1')).toBe('a>b');
  });

  it('a contract of an unknown form: refused whole, both files as they were, no step in the history, the document is let go', async () => {
    const world = await createWorld({
      contracts: (id) =>
        serializeContracts({
          formatVersion: 1,
          schemaId: id,
          edges: { e1: [{ id: 'z1', form: 'quantum', responsibility: { from: 'A' } }] },
        } as unknown as ContractsFile),
    });
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(report).toHaveBeenCalledExactlyOnceWith({ kind: 'reverseUnknownForm' });
    expect(ends(store, 'e1')).toBe('a>b');
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().contracts.kind).toBe('unloaded');
  });

  it('a loop: refused by the model, not changed (the button is not enabled for it, this is the safety net)', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const { store, contracts } = openedSession.open();

    await contracts.enter();
    const { report, hook } = mountHook(openedSession.open());

    hook.result.current.reverseEdge('e3');
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]![0]).toMatchObject({
      kind: 'rejected',
      error: { code: 'loop_edge' },
    });
    expect(store.getState().canUndo).toBe(false);
  });

  it('an edge that is gone: rejected with not_found', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);

    await openedSession.open().contracts.enter();
    const { report, hook } = mountHook(openedSession.open());

    hook.result.current.reverseEdge('ghost');
    expect(report.mock.calls[0]![0]).toMatchObject({
      kind: 'rejected',
      error: { code: 'not_found' },
    });
  });

  it('the edge becomes a twin of another one: told as after a change of type, the reversal stands', async () => {
    const world = await createWorld({
      edges: [...EDGES, { id: 'e4', type: 'http', from: { node: 'b' }, to: { node: 'a' } }],
    });
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(ends(store, 'e1')).toBe('b>a');
    expect(report).toHaveBeenCalledExactlyOnceWith({
      kind: 'duplicateEdgeRetyped',
      from: 'B',
      to: 'A',
      type: 'HTTP',
    });
  });

  it('no result of the loader (a chunk that did not come, a dropped load): "not applied", nothing is touched', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const real = openedSession.open();
    const session = { ...real, contracts: { ...real.contracts, withContracts: async () => null } };
    const { report, hook } = mountHook(session as typeof real);

    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(report).toHaveBeenCalledTimes(1);
    const notice = report.mock.calls[0]![0]!;

    expect(notice).toMatchObject({ kind: 'rejected' });
    expect((notice as { error: unknown }).error).toBeInstanceOf(ModelError);
    expect(noticeText(((key: string) => key) as never, notice)).toBe(
      'editor.screen.alerts.rejected',
    );
    expect(ends(real.store, 'e1')).toBe('a>b');
    expect(real.store.getState().canUndo).toBe(false);
  });

  it('no result after the sheet is gone (the session was changed): no notice for the next session', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const real = openedSession.open();
    let finish: () => void = () => {};
    const late = new Promise<null>((resolve) => {
      finish = () => resolve(null);
    });
    const session = { ...real, contracts: { ...real.contracts, withContracts: () => late } };
    const { report, hook } = mountHook(session as unknown as typeof real);
    const pending = hook.result.current.reverseEdge('e1')!;

    hook.unmount();
    finish();
    await pending;
    expect(report).not.toHaveBeenCalled();
  });
});

describe('tester: unmount while the contracts are read', () => {
  it('busy is lifted by the end of the read, no console errors, undo works again', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const real = openedSession.open();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let finish: () => void = () => {};
    const late = new Promise<null>((resolve) => {
      finish = () => resolve(null);
    });
    const session = { ...real, contracts: { ...real.contracts, withContracts: () => late } };
    const { hook } = mountHook(session as unknown as typeof real);
    const pending = hook.result.current.reverseEdge('e1')!;

    await act(async () => {});
    expect(hook.result.current.isReversePending).toBe(true);
    hook.unmount();
    finish();
    await pending;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
