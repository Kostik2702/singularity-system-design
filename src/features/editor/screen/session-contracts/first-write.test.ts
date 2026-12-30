import { afterEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from '@/storage/errors';
import { serializeContracts } from '@/storage/serialization';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { ProjectOpError } from '@/features/editor/screen/errors';
import {
  docOf,
  createWorld,
  type World,
  editTitle,
} from '@/features/editor/screen/testing/contracts-world';

afterEach(() => vi.restoreAllMocks());

describe('the first write of the contracts', () => {
  const noIndex = { e1: 0, e2: 0 };

  it('base absent, the file appeared: a copy next to it, the path once, then the base is ours', async () => {
    const world = await createWorld({ contracts: null, index: noIndex });
    const { contracts, persistence } = world.open();

    await contracts.enter();
    expect(world.phase().kind).toBe('ready');
    const planted = serializeContracts(docOf(world.alphaId, { e3: [createHttpEntry('z')] }));

    await world.storage.writeText(world.contractsPath, planted);
    world
      .open()
      .store.getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry('n1') as never });
    await persistence.save();
    const copies = (await world.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    expect(
      await world.storage.readText(world.storage.join(world.project.dir, 'schemas', copies[0]!)),
    ).toBe(planted);
    expect(JSON.parse(await world.onDisk()).edges).toHaveProperty('e1');
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: world.storage.join(world.project.dir, 'schemas', copies[0]!),
    });
    // After a good write the base is ours: another edit makes no copy and no message
    world.session.report(null);
    world
      .open()
      .store.getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry('n2') as never });
    await persistence.save();
    expect((await world.fileNames()).filter((name) => name.endsWith('.bak.json'))).toHaveLength(1);
    expect(world.session.getSnapshot().notice).toBeNull();
  });

  it('base leftover: the file of the other schema goes to a copy, the path is told', async () => {
    const other = docOf('sch_deleted', { e1: [createHttpEntry('old')] });
    const world = await createWorld({ index: noIndex, contracts: other });
    const { contracts, persistence } = world.open();

    await contracts.enter();
    expect(world.phase()).toEqual({ kind: 'ready', doc: docOf(world.alphaId, {}) });
    world
      .open()
      .store.getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry('n1') as never });
    await persistence.save();
    const copies = (await world.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    const copy = world.storage.join(world.project.dir, 'schemas', copies[0]!);

    expect(await world.storage.readText(copy)).toBe(serializeContracts(other));
    expect(JSON.parse(await world.onDisk()).schemaId).toBe(world.alphaId);
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: copy,
      other: 'unknown',
    });
  });

  it('the file was written and only project.json failed: the repeat makes no copy of our own file', async () => {
    const world = await createWorld({ contracts: null, index: noIndex });
    const { contracts, persistence } = world.open();

    await contracts.enter();
    world
      .open()
      .store.getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry('n1') as never });
    // The manifest is written first by the schema part (index changed), then by the contracts stamp: fail the second
    let manifestWrites = 0;
    const original = world.storage.writeText.bind(world.storage);

    vi.spyOn(world.storage, 'writeText').mockImplementation(async (path, text) => {
      if (path.endsWith('/project.json')) {
        manifestWrites += 1;

        if (manifestWrites === 2) {
          throw new Error('boom');
        }
      }

      return original(path, text);
    });

    await persistence.save();
    expect(persistence.lastError).toBeInstanceOf(ProjectOpError);
    // The writer reads this mark: the contracts file of a linked step is already on disk
    expect(persistence.lastError).toMatchObject({ hasWrittenContracts: true });
    expect(JSON.parse(await world.onDisk()).edges).toHaveProperty('e1');
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect((await world.fileNames()).filter((name) => name.endsWith('.bak.json'))).toEqual([]);
  });

  /** Fails the contracts stamp (the second write of `project.json`: the first is the index of the schema part). */
  const failStamp = (world: World, error?: Error) => {
    let manifestWrites = 0;
    const original = world.storage.writeText.bind(world.storage);

    vi.spyOn(world.storage, 'writeText').mockImplementation(async (path, text) => {
      if (path.endsWith('/project.json')) {
        manifestWrites += 1;

        if (manifestWrites === 2) {
          throw error ?? new Error('boom');
        }
      }

      return original(path, text);
    });
  };

  it('a file appeared and only the stamp failed: the copy is told at once, the repeat keeps it, no second copy', async () => {
    const world = await createWorld({ contracts: null, index: noIndex });
    const { contracts, persistence, store } = world.open();

    await contracts.enter();
    const planted = serializeContracts(docOf(world.alphaId, { e3: [createHttpEntry('z')] }));

    await world.storage.writeText(world.contractsPath, planted);
    store
      .getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry('n1') as never });
    failStamp(world);
    await persistence.save();
    expect(persistence.lastError).toBeInstanceOf(ProjectOpError);
    const copies = (await world.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    const copy = world.storage.join(world.project.dir, 'schemas', copies[0]!);

    expect(await world.storage.readText(copy)).toBe(planted);
    expect(world.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: copy });
    expect(JSON.parse(await world.onDisk()).edges).toHaveProperty('e1');
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect((await world.fileNames()).filter((name) => name.endsWith('.bak.json'))).toEqual(copies);
    expect(world.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: copy });
  });

  it('the stamp error names the folder, not project.json: the contracts still count as written, the repeat makes no copy', async () => {
    const world = await createWorld({ contracts: null, index: noIndex });
    const { contracts, persistence, store } = world.open();

    await contracts.enter();
    store
      .getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry('n1') as never });
    failStamp(world, new StorageError('io', 'boom', { path: world.project.dir }));
    await persistence.save();
    expect(persistence.lastError).toBeInstanceOf(ProjectOpError);
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect((await world.fileNames()).filter((name) => name.endsWith('.bak.json'))).toEqual([]);
    expect(world.session.getSnapshot().notice).toBeNull();
  });

  it('the file failed after the copy: the base stays, the repeat keeps that copy and tells its path (the message is not lost)', async () => {
    const world = await createWorld({ contracts: null, index: noIndex });
    const { contracts, persistence, store } = world.open();

    await contracts.enter();
    const planted = serializeContracts(docOf(world.alphaId, { e3: [createHttpEntry('z')] }));

    await world.storage.writeText(world.contractsPath, planted);
    store
      .getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry('n1') as never });
    world.storage.failOn('writeText', { match: world.contractsPath });
    await persistence.save();
    expect(persistence.lastError).toBeInstanceOf(ProjectOpError);
    expect(persistence.lastError).toMatchObject({ hasWrittenContracts: false });
    expect(world.session.getSnapshot().notice).toBeNull();
    const copies = (await world.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect((await world.fileNames()).filter((name) => name.endsWith('.bak.json'))).toEqual(copies);
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: world.storage.join(world.project.dir, 'schemas', copies[0]!),
    });
  });

  it('the file failed after the copy twice, then passed: one copy, named once the write passes', async () => {
    const world = await createWorld({ contracts: null, index: noIndex });
    const { contracts, persistence, store } = world.open();

    await contracts.enter();
    const planted = serializeContracts(docOf(world.alphaId, { e3: [createHttpEntry('z')] }));

    await world.storage.writeText(world.contractsPath, planted);
    store
      .getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry('n1') as never });
    world.storage.failOn('writeText', { match: world.contractsPath, times: 2 });
    await persistence.save();
    await persistence.save();
    expect(persistence.lastError).toBeInstanceOf(ProjectOpError);
    expect(world.session.getSnapshot().notice).toBeNull();
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    const copies = (await world.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    const copy = world.storage.join(world.project.dir, 'schemas', copies[0]!);

    expect(await world.storage.readText(copy)).toBe(planted);
    expect(world.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: copy });
    // After the good write the base is ours and nothing is remembered: no more copies
    store
      .getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry('n2') as never });
    await persistence.save();
    expect((await world.fileNames()).filter((name) => name.endsWith('.bak.json'))).toEqual(copies);
  });

  it('the file changed between the failed write and the repeat: a copy of the new bytes too, the notice names the last', async () => {
    const world = await createWorld({ contracts: null, index: noIndex });
    const { contracts, persistence, store } = world.open();

    await contracts.enter();
    await world.storage.writeText(
      world.contractsPath,
      serializeContracts(docOf(world.alphaId, { e3: [createHttpEntry('z')] })),
    );
    store
      .getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry('n1') as never });
    world.storage.failOn('writeText', { match: world.contractsPath });
    await persistence.save();
    const changed = serializeContracts(docOf(world.alphaId, { e3: [createHttpEntry('y')] }));

    await world.storage.writeText(world.contractsPath, changed);
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    const copies = (await world.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(2);
    const texts = await Promise.all(
      copies.map((name) =>
        world.storage.readText(world.storage.join(world.project.dir, 'schemas', name)),
      ),
    );

    expect(texts).toContain(changed);
    const notice = world.session.getSnapshot().notice;

    expect(notice).toMatchObject({ kind: 'contractsAside' });
    const named = (notice as { path: string }).path;

    expect(await world.storage.readText(named)).toBe(changed);
  });

  it('a failed copy: the contracts file is not written, the error is the error of the write, the edit stays in memory', async () => {
    const world = await createWorld({ contracts: null, index: noIndex });
    const { contracts, persistence, store } = world.open();

    await contracts.enter();
    const planted = serializeContracts(docOf(world.alphaId, { e3: [createHttpEntry('z')] }));

    await world.storage.writeText(world.contractsPath, planted);
    store
      .getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry('n1') as never });
    world.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    await persistence.save();
    expect(persistence.lastError).toBeInstanceOf(ProjectOpError);
    expect(await world.onDisk()).toBe(planted);
    expect(store.getState().hasUnsavedContracts).toBe(true);
  });
});

describe('the base `ours` remembers its file', () => {
  it('the path of the schema was corrected onto the contracts of another schema: the write is refused', async () => {
    const world = await createWorld({ hasSecond: true });
    const { contracts, persistence } = world.open();

    await contracts.enter();
    const schemas = (name: string) => world.storage.join(world.project.dir, 'schemas', name);
    const manifest = world.storage.join(world.project.dir, 'project.json');
    const theirs = serializeContracts(docOf(world.betaId));
    // Elsewhere: the schema files were swapped and project.json corrected, the contracts files stayed
    const raw = JSON.parse(await world.storage.readText(manifest)) as {
      schemas: { file: string }[];
    };
    const [alpha, beta] = raw.schemas;

    [alpha!.file, beta!.file] = [beta!.file, alpha!.file];
    await world.storage.writeText(manifest, JSON.stringify(raw));
    await world.storage.writeText(schemas('beta.contracts.json'), theirs);
    const ours = await world.onDisk();

    editTitle(world, 'New');
    await persistence.save();

    expect(await world.storage.readText(schemas('beta.contracts.json'))).toBe(theirs);
    expect(await world.onDisk()).toBe(ours);
    expect(persistence.hasSettledContracts()).toBe(false);
  });
});

describe('whose the copied file was', () => {
  const beta = { owner: 'Beta', file: 'beta.contracts.json' };
  const noIndex = { e1: 0, e2: 0 };

  type World = Awaited<ReturnType<typeof createWorld>>;
  const copiesOf = async (world: World) =>
    (await world.fileNames())
      .filter((name) => name.endsWith('.bak.json'))
      .map((name) => world.storage.join(world.project.dir, 'schemas', name));
  const addContract = (world: World, id: string) =>
    world
      .open()
      .store.getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry(id) as never });
  const own = (world: Awaited<ReturnType<typeof createWorld>>) =>
    docOf(world.alphaId, { e1: [createHttpEntry('theirs')] });

  it.each([
    ['of a schema of the project', (world) => serializeContracts(docOf(world.betaId)), beta],
    [
      'of a schema of the project, broken',
      (world) => JSON.stringify({ schemaId: world.betaId, edges: 5 }),
      beta,
    ],
    ['of a schema that is not there', () => serializeContracts(docOf('sch_gone')), 'unknown'],
    ['not JSON', () => 'not json', 'unknown'],
    ['a schema file', (world) => JSON.stringify({ id: world.betaId, nodes: [] }), 'unknown'],
    ['an id that did not decode', (world) => `{"schemaId":"${world.betaId}\uFFFD"}`, 'unknown'],
    ['its own', (world) => serializeContracts(own(world)), undefined],
    [
      'its own, broken',
      (world) => JSON.stringify({ schemaId: world.alphaId, edges: 5 }),
      undefined,
    ],
  ] as [string, (world: Awaited<ReturnType<typeof createWorld>>) => string, unknown][])(
    'a write over a file %s',
    async (_, there, other) => {
      const world = await createWorld({ hasSecond: true, contracts: null, index: noIndex });
      const { contracts, persistence } = world.open();

      await contracts.enter();
      const text = there(world);

      await world.storage.writeText(world.contractsPath, text);
      addContract(world, 'n1');
      await persistence.save();
      const [copy] = await copiesOf(world);

      expect(await world.storage.readText(copy!)).toBe(text);
      expect(world.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: copy,
        other,
      });
    },
  );

  it('the write failed after the copy: the owner waits with the path, the file gone by then', async () => {
    const world = await createWorld({ hasSecond: true, contracts: null, index: noIndex });
    const { contracts, persistence } = world.open();

    await contracts.enter();
    await world.storage.writeText(world.contractsPath, serializeContracts(docOf(world.betaId)));
    addContract(world, 'n1');
    world.storage.failOn('writeText', { match: world.contractsPath });
    await persistence.save();
    expect(world.session.getSnapshot().notice).toBeNull();
    world.storage.clearFailures();
    await world.storage.remove(world.contractsPath);
    await persistence.save();
    const copies = await copiesOf(world);

    expect(copies).toHaveLength(1);
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: copies[0],
      other: beta,
    });
  });

  it.each([
    [
      'not found, a file of another schema appeared',
      { contractsFile: null, appears: 'beta', kind: 'contractsStartedOver' },
    ],
    [
      'not found, a file of nobody appeared',
      { contractsFile: null, appears: 'gone', kind: 'contractsAside' },
    ],
    [
      'corrupt, a file of nobody',
      { contractsFile: 'not json', appears: null, kind: 'contractsStartedOver' },
    ],
  ] as const)('"Start over" on %s', async (_, { contractsFile, appears, kind }) => {
    const world = await createWorld({ hasSecond: true, contracts: contractsFile });
    const { contracts } = world.open();

    await contracts.enter();

    if (appears !== null) {
      await world.storage.writeText(
        world.contractsPath,
        serializeContracts(docOf(appears === 'beta' ? world.betaId : 'sch_gone')),
      );
    }

    const started = await contracts.startOver();

    expect(world.session.getSnapshot().notice).toEqual({
      kind,
      path: started!.copy,
      other: appears === 'beta' ? beta : undefined,
    });
  });

  it('"Start over" on its own file with an edge the schema does not have: the plain message', async () => {
    const world = await createWorld({ contracts: 'not json' });
    const { contracts } = world.open();

    await contracts.enter();
    await world.storage.writeText(
      world.contractsPath,
      serializeContracts(docOf(world.alphaId, { gone: [createHttpEntry('x')] })),
    );
    const started = await contracts.startOver();

    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsStartedOver',
      path: started!.copy,
    });
  });
});
