// Outcomes of the session with contracts, one row each; the expected values are typed by hand.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serializeContracts } from '@/storage/serialization';
import { nextTask } from '@/storage/testing/tasks';
import { addContract, docOf, editTitle, http, moveNode, parse, createWorld } from './support';

afterEach(() => vi.restoreAllMocks());

const CORRUPT = '{ not json';
const noIndex = { e1: 0, e2: 0 };

function backup(names: string[]) {
  return names.filter((name) => name.endsWith('.bak.json'));
}

describe('session contracts: the states of the contracts file', () => {
  it('the schema newer than the contracts (crash between the writes): contracts of their last write, index reconciled on entry', async () => {
    // The schema promises e1 = 1, e2 = 2; the contracts file holds only e1 (written before the last schema write)
    const world = await createWorld({
      contracts: ({ alpha }) => docOf(alpha, { e1: [http('c1')] }),
    });

    expect(world.indexSum()).toBe(3);
    await world.open().contracts.enter();
    const phase = world.phase();

    expect(phase.kind).toBe('ready');
    expect(phase.kind === 'ready' && Object.keys(phase.doc.edges)).toEqual(['e1']);
    expect(world.indexSum()).toBe(1);
    // The next write of the schema carries the reconciled index
    moveNode(world);
    await world.open().persistence.save();
    const edges = parse(await world.onDisk(world.schemaPath))['edges'] as {
      id: string;
      contractCount?: number;
    }[];

    expect(edges.map((edge) => [edge.id, edge.contractCount ?? 0])).toEqual([
      ['e1', 1],
      ['e2', 0],
      ['e3', 0],
    ]);
  });

  it('no contracts file, empty index: ready empty, nothing written; the first edit creates the file', async () => {
    const world = await createWorld({ index: noIndex, contracts: null });

    await world.open().contracts.enter();
    const phase = world.phase();

    expect(phase.kind === 'ready' && phase.doc.edges).toEqual({});
    expect(world.calls('writeText')).toEqual([]);
    expect(await world.names()).not.toContain(world.contractsRelativePath.split('/')[1]);
    addContract(world, 'e1', http('n1'));
    await world.open().persistence.save();
    const onDisk = parse(await world.onDisk());

    expect(Object.keys(onDisk['edges'] as object)).toEqual(['e1']);
    expect(world.open().persistence.status).toBe('saved');
  });

  it('no contracts file, index promises 3: blocked missing with path, nothing written, schema works; retry reads again', async () => {
    const world = await createWorld({ contracts: null });

    await world.open().contracts.enter();
    expect(world.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'missing', path: world.contractsPath, expected: 3 },
    });
    moveNode(world);
    await world.open().persistence.save();
    expect(world.schemaWriteCalls()).toHaveLength(1);
    expect(world.contractsWriteCalls()).toEqual([]);
    // The file came back (sync, git): retry reads it
    await world.putOutside(serializeContracts(docOf(world.alphaId)));
    await world.open().contracts.retry();
    expect(world.phase().kind).toBe('ready');
    expect(world.contractsWriteCalls()).toEqual([]);
  });

  it('start over writes an empty contracts file without a copy and the index becomes 0', async () => {
    const world = await createWorld({ contracts: null });

    await world.open().contracts.enter();
    const result = await world.open().contracts.startOver();

    expect(result).toEqual({ copy: null });
    const phase = world.phase();

    expect(phase.kind === 'ready' && phase.doc.edges).toEqual({});
    expect(parse(await world.onDisk())['edges']).toEqual({});
    expect(backup(await world.names())).toEqual([]);
    expect(world.indexSum()).toBe(0);
  });

  it.each([
    ['not JSON', CORRUPT],
    [
      '__proto__ key',
      (ids: { alpha: string }) =>
        `{"formatVersion":1,"schemaId":"${ids.alpha}","edges":{"__proto__":[]}}`,
    ],
    [
      'wrong shape',
      (ids: { alpha: string }) => `{"formatVersion":1,"schemaId":"${ids.alpha}","edges":[]}`,
    ],
  ])(
    'corrupt contracts (%s): blocked corrupt with the path, the file never rewritten by a schema write',
    async (_, contracts) => {
      const world = await createWorld({ contracts });
      const before = await world.onDisk();

      await world.open().contracts.enter();
      const phase = world.phase();

      expect(phase.kind === 'blocked' && [phase.block.code, phase.block.path]).toEqual([
        'corrupt',
        world.contractsPath,
      ]);
      moveNode(world);
      await world.open().persistence.save();
      expect(world.contractsWriteCalls()).toEqual([]);
      expect(await world.onDisk()).toBe(before);
    },
  );

  it('start over puts the old bytes into <name>.contracts.<time>.bak.json, then an empty file, no history step', async () => {
    const world = await createWorld({ contracts: CORRUPT });

    await world.open().contracts.enter();
    const result = await world.open().contracts.startOver();

    expect(result?.copy).toMatch(/\.contracts\.\d{8}T\d{6}Z\.bak\.json$/);
    expect(await world.onDisk(result!.copy!)).toBe(CORRUPT);
    expect(parse(await world.onDisk())).toEqual({
      formatVersion: 1,
      schemaId: world.alphaId,
      edges: {},
    });
    expect(world.phase().kind).toBe('ready');
    expect(world.open().store.getState().canUndo).toBe(false);
  });

  it('a failed copy changes nothing: null, still blocked, the file bytes the same, no copy left', async () => {
    const world = await createWorld({ contracts: CORRUPT });

    await world.open().contracts.enter();
    world.storage.failOn('writeText', { match: (path) => path.endsWith('.bak.json') });
    world.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    const result = await world.open().contracts.startOver();

    expect(result).toBeNull();
    expect(world.phase().kind).toBe('blocked');
    expect(await world.onDisk()).toBe(CORRUPT);
    expect(backup(await world.names())).toEqual([]);
  });

  it('newer version: blocked newer_version; start over refused, no copy or write; the schema is edited', async () => {
    const newer = (ids: { alpha: string }) =>
      JSON.stringify({ formatVersion: 2, schemaId: ids.alpha, edges: {} });
    const world = await createWorld({ contracts: newer });
    const before = await world.onDisk();

    await world.open().contracts.enter();
    const phase = world.phase();

    expect(phase.kind === 'blocked' && [phase.block.code, phase.block.path]).toEqual([
      'newer_version',
      world.contractsPath,
    ]);
    expect(await world.open().contracts.startOver()).toBeNull();
    moveNode(world);
    await world.open().persistence.save();
    expect(world.schemaWriteCalls()).toHaveLength(1);
    expect(world.calls('writeText', (path) => path.includes('.contracts.'))).toEqual([]);
    expect(await world.onDisk()).toBe(before);
    expect(world.phase().kind).toBe('blocked');
  });

  it('contracts of another live schema: blocked foreign naming its owner; start over copies it, writes our empty file', async () => {
    const world = await createWorld({ hasBeta: true, contracts: ({ beta }) => docOf(beta) });
    const before = await world.onDisk();

    await world.open().contracts.enter();
    expect(world.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'foreign', path: world.contractsPath, ownerId: world.betaId },
    });
    const result = await world.open().contracts.startOver();

    expect(await world.onDisk(result!.copy!)).toBe(before);
    expect(parse(await world.onDisk())['schemaId']).toBe(world.alphaId);
  });

  it('unsaved contracts, autosave off: switching asks; "Don\'t save" drops both parts, the file on disk stays as it was', async () => {
    const world = await createWorld({ hasBeta: true });
    const before = await world.onDisk();

    await world.open().contracts.enter();
    editTitle(world, 'Edited');
    expect(world.session.unsavedWork.hasUnsavedChanges()).toBe(true);
    world.session.select(world.betaId);
    await nextTask();
    expect(world.session.getSnapshot().leaveQuestion).not.toBeNull();
    world.session.answerLeave('discard');
    await nextTask();
    await nextTask();
    expect(world.open().schemaId).toBe(world.betaId);
    expect(world.contractsWriteCalls()).toEqual([]);
    expect(await world.onDisk()).toBe(before);
  });

  it('unsaved contracts, autosave on: switching writes them quietly, no question', async () => {
    const world = await createWorld({ hasBeta: true, autosave: true });

    await world.open().contracts.enter();
    editTitle(world, 'Edited');
    world.session.select(world.betaId);
    await nextTask();
    await nextTask();
    expect(world.session.getSnapshot().leaveQuestion).toBeNull();
    expect(world.open().schemaId).toBe(world.betaId);
    const edges = parse(await world.onDisk())['edges'] as Record<string, { title?: string }[]>;

    expect(edges['e1']![0]!.title).toBe('Edited');
  });

  it('the read of the contracts is held and the user opens another schema: the late result reaches nothing', async () => {
    const world = await createWorld({ hasBeta: true });
    const held = world.storage.hold('readText', (path) => path === world.contractsPath);
    const alpha = world.open();
    const entering = alpha.contracts.enter();

    await held.reached;
    world.session.select(world.betaId);
    await nextTask();
    held.release();
    await entering;
    await nextTask();
    expect(world.open().schemaId).toBe(world.betaId);
    expect(world.phase().kind).toBe('unloaded');
    expect(alpha.store.getState().contracts.kind).not.toBe('ready');
    expect(world.calls('writeText', (path) => path.includes('.contracts.'))).toEqual([]);
  });

  it('the read fails (io): blocked io with the path, nothing written; retry reads again', async () => {
    const world = await createWorld();

    world.storage.failOn('readText', { match: (path) => path === world.contractsPath });
    await world.open().contracts.enter();
    expect(world.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'io', path: world.contractsPath },
    });
    expect(world.calls('writeText', (path) => path.includes('.contracts.'))).toEqual([]);
    await world.open().contracts.retry();
    expect(world.phase().kind).toBe('ready');
    expect(world.contractsReads()).toHaveLength(2);
  });

  it('the index says 5, the file holds 3: wrong count before entry, right after', async () => {
    const world = await createWorld({ index: { e1: 4, e2: 1 } });

    expect(world.indexSum()).toBe(5);
    await world.open().contracts.enter();
    expect(world.indexSum()).toBe(3);
    const counts = world
      .open()
      .store.getState()
      .schema.edges.map((edge) => edge.contractCount ?? 0);

    expect(counts).toEqual([1, 2, 0]);
  });

  it('the contracts path is the file of Beta: blocked conflict naming Beta, the file is never read as contracts nor written', async () => {
    const world = await createWorld({ hasConflict: true });
    const before = await world.onDisk();

    await world.open().contracts.enter();
    expect(world.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'conflict', path: world.contractsPath, ownerId: world.betaId },
    });
    expect(world.contractsReads()).toEqual([]);
    expect(await world.open().contracts.startOver()).toBeNull();
    moveNode(world);
    await world.open().persistence.save();
    expect(world.contractsWriteCalls()).toEqual([]);
    expect(await world.onDisk()).toBe(before);
  });

  it('absent at entry, a file appears, then an edit: copied aside, ours written, the user told once', async () => {
    const world = await createWorld({ index: noIndex, contracts: null });

    await world.open().contracts.enter();
    const appeared = serializeContracts(docOf(world.alphaId, { e2: [http('z1')] }));

    await world.putOutside(appeared);
    addContract(world, 'e1', http('n1'));
    await world.open().persistence.save();
    const copies = backup(await world.names());

    expect(copies).toHaveLength(1);
    expect(await world.onDisk(world.storage.join(world.project.dir, 'schemas', copies[0]!))).toBe(
      appeared,
    );
    expect(Object.keys(parse(await world.onDisk())['edges'] as object)).toEqual(['e1']);
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: world.storage.join(world.project.dir, 'schemas', copies[0]!),
    });
    // The base is ours now: a second write copies nothing
    editTitle(world, 'Again', { edgeId: 'e1', contractId: 'n1' });
    await world.open().persistence.save();
    expect(backup(await world.names())).toHaveLength(1);
  });

  it('control: absent at entry and nothing appears: no copy, no message', async () => {
    const world = await createWorld({ index: noIndex, contracts: null });

    await world.open().contracts.enter();
    addContract(world, 'e1', http('n1'));
    await world.open().persistence.save();
    expect(backup(await world.names())).toEqual([]);
    expect(world.session.getSnapshot().notice).toBeNull();
    expect(world.contractsWriteCalls()).toHaveLength(1);
  });

  it('a newer-version file appears over an absent base: newer version wins, no copy and no write of contracts', async () => {
    const world = await createWorld({ index: noIndex, contracts: null });

    await world.open().contracts.enter();
    const newer = JSON.stringify({ formatVersion: 2, schemaId: world.alphaId, edges: {} });

    await world.putOutside(newer);
    addContract(world, 'e1', http('n1'));
    await world.open().persistence.save();
    expect(await world.onDisk()).toBe(newer);
    expect(backup(await world.names())).toEqual([]);
    expect(world.open().persistence.status).toBe('error');
  });

  it('start over for missing: a file that appeared meanwhile is copied aside and the user told', async () => {
    const world = await createWorld({ contracts: null });

    await world.open().contracts.enter();
    expect(world.phase().kind).toBe('blocked');
    const appeared = serializeContracts(docOf(world.alphaId));

    await world.putOutside(appeared);
    const result = await world.open().contracts.startOver();

    expect(result?.copy).toMatch(/\.bak\.json$/);
    expect(await world.onDisk(result!.copy!)).toBe(appeared);
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: result!.copy,
    });
    expect(parse(await world.onDisk())['edges']).toEqual({});
  });

  it('read held, user goes back: unloaded; the late text is not installed; entering again reads anew', async () => {
    const world = await createWorld();
    const held = world.storage.hold('readText', (path) => path === world.contractsPath);
    const entering = world.open().contracts.enter();

    await held.reached;
    expect(world.phase().kind).toBe('loading');
    world.open().contracts.leave();
    expect(world.phase().kind).toBe('unloaded');
    held.release();
    await entering;
    await nextTask();
    expect(world.phase().kind).toBe('unloaded');
    await world.open().contracts.enter();
    expect(world.phase().kind).toBe('ready');
    expect(world.contractsReads()).toHaveLength(2);
  });
});
