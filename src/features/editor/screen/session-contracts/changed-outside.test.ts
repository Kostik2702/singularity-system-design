import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TFunction } from 'i18next';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { serializeContracts } from '@/storage/serialization';
import { noticeText } from '@/features/editor/screen/errors';
import { docOf, createWorld, editTitle } from '@/features/editor/screen/testing/contracts-world';

afterEach(() => vi.restoreAllMocks());

/** The view of the contracts of Alpha is entered; `change` is what another program writes then. */
async function entered() {
  const world = await createWorld({
    index: { e1: 1, e2: 0 },
    contracts: ({ alpha }) => docOf(alpha, { e1: [createHttpEntry('c1')] }),
  });

  await world.open().contracts.enter();

  const change = async () => {
    const theirs = serializeContracts(docOf(world.alphaId, { e1: [createHttpEntry('theirs')] }));

    await world.storage.inner.writeText(world.contractsPath, theirs);
  };

  const copies = async () => (await world.fileNames()).filter((name) => name.endsWith('.bak.json'));
  const save = async (title: string) => {
    editTitle(world, title);
    await world.open().persistence.save();
  };

  const reads = () => world.calls('readBytes', '.contracts.json').length;

  return { world, change, copies, save, reads };
}

describe('a write of the session after another program changed the contracts file', () => {
  it('two writes in a row without a change: no read, no copy', async () => {
    const { world, copies, reads } = await entered();

    editTitle(world, 'one');
    const first = world.open().persistence.save();

    editTitle(world, 'two');
    await Promise.all([first, world.open().persistence.save()]);

    expect({ reads: reads(), copies: await copies() }).toEqual({ reads: 0, copies: [] });
  });

  it('a released document and a second entry: the file read then is the known one', async () => {
    const { world, change, copies, save } = await entered();

    world.open().contracts.leave();
    await change();
    await world.open().contracts.enter();
    await save('one');

    expect(await copies()).toEqual([]);
  });

  it('a read for the export does not make the changed file known', async () => {
    const { world, change, copies, save } = await entered();

    await change();
    await world.open().contracts.readForExport();
    await save('one');

    expect(await copies()).toHaveLength(1);
  });

  it('a second change is copied again, one copy each', async () => {
    const { change, copies, save } = await entered();

    await change();
    await save('one');
    await save('two');
    await change();
    await save('three');

    expect(await copies()).toHaveLength(2);
  });
});

describe('a file the session has read and does not know, under the mark it remembers', () => {
  /** Every content of the file has one mark; it is unknown once, so the next write reads the file. */
  async function raced(theirsOf: (schemaId: string) => string) {
    const made = await entered();
    const { storage, contractsPath, alphaId } = made.world;
    const theirs = theirsOf(alphaId);

    storage.setFileMark(contractsPath, 'same');
    await made.save('one');
    await storage.inner.writeText(contractsPath, theirs);
    storage.failOn('fileMark');

    function onDisk() {
      return storage.inner.readText(contractsPath);
    }

    return { ...made, theirs, onDisk };
  }

  it('a newer version that was refused is not written over by the next save', async () => {
    const { theirs, save, onDisk } = await raced(
      (id) => `{"formatVersion":99,"schemaId":"${id}","edges":{}}`,
    );

    await save('two');
    await save('three');

    expect(await onDisk()).toBe(theirs);
  });

  it('a file whose copy failed is copied by the next save', async () => {
    const { world, theirs, save, copies } = await raced((id) =>
      serializeContracts(docOf(id, { e1: [createHttpEntry('theirs')] })),
    );

    world.storage.failOn('writeBytes');
    await save('two');
    await save('three');

    const names = await copies();
    const kept = await Promise.all(
      names.map((name) =>
        world.storage.inner.readText(world.contractsPath.replace(/[^/]+$/, name)),
      ),
    );

    expect(kept).toEqual([theirs]);
  });
});

describe('the words of a copy', () => {
  const t = ((key: string) => key) as unknown as TFunction;

  it.each([
    ['a changed file', { isChanged: true as const }, 'contractsAsideChanged'],
    [
      'a changed file with other edges',
      { isChanged: true, hasDropped: true } as const,
      'contractsAsideDropped',
    ],
    ['a file that appeared', {}, 'contractsAside'],
  ])('names the reason of %s', (_, marks, key) => {
    const text = noticeText(t, { kind: 'contractsAside', path: '/a.bak.json', ...marks });

    expect(text).toBe(`editor.screen.alerts.${key}`);
  });
});
