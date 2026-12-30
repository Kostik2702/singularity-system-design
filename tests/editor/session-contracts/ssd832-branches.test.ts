// Two branches of the session contracts: a late result of a session that is gone is dropped, and the release is not
// made inside the notification of the store.
import { describe, expect, it, vi } from 'vitest';
import { createEditorStore } from '@/editor/core/store';
import { createProjectWriteQueue } from '@/features/editor/screen/project-write-queue';
import { createSessionContracts } from '@/features/editor/screen/session-contracts';
import { serializeContracts } from '@/storage/serialization';
import { nextTask } from '@/storage/testing/tasks';
import { docOf, createWorld } from './support';

/** The part built directly, on the real queue and store, with the session state in the hands of the test. */
async function createPart() {
  const world = await createWorld({ contracts: null, index: {} });
  const state = { current: true, settled: true };
  const onAside = vi.fn();
  const store = createEditorStore(world.open().store.getState().schema);
  const queue = createProjectWriteQueue({
    storage: world.storage,
    initial: world.project,
    onProject: () => {},
  });
  const made = createSessionContracts({
    storage: world.storage,
    queue,
    store,
    schemaId: world.alphaId,
    hasSettledContracts: () => state.settled,
    isCurrent: () => state.current,
    onAside,
  });

  await made.contracts.enter();

  return { world, state, onAside, store, ...made };
}

interface Arrival {
  isGone: boolean;
  isStampRefused: boolean;
}

describe('SSD-832: write - the copy of a file that appeared is told only to the living session (С-16)', () => {
  const run = async ({ isGone, isStampRefused }: Arrival) => {
    const part = await createPart();

    // A file appears after the read found none: the first write copies it aside
    await part.world.putOutside(serializeContracts(docOf(part.world.alphaId)));

    if (isStampRefused) {
      part.world.storage.failOn('writeText', { match: (path) => path.endsWith('project.json') });
    }

    const held = part.world.storage.hold('writeText', (path) => path === part.world.contractsPath);
    const writing = part.write(docOf(part.world.alphaId, {})).then(
      () => 'done',
      () => 'failed',
    );

    await held.reached;

    if (isGone) {
      part.state.current = false;
    }

    held.release();
    expect(await writing).toBe(isStampRefused ? 'failed' : 'done');
    // The copy is made in both cases
    expect((await part.world.names()).filter((name) => name.includes('.bak'))).toHaveLength(1);

    return part.onAside.mock.calls;
  };

  it.each([
    ['the write passed', false],
    ['only the stamp of project.json failed', true],
  ])('%s', async (_name, isStampRefused) => {
    expect(await run({ isGone: false, isStampRefused })).toEqual([
      [{ path: expect.any(String) }, 'appeared'],
    ]);
    expect(await run({ isGone: true, isStampRefused })).toEqual([]);
  });
});

describe('SSD-832: arm - the release is asked from a microtask, not inside the notification', () => {
  it('a listener subscribed after `leave` sees the release as one step, after the change that settled the part', async () => {
    const part = await createPart();

    expect(part.store.getState().contracts.kind).toBe('ready');
    part.state.settled = false;
    part.contracts.leave();
    expect(part.store.getState().contracts.kind).toBe('ready');
    const handed: string[] = [];

    part.store.subscribe((state, previous) =>
      handed.push(`${previous.contracts.kind}>${state.contracts.kind}`),
    );
    part.state.settled = true;
    // Any change of the store: in the app, the one the writer makes when it marks the part saved
    part.store.setState({ hasUnsavedContracts: false });
    await nextTask();
    // A release nested in the notification hands the later listener "ready>unloaded" twice
    expect(handed).toEqual(['ready>ready', 'ready>unloaded']);
  });
});
