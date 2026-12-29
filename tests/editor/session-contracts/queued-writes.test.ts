// Two writes of the contracts asked for in one tick: what the second takes at the call, and what only in its turn.
import { describe, expect, it, vi } from 'vitest';
import { createEditorStore } from '../../../src/editor/core/store';
import { createProjectWriteQueue } from '../../../src/features/editor/screen/project-write-queue';
import { createSessionContracts } from '../../../src/features/editor/screen/session-contracts';
import { serializeContracts } from '../../../src/storage/serialization';
import { docOf, http, world, type World, type WorldOptions } from './support';

const COPY = /\.contracts\.\d{8}T\d{6}Z(-\d+)?\.bak\.json$/;

/** The contracts part of Alpha over its own queue, with the view entered. */
async function enterPart(options: WorldOptions) {
  const alpha = await world(options);
  const onAside = vi.fn();
  const part = createSessionContracts({
    storage: alpha.storage,
    queue: createProjectWriteQueue({
      storage: alpha.storage,
      initial: alpha.project,
      onProject: () => {},
    }),
    store: createEditorStore(alpha.open().store.getState().schema),
    schemaId: alpha.alphaId,
    contractsSettled: () => true,
    isCurrent: () => true,
    onAside,
  });

  await part.contracts.enter();

  return { alpha, part, onAside };
}

function oneContract(alpha: World, id: string) {
  return docOf(alpha.alphaId, { e1: [http(id)] });
}

async function copyPaths(alpha: World) {
  const names = (await alpha.names()).filter((name) => COPY.test(name));

  return names.map((name) => alpha.storage.join(alpha.project.dir, 'schemas', name));
}

describe('a write asked for before the previous one ended', () => {
  it('is based on what was known at its call: an untouched document keeps a copy of the earlier write', async () => {
    const { alpha, part } = await enterPart({});
    const first = oneContract(alpha, 'first');
    const second = oneContract(alpha, 'second');
    const isUntouched = true;

    await Promise.all([part.write(first), part.write(second, isUntouched)]);

    const copies = await copyPaths(alpha);
    const texts = await Promise.all(copies.map((path) => alpha.onDisk(path)));

    expect(texts).toEqual([serializeContracts(first)]);
    expect(await alpha.onDisk()).toBe(serializeContracts(second));
  });

  it('takes over the copy the earlier one made before it failed, and makes no second', async () => {
    const { alpha, part, onAside } = await enterPart({ index: {}, c: null });

    await alpha.putOutside(serializeContracts(oneContract(alpha, 'outside')));
    alpha.storage.failOn('writeText', alpha.cPath);

    const failed = part.write(oneContract(alpha, 'first'));
    const passed = part.write(oneContract(alpha, 'second'));

    await expect(failed).rejects.toThrow();
    await passed;

    const copies = await copyPaths(alpha);

    expect(copies).toHaveLength(1);
    expect(onAside.mock.calls.map(([copy]) => copy.path)).toEqual(copies);
  });
});
