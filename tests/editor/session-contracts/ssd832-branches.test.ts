// SSD-832: two branches of session-contracts.ts that no test held. Expectations come from the contract of the
// module: a late result of a session that is gone is dropped (С-16); the release is not made inside the
// notification of the store.
import { describe, expect, it, vi } from 'vitest';
import { createEditorStore } from '../../../src/editor/core/store';
import { createProjectWriteQueue } from '../../../src/features/editor/screen/project-write-queue';
import { createSessionContracts } from '../../../src/features/editor/screen/session-contracts';
import { serializeContracts } from '../../../src/storage/serialization';
import { docOf, settleAll, world } from './support';

/** The part built directly, on the real queue and store, with the session state in the hands of the test. */
async function part() {
  const w = await world({ c: null, index: {} });
  const state = { current: true, settled: true };
  const onAside = vi.fn();
  const store = createEditorStore(w.open().store.getState().schema);
  const queue = createProjectWriteQueue({
    storage: w.storage,
    initial: w.project,
    onProject: () => {},
  });
  const made = createSessionContracts({
    storage: w.storage,
    queue,
    store,
    schemaId: w.alphaId,
    contractsSettled: () => state.settled,
    isCurrent: () => state.current,
    onAside,
  });

  await made.contracts.enter();

  return { w, state, onAside, store, ...made };
}

describe('SSD-832: write - the copy of a file that appeared is told only to the living session (С-16)', () => {
  const run = async (gone: boolean, stampFails: boolean) => {
    const p = await part();

    // a file appears after the read found none: the first write copies it aside
    await p.w.putOutside(serializeContracts(docOf(p.w.alphaId)));

    if (stampFails) {
      p.w.storage.failOn('writeText', (path) => path.endsWith('project.json'));
    }

    const held = p.w.storage.hold('writeText', (path) => path === p.w.cPath);
    const writing = p.write(docOf(p.w.alphaId, {})).then(
      () => 'done',
      () => 'failed',
    );

    await held.reached;

    if (gone) {
      p.state.current = false;
    }

    held.release();
    expect(await writing).toBe(stampFails ? 'failed' : 'done');
    // the copy is made in both cases
    expect((await p.w.names()).filter((n) => n.includes('.bak'))).toHaveLength(1);

    return p.onAside.mock.calls;
  };

  it.each([
    ['the write passed', false],
    ['only the stamp of project.json failed', true],
  ])('%s', async (_name, stampFails) => {
    expect(await run(false, stampFails)).toEqual([[{ path: expect.any(String) }, 'appeared']]);
    expect(await run(true, stampFails)).toEqual([]);
  });
});

describe('SSD-832: arm - the release is asked from a microtask, not inside the notification', () => {
  it('a listener subscribed after `leave` sees the release as one step, after the change that settled the part', async () => {
    const p = await part();

    expect(p.store.getState().contracts.kind).toBe('ready');
    p.state.settled = false;
    p.contracts.leave();
    expect(p.store.getState().contracts.kind).toBe('ready');
    const handed: string[] = [];

    p.store.subscribe((s, prev) => handed.push(`${prev.contracts.kind}>${s.contracts.kind}`));
    p.state.settled = true;
    // any change of the store: in the app, the one the writer makes when it marks the part saved
    p.store.setState({ contractsDirty: false });
    await settleAll();
    // a release nested in the notification hands the later listener "ready>unloaded" twice
    expect(handed).toEqual(['ready>ready', 'ready>unloaded']);
  });
});
