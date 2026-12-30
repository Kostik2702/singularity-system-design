import { afterEach, describe, expect, it, vi } from 'vitest';
import { serializeContracts } from '@/storage/serialization';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { docOf, createWorld } from '@/features/editor/screen/testing/contracts-world';

afterEach(() => vi.restoreAllMocks());

describe('startOver', () => {
  it('copy and an empty file through the queue; ready with an empty document, the index in 0, no step', async () => {
    const world = await createWorld({ contracts: 'not json' });
    const { contracts, store } = world.open();

    await contracts.enter();
    const stamped = world.session.getSnapshot().project.manifest.schemas[0]!.updatedAt;
    const started = await contracts.startOver();
    const state = store.getState();

    expect(state.contracts).toEqual({ kind: 'ready', doc: docOf(world.alphaId, {}) });
    expect(state.schema.edges.map((edge) => edge.contractCount ?? 0)).toEqual([0, 0, 0]);
    expect(state.canUndo).toBe(false);
    expect(state.isDirty).toBe(false);
    const names = await world.fileNames();
    const copy = names.filter((name) => name.endsWith('.bak.json'));

    expect(copy).toHaveLength(1);
    // The caller gets the path of the copy
    expect(started).toEqual({ copy: world.storage.join(world.project.dir, 'schemas', copy[0]!) });
    expect(
      await world.storage.readText(world.storage.join(world.project.dir, 'schemas', copy[0]!)),
    ).toBe('not json');
    expect(JSON.parse(await world.onDisk())).toMatchObject({ schemaId: world.alphaId, edges: {} });
    // Went through the queue of the project: its value is the one the screen shows
    expect(world.session.getSnapshot().project.manifest.schemas[0]!.updatedAt).not.toBe(stamped);
    // The dialog did not name the copy, so the frame tells the path that was written, once
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsStartedOver',
      path: started!.copy,
    });
  });

  it('a file of another schema: the same message with the path of the copy', async () => {
    const world = await createWorld({ hasSecond: true, contracts: ({ beta }) => docOf(beta) });
    const { contracts } = world.open();

    await contracts.enter();
    expect(world.phase()).toMatchObject({ kind: 'blocked', block: { code: 'foreign' } });
    const started = await contracts.startOver();

    expect(started!.copy).toMatch(/\.bak\.json$/);
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsStartedOver',
      path: started!.copy,
      other: { owner: 'Beta', file: 'beta.contracts.json' },
    });
  });

  it('after it the base is ours: the first edit makes no copy of the file just written', async () => {
    const world = await createWorld({ contracts: null });
    const { contracts, persistence, store } = world.open();

    await contracts.enter();
    expect(world.phase()).toMatchObject({ kind: 'blocked', block: { code: 'missing' } });
    // Nothing was on disk: no copy
    expect(await contracts.startOver()).toEqual({ copy: null });
    expect(world.session.getSnapshot().notice).toBeNull();
    store
      .getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry('n1') as never });
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect((await world.fileNames()).filter((name) => name.endsWith('.bak.json'))).toEqual([]);
    expect(JSON.parse(await world.onDisk()).edges).toHaveProperty('e1');
  });

  it('the file the block told about is another by now: refused, nothing written', async () => {
    const world = await createWorld({ hasSecond: true, contracts: 'not json' });
    const { contracts } = world.open();

    await contracts.enter();
    // Another window moved Alpha; a rename of Beta brings the new path into the copy of this one
    const manifest = world.storage.join(world.project.dir, 'project.json');
    const raw = JSON.parse(await world.storage.readText(manifest)) as {
      schemas: { id: string; file: string }[];
    };
    const entry = raw.schemas.find((schema) => schema.id === world.alphaId)!;

    await world.storage.writeText(
      world.storage.join(world.project.dir, 'schemas/moved.json'),
      await world.storage.readText(world.storage.join(world.project.dir, entry.file)),
    );
    entry.file = 'schemas/moved.json';
    await world.storage.writeText(manifest, JSON.stringify(raw));
    await world.session.rename(world.betaId, 'Gamma');
    const moved = world.session
      .getSnapshot()
      .project.manifest.schemas.find((listedEntry) => listedEntry.id === world.alphaId);

    expect(moved!.file).toBe('schemas/moved.json');
    const names = await world.fileNames();

    expect(await contracts.startOver()).toBeNull();
    expect(await world.fileNames()).toEqual(names);

    // Told again, about the file of now: it starts over
    await contracts.retry();
    expect(world.phase()).toMatchObject({ kind: 'blocked', block: { code: 'missing' } });
    expect(await contracts.startOver()).toEqual({ copy: null });
  });

  it('a failed copy: the phase and the file are as they were, null', async () => {
    const world = await createWorld({ contracts: 'not json' });
    const { contracts } = world.open();

    await contracts.enter();
    const before = world.phase();

    world.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    expect(await contracts.startOver()).toBeNull();
    expect(world.phase()).toBe(before);
    expect(await world.onDisk()).toBe('not json');
    expect(await world.fileNames()).not.toContainEqual(expect.stringMatching(/\.bak\.json$/));
  });

  it('refused outside a block, and for a path taken by a schema', async () => {
    const world = await createWorld();
    const { contracts } = world.open();

    expect(await contracts.startOver()).toBeNull();
    await contracts.enter();
    expect(await contracts.startOver()).toBeNull();
    const taken = await createWorld({ hasConflict: true, contracts: null });

    await taken.open().contracts.enter();
    expect(await taken.open().contracts.startOver()).toBeNull();
    expect(taken.phase().kind).toBe('blocked');
  });

  it('for "not found" with a file that appeared: the copy is made and the frame is told once', async () => {
    const world = await createWorld({ contracts: null });
    const { contracts } = world.open();

    await contracts.enter();
    expect(world.phase()).toMatchObject({ kind: 'blocked', block: { code: 'missing' } });
    await world.storage.writeText(world.contractsPath, serializeContracts(docOf(world.alphaId)));
    const started = await contracts.startOver();
    const notice = world.session.getSnapshot().notice;

    expect(notice).toMatchObject({ kind: 'contractsAside' });
    const copy = (await world.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copy).toHaveLength(1);
    expect(notice).toEqual({
      kind: 'contractsAside',
      path: world.storage.join(world.project.dir, 'schemas', copy[0]!),
    });
    expect(started).toEqual({ copy: world.storage.join(world.project.dir, 'schemas', copy[0]!) });
  });

  it('only the stamp failed: the disk changed, so done by disk: ready, empty, copy named, the next edit makes no copy', async () => {
    const world = await createWorld({ contracts: 'not json' });
    const { contracts, persistence, store } = world.open();

    await contracts.enter();
    world.storage.failOn('writeText', { match: (path) => path.endsWith('/project.json') });
    const started = await contracts.startOver();
    const copies = (await world.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    const copy = world.storage.join(world.project.dir, 'schemas', copies[0]!);

    expect(started).toEqual({ copy });
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsStartedOver',
      path: copy,
    });
    expect(await world.storage.readText(copy)).toBe('not json');
    expect(JSON.parse(await world.onDisk())).toMatchObject({ schemaId: world.alphaId, edges: {} });
    expect(store.getState().contracts).toEqual({ kind: 'ready', doc: docOf(world.alphaId, {}) });
    store
      .getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry('n1') as never });
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect((await world.fileNames()).filter((name) => name.endsWith('.bak.json'))).toEqual(copies);
  });

  it('only the stamp failed on "not found" with a file that appeared: the copy is named and the frame is told', async () => {
    const world = await createWorld({ contracts: null });
    const { contracts } = world.open();

    await contracts.enter();
    await world.storage.writeText(world.contractsPath, serializeContracts(docOf(world.alphaId)));
    world.storage.failOn('writeText', { match: (path) => path.endsWith('/project.json') });
    const started = await contracts.startOver();
    const copies = (await world.fileNames()).filter((name) => name.endsWith('.bak.json'));
    const copy = world.storage.join(world.project.dir, 'schemas', copies[0]!);

    expect(started).toEqual({ copy });
    expect(world.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: copy });
    expect(world.phase()).toEqual({ kind: 'ready', doc: docOf(world.alphaId, {}) });
  });

  it('the empty file failed after the copy: null and the phase stays blocked', async () => {
    const world = await createWorld({ contracts: 'not json' });
    const { contracts } = world.open();

    await contracts.enter();
    const before = world.phase();

    world.storage.failOn('writeText', { match: world.contractsPath });
    expect(await contracts.startOver()).toBeNull();
    expect(world.phase()).toBe(before);
    expect(await world.onDisk()).toBe('not json');
    // Nothing was written: no message
    expect(world.session.getSnapshot().notice).toBeNull();
  });

  it('the empty file failed after the copy twice, then passed: one copy, the one the caller gets', async () => {
    const world = await createWorld({ contracts: 'not json' });
    const { contracts } = world.open();

    await contracts.enter();
    world.storage.failOn('writeText', { match: world.contractsPath, times: 2 });
    expect(await contracts.startOver()).toBeNull();
    expect(await contracts.startOver()).toBeNull();
    expect(world.session.getSnapshot().notice).toBeNull();
    const copies = (await world.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    const copy = world.storage.join(world.project.dir, 'schemas', copies[0]!);

    expect(await contracts.startOver()).toEqual({ copy });
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsStartedOver',
      path: copy,
    });
    expect((await world.fileNames()).filter((name) => name.endsWith('.bak.json'))).toEqual(copies);
    expect(await world.storage.readText(copy)).toBe('not json');
    expect(world.phase()).toEqual({ kind: 'ready', doc: docOf(world.alphaId, {}) });
  });

  it('the file changed between the failed start and the repeat: a copy of the new bytes too', async () => {
    const world = await createWorld({ contracts: 'not json' });
    const { contracts } = world.open();

    await contracts.enter();
    world.storage.failOn('writeText', { match: world.contractsPath });
    expect(await contracts.startOver()).toBeNull();
    await world.storage.writeText(world.contractsPath, 'not json either');
    const started = await contracts.startOver();
    const copies = (await world.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(2);
    expect(await world.storage.readText(started!.copy!)).toBe('not json either');
  });

  it('the user went back meanwhile: the disk is written, the store is not changed, the next entry reads it', async () => {
    const world = await createWorld({ contracts: 'not json' });
    const { contracts } = world.open();

    await contracts.enter();
    const held = world.storage.hold('writeText', (path) => path.endsWith('.contracts.json'));
    const starting = contracts.startOver();

    await held.reached;
    contracts.leave();
    held.release();
    expect(await starting).toEqual({ copy: expect.stringMatching(/\.bak\.json$/) });
    expect(world.phase().kind).toBe('blocked');
    await contracts.enter();
    expect(world.phase()).toEqual({ kind: 'ready', doc: docOf(world.alphaId, {}) });
  });

  it('while it writes, enter and retry start no read', async () => {
    const world = await createWorld({ contracts: 'not json' });
    const { contracts } = world.open();

    await contracts.enter();
    const reads = world.calls('readText', '.contracts.json').length;
    const held = world.storage.hold('writeText', (path) => path.endsWith('.contracts.json'));
    const starting = contracts.startOver();

    await held.reached;
    await contracts.enter();
    await contracts.retry();
    expect(await contracts.startOver()).toBeNull();
    held.release();
    expect(await starting).toEqual({ copy: expect.stringMatching(/\.bak\.json$/) });
    // The one read of the copy step of `setAsideContracts` (bytes), none of a load (text)
    expect(world.calls('readBytes', '.contracts.json')).toHaveLength(1);
    expect(world.calls('readText', '.contracts.json')).toHaveLength(reads);
    expect(world.phase().kind).toBe('ready');
  });
});

describe('startOver: a refused read is told, a refused write is left to the panel', () => {
  it.each([
    [
      'the sheet file',
      (world: Awaited<ReturnType<typeof createWorld>>) =>
        world.contractsPath.replace('.contracts', ''),
    ],
    ['the contracts file', (world: Awaited<ReturnType<typeof createWorld>>) => world.contractsPath],
  ])('%s cannot be read: told with its path', async (_label, pathOf) => {
    const world = await createWorld({ contracts: 'not json' });
    const { contracts } = world.open();

    await contracts.enter();
    const path = pathOf(world);

    world.storage.failOn('readBytes', { match: path });
    const refused = vi.fn();

    expect(await contracts.startOver(refused)).toBeNull();
    expect(refused).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'io', isReading: true, path }),
    );
  });

  it('the copy cannot be written: nothing is told', async () => {
    const world = await createWorld({ contracts: 'not json' });
    const { contracts } = world.open();

    await contracts.enter();
    world.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    const refused = vi.fn();

    expect(await contracts.startOver(refused)).toBeNull();
    expect(refused).not.toHaveBeenCalled();
  });
});
