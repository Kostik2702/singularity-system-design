// @vitest-environment node
// "Start over" and the contracts file with a key written twice.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditorStore } from '@/editor/core/store';
import { createProjectWriteQueue } from '@/features/editor/screen/project-write-queue';
import { createSessionContracts } from '@/features/editor/screen/session-contracts';
import { serializeContracts } from '@/storage/serialization';
import { nextTask } from '@/storage/testing/tasks';
import { createWorld, docOf, http } from '@tests/editor/session-contracts/support';
import {
  addContract,
  cleanUp,
  enterRoom,
  latin,
  putTheirs,
  seenOf,
} from '@tests/editor/contracts-outside/support';
import { TWICE, entryTwice } from './files';

afterEach(cleanUp);

/** The part of the session alone: a whole session keeps unsaved contracts and does not read the file again. */
async function enteredPart() {
  const world = await createWorld({
    index: { e1: 1 },
    contracts: ({ alpha }) => entryTwice(serializeContracts(docOf(alpha, { e1: [http('c1')] }))),
  });
  const store = createEditorStore(world.open().store.getState().schema);
  const onAside = vi.fn();
  const queue = createProjectWriteQueue({
    storage: world.storage,
    initial: world.project,
    onProject: () => {},
  });
  const part = createSessionContracts({
    storage: world.storage,
    queue,
    store,
    schemaId: world.alphaId,
    hasSettledContracts: () => true,
    isCurrent: () => true,
    onAside,
  });

  await part.contracts.enter();

  return { world, store, onAside, part };
}

type Entered = Awaited<ReturnType<typeof enteredPart>>;

async function copyNamesOf({ world }: Entered): Promise<string[]> {
  return (await world.names()).filter((name) => name.endsWith('.bak.json'));
}

/** The view is left and entered again: the sheet promises a contract, and there is no file. */
async function enterWithNoFile({ world, store, part }: Entered): Promise<void> {
  await world.storage.inner.remove(world.contractsPath);
  part.contracts.leave();
  await nextTask();
  const { schema } = store.getState();

  store.setState({
    schema: { ...schema, edges: schema.edges.map((edge) => ({ ...edge, contractCount: 1 })) },
  });

  await part.contracts.enter();
  expect(store.getState().contracts).toMatchObject({ kind: 'blocked', block: { code: 'missing' } });
}

it('the copy was made, the write failed, the file is gone: the reason of the copy is told', async () => {
  const entered = await enteredPart();
  const { world, onAside, part } = entered;
  const lay = await world.onDisk();

  world.storage.failOn('writeText', { match: world.contractsPath });
  await expect(part.write(docOf(world.alphaId, { e1: [http('n1')] }))).rejects.toThrow();
  world.storage.clearFailures();
  const [name = 'no copy', ...more] = await copyNamesOf(entered);
  const path = world.contractsPath.replace(/[^/]+$/, name);

  expect({ more, told: onAside.mock.calls, kept: await world.onDisk(path) }).toEqual({
    more: [],
    told: [],
    kept: lay,
  });
  await enterWithNoFile(entered);
  await part.contracts.startOver();

  expect(onAside.mock.calls).toEqual([[{ path, hasRepeatedKey: true }, 'appeared']]);
  expect(await copyNamesOf(entered)).toEqual([name]);
  expect(JSON.parse(await world.onDisk())).toMatchObject({ edges: {} });
});

describe('the file comes while the panel of a damaged file stands', () => {
  it('"Start over" copies it, and the next time it is copied as one with a key twice', async () => {
    const room = await enterRoom();

    room.leave();
    await putTheirs(room, '{"formatVersion":1,');
    await room.enter();
    expect(room.phase()).toBe('blocked');
    await putTheirs(room, TWICE);
    await room.open().contracts.startOver();
    expect(await room.copies()).toEqual([latin(TWICE)]);
    expect(room.phase()).toBe('ready');

    await putTheirs(room, TWICE);
    addContract(room);
    await room.save();

    const { copies, bars } = await seenOf(room);

    expect(copies).toEqual([latin(TWICE), latin(TWICE)]);
    expect(bars.at(-1)).toBe('repeated key');
  });
});
