// Two writes of the contracts asked for in one tick: the second starts from what the first left.
import { describe, expect, it, vi } from 'vitest';
import { createEditorStore } from '@/editor/core/store';
import { createProjectWriteQueue } from '@/features/editor/screen/project-write-queue';
import { createSessionContracts } from '@/features/editor/screen/session-contracts';
import { serializeContracts } from '@/storage/serialization';
import { docOf, http, createWorld, type World, type WorldOptions } from './support';

const COPY = /\.contracts\.\d{8}T\d{6}Z(-\d+)?\.bak\.json$/;

/** The contracts part of Alpha over its own queue, with the view entered. */
async function enterPart(options: WorldOptions) {
  const alpha = await createWorld(options);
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
    hasSettledContracts: () => true,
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
  it('knows what the earlier one left: an untouched document makes no copy of the own file', async () => {
    const { alpha, part, onAside } = await enterPart({});
    const first = oneContract(alpha, 'first');
    const second = oneContract(alpha, 'second');
    const isUntouched = true;
    const from = alpha.storage.log.length;

    await Promise.all([part.write(first), part.write(second, isUntouched)]);

    const onContracts = alpha.storage.log
      .slice(from)
      .filter((call) => call.path === alpha.contractsPath)
      .map((call) => call.op);

    // With no edit of its own the second looks at the file whatever the mark says, and finds the text of the first
    expect(onContracts).toEqual([
      ...['fileMark', 'writeText', 'fileMark'],
      ...['fileMark', 'readBytes', 'fileMark', 'writeText', 'fileMark'],
    ]);
    expect(await copyPaths(alpha)).toEqual([]);
    expect(onAside).not.toHaveBeenCalled();
    expect(await alpha.onDisk()).toBe(serializeContracts(second));
  });

  it('copies what another program put between the two, though the earlier one has just written', async () => {
    const { alpha, part, onAside } = await enterPart({});
    const outside = serializeContracts(oneContract(alpha, 'outside'));
    const second = oneContract(alpha, 'second');

    const passed = part.write(oneContract(alpha, 'first')).then(() => alpha.putOutside(outside));
    const last = part.write(second);

    await passed;
    await last;

    const copies = await copyPaths(alpha);
    const texts = await Promise.all(copies.map((path) => alpha.onDisk(path)));

    expect(texts).toEqual([outside]);
    expect(onAside.mock.calls.map(([copy]) => copy)).toMatchObject([
      { path: copies[0], isChanged: true },
    ]);
    expect(await alpha.onDisk()).toBe(serializeContracts(second));
  });

  it('takes over the copy the earlier one made before it failed, and makes no second', async () => {
    const { alpha, part, onAside } = await enterPart({ index: {}, contracts: null });

    await alpha.putOutside(serializeContracts(oneContract(alpha, 'outside')));
    alpha.storage.failOn('writeText', { match: alpha.contractsPath });

    const failed = part.write(oneContract(alpha, 'first'));
    const passed = part.write(oneContract(alpha, 'second'));

    await expect(failed).rejects.toThrow();
    await passed;

    const copies = await copyPaths(alpha);

    expect(copies).toHaveLength(1);
    expect(onAside.mock.calls.map(([copy]) => copy.path)).toEqual(copies);
  });
});
