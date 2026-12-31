// The contracts part of a session on its own: what it knows between the writes, and what it holds after the exit.
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { createEditorStore } from '@/editor/core/store';
import { createProjectWriteQueue } from '@/features/editor/screen/project-write-queue';
import { createSessionContracts } from '@/features/editor/screen/session-contracts';
import { serializeContracts } from '@/storage/serialization';
import { createWorld, docOf, http } from '@tests/editor/session-contracts/support';

/** The contracts part of a session over a queue of its own, with the view entered. */
async function enterPart() {
  const world = await createWorld({});
  const onAside = vi.fn();
  const store = createEditorStore(world.open().store.getState().schema);
  const part = createSessionContracts({
    storage: world.storage,
    queue: createProjectWriteQueue({
      storage: world.storage,
      initial: world.project,
      onProject: () => {},
    }),
    store,
    schemaId: world.alphaId,
    hasSettledContracts: () => true,
    isCurrent: () => true,
    onAside,
  });

  await part.contracts.enter();

  return { world, part, store, onAside };
}

it('the write asked for while another one waits does not copy what that one wrote', async () => {
  const { world, part, onAside } = await enterPart();
  const [first, second, third] = ['first', 'second', 'third'].map((id) =>
    docOf(world.alphaId, { e1: [http(id)] }),
  );

  if (first === undefined || second === undefined || third === undefined) {
    return expect.fail('three documents are made');
  }

  await Promise.all([part.write(first), part.write(second), part.write(third)]);

  const copies = (await world.names()).filter((name) => name.endsWith('.bak.json'));

  expect(copies).toEqual([]);
  expect(onAside).not.toHaveBeenCalled();
  expect(await world.onDisk()).toBe(serializeContracts(third));
});

/** Frees whatever nothing refers to; a reference made in this task is let go by the next one. */
async function collectGarbage(): Promise<void> {
  setFlagsFromString('--expose-gc');
  const collect = runInNewContext('gc') as () => void;

  for (let i = 0; i < 3; i += 1) {
    await new Promise((resolve) => setTimeout(resolve));
    collect();
  }
}

it('a document that was left is held by nothing', async () => {
  const { part, store } = await enterPart();
  const documentRef = () => {
    const { contracts } = store.getState();

    return new WeakRef(contracts.kind === 'ready' ? contracts.doc : {});
  };

  const doc = documentRef();

  await collectGarbage();
  expect(doc.deref(), 'it is held while the view is open').toBeDefined();
  part.contracts.leave();
  expect(store.getState().contracts.kind).toBe('unloaded');
  await collectGarbage();

  expect(doc.deref()).toBeUndefined();
});
