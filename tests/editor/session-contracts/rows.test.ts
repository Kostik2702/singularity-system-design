// SSD-476 CT-T4: rows of architecture table 3.2.6 at the session level; expected values typed from the table by hand.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serializeContracts } from '@/storage/serialization';
import { addContract, docOf, editTitle, http, moveNode, parse, settleAll, world } from './support';

afterEach(() => vi.restoreAllMocks());

const CORRUPT = '{ not json';
const noIndex = { e1: 0, e2: 0 };
const bak = (names: string[]) => names.filter((n) => n.endsWith('.bak.json'));

describe('session contracts: table 3.2.6 (CT-T4)', () => {
  it('С-03: S newer than C (crash between the writes): contracts as of the last C, index reconciled on entry', async () => {
    // S promises e1 = 1, e2 = 2; C holds only e1 (its last write was before the last S)
    const w = await world({ c: ({ alpha }) => docOf(alpha, { e1: [http('c1')] }) });

    expect(w.indexSum()).toBe(3);
    await w.open().contracts.enter();
    const phase = w.phase();

    expect(phase.kind).toBe('ready');
    expect(phase.kind === 'ready' && Object.keys(phase.doc.edges)).toEqual(['e1']);
    expect(w.indexSum()).toBe(1);
    // the next write of S carries the reconciled index
    moveNode(w);
    await w.open().persistence.save();
    const edges = parse(await w.onDisk(w.sPath))['edges'] as {
      id: string;
      contractCount?: number;
    }[];

    expect(edges.map((e) => [e.id, e.contractCount ?? 0])).toEqual([
      ['e1', 1],
      ['e2', 0],
      ['e3', 0],
    ]);
  });

  it('С-06: no C, empty index: ready empty, nothing written; the first edit creates the file', async () => {
    const w = await world({ index: noIndex, c: null });

    await w.open().contracts.enter();
    const phase = w.phase();

    expect(phase.kind === 'ready' && phase.doc.edges).toEqual({});
    expect(w.calls('writeText')).toEqual([]);
    expect(await w.names()).not.toContain(w.cRel.split('/')[1]);
    addContract(w, 'e1', http('n1'));
    await w.open().persistence.save();
    const onDisk = parse(await w.onDisk());

    expect(Object.keys(onDisk['edges'] as object)).toEqual(['e1']);
    expect(w.open().persistence.status).toBe('saved');
  });

  it('С-07: no C while the index promises 3: blocked missing with the path, nothing written, the schema works; retry reads again', async () => {
    const w = await world({ c: null });

    await w.open().contracts.enter();
    expect(w.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'missing', path: w.cPath, expected: 3 },
    });
    moveNode(w);
    await w.open().persistence.save();
    expect(w.writesOfS()).toHaveLength(1);
    expect(w.writesOfC()).toEqual([]);
    // the file came back (sync, git): retry reads it
    await w.putOutside(serializeContracts(docOf(w.alphaId)));
    await w.open().contracts.retry();
    expect(w.phase().kind).toBe('ready');
    expect(w.writesOfC()).toEqual([]);
  });

  it('С-07: start over writes an empty C without a copy and the index becomes 0', async () => {
    const w = await world({ c: null });

    await w.open().contracts.enter();
    const result = await w.open().contracts.startOver();

    expect(result).toEqual({ copy: null });
    const phase = w.phase();

    expect(phase.kind === 'ready' && phase.doc.edges).toEqual({});
    expect(parse(await w.onDisk())['edges']).toEqual({});
    expect(bak(await w.names())).toEqual([]);
    expect(w.indexSum()).toBe(0);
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
    'С-08: corrupt C (%s): blocked corrupt with the path, C never rewritten by a schema write',
    async (_, c) => {
      const w = await world({ c });
      const before = await w.onDisk();

      await w.open().contracts.enter();
      const phase = w.phase();

      expect(phase.kind === 'blocked' && [phase.block.code, phase.block.path]).toEqual([
        'corrupt',
        w.cPath,
      ]);
      moveNode(w);
      await w.open().persistence.save();
      expect(w.writesOfC()).toEqual([]);
      expect(await w.onDisk()).toBe(before);
    },
  );

  it('С-08: start over puts the old bytes into <name>.contracts.<time>.bak.json, then an empty C; ready, no history step', async () => {
    const w = await world({ c: CORRUPT });

    await w.open().contracts.enter();
    const result = await w.open().contracts.startOver();

    expect(result?.copy).toMatch(/\.contracts\.\d{8}T\d{6}Z\.bak\.json$/);
    expect(await w.onDisk(result!.copy!)).toBe(CORRUPT);
    expect(parse(await w.onDisk())).toEqual({ formatVersion: 1, schemaId: w.alphaId, edges: {} });
    expect(w.phase().kind).toBe('ready');
    expect(w.open().store.getState().canUndo).toBe(false);
  });

  it('С-08: a failed copy changes nothing: null, still blocked, C bytes the same, no copy left', async () => {
    const w = await world({ c: CORRUPT });

    await w.open().contracts.enter();
    w.storage.failOn('writeText', { match: (p) => p.endsWith('.bak.json') });
    w.storage.failOn('writeBytes', { match: (p) => p.endsWith('.bak.json') });
    const result = await w.open().contracts.startOver();

    expect(result).toBeNull();
    expect(w.phase().kind).toBe('blocked');
    expect(await w.onDisk()).toBe(CORRUPT);
    expect(bak(await w.names())).toEqual([]);
  });

  it('С-09: newer version: blocked newer_version; start over refused without a copy or a write; the schema is edited', async () => {
    const newer = (ids: { alpha: string }) =>
      JSON.stringify({ formatVersion: 2, schemaId: ids.alpha, edges: {} });
    const w = await world({ c: newer });
    const before = await w.onDisk();

    await w.open().contracts.enter();
    const phase = w.phase();

    expect(phase.kind === 'blocked' && [phase.block.code, phase.block.path]).toEqual([
      'newer_version',
      w.cPath,
    ]);
    expect(await w.open().contracts.startOver()).toBeNull();
    moveNode(w);
    await w.open().persistence.save();
    expect(w.writesOfS()).toHaveLength(1);
    expect(w.calls('writeText', (p) => p.includes('.contracts.'))).toEqual([]);
    expect(await w.onDisk()).toBe(before);
    expect(w.phase().kind).toBe('blocked');
  });

  it('С-13: C of another live schema: blocked foreign naming its owner; start over copies it, then writes our empty C', async () => {
    const w = await world({ beta: true, c: ({ beta }) => docOf(beta) });
    const before = await w.onDisk();

    await w.open().contracts.enter();
    expect(w.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'foreign', path: w.cPath, ownerId: w.betaId },
    });
    const result = await w.open().contracts.startOver();

    expect(await w.onDisk(result!.copy!)).toBe(before);
    expect(parse(await w.onDisk())['schemaId']).toBe(w.alphaId);
  });

  it('С-15: unsaved C, autosave off: switching asks; "Don\'t save" drops both parts and leaves C on disk as it was', async () => {
    const w = await world({ beta: true });
    const before = await w.onDisk();

    await w.open().contracts.enter();
    editTitle(w, 'Edited');
    expect(w.session.unsavedWork.hasUnsavedChanges()).toBe(true);
    w.session.select(w.betaId);
    await settleAll();
    expect(w.session.getSnapshot().leaveQuestion).not.toBeNull();
    w.session.answerLeave('discard');
    await settleAll();
    await settleAll();
    expect(w.open().schemaId).toBe(w.betaId);
    expect(w.writesOfC()).toEqual([]);
    expect(await w.onDisk()).toBe(before);
  });

  it('С-15: unsaved C, autosave on: switching writes C quietly, no question', async () => {
    const w = await world({ beta: true, autosave: true });

    await w.open().contracts.enter();
    editTitle(w, 'Edited');
    w.session.select(w.betaId);
    await settleAll();
    await settleAll();
    expect(w.session.getSnapshot().leaveQuestion).toBeNull();
    expect(w.open().schemaId).toBe(w.betaId);
    const edges = parse(await w.onDisk())['edges'] as Record<string, { title?: string }[]>;

    expect(edges['e1']![0]!.title).toBe('Edited');
  });

  it('С-16: the read of C is held and the user opens another schema: the late result reaches nothing', async () => {
    const w = await world({ beta: true });
    const held = w.storage.hold('readText', (p) => p === w.cPath);
    const alpha = w.open();
    const entering = alpha.contracts.enter();

    await held.reached;
    w.session.select(w.betaId);
    await settleAll();
    held.release();
    await entering;
    await settleAll();
    expect(w.open().schemaId).toBe(w.betaId);
    expect(w.phase().kind).toBe('unloaded');
    expect(alpha.store.getState().contracts.kind).not.toBe('ready');
    expect(w.calls('writeText', (p) => p.includes('.contracts.'))).toEqual([]);
  });

  it('С-17: the read fails (io): blocked io with the path, nothing written; retry reads again', async () => {
    const w = await world();

    w.storage.failOn('readText', { match: (p) => p === w.cPath });
    await w.open().contracts.enter();
    expect(w.phase()).toEqual({ kind: 'blocked', block: { code: 'io', path: w.cPath } });
    expect(w.calls('writeText', (p) => p.includes('.contracts.'))).toEqual([]);
    await w.open().contracts.retry();
    expect(w.phase().kind).toBe('ready');
    expect(w.readsOfC()).toHaveLength(2);
  });

  it('С-18: the index says 5, C holds 3: wrong N before entry, right after', async () => {
    const w = await world({ index: { e1: 4, e2: 1 } });

    expect(w.indexSum()).toBe(5);
    await w.open().contracts.enter();
    expect(w.indexSum()).toBe(3);
    const counts = w
      .open()
      .store.getState()
      .schema.edges.map((e) => e.contractCount ?? 0);

    expect(counts).toEqual([1, 2, 0]);
  });

  it('С-20: the C path is the file of Beta: blocked conflict naming Beta, the file is never read as C nor written', async () => {
    const w = await world({ conflict: true });
    const before = await w.onDisk();

    await w.open().contracts.enter();
    expect(w.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'conflict', path: w.cPath, ownerId: w.betaId },
    });
    expect(w.readsOfC()).toEqual([]);
    expect(await w.open().contracts.startOver()).toBeNull();
    moveNode(w);
    await w.open().persistence.save();
    expect(w.writesOfC()).toEqual([]);
    expect(await w.onDisk()).toBe(before);
  });

  it('С-21: absent at entry, a file appears, then an edit: the file is copied aside, ours written, the user told once', async () => {
    const w = await world({ index: noIndex, c: null });

    await w.open().contracts.enter();
    const appeared = serializeContracts(docOf(w.alphaId, { e2: [http('z1')] }));

    await w.putOutside(appeared);
    addContract(w, 'e1', http('n1'));
    await w.open().persistence.save();
    const copies = bak(await w.names());

    expect(copies).toHaveLength(1);
    expect(await w.onDisk(w.storage.join(w.project.dir, 'schemas', copies[0]!))).toBe(appeared);
    expect(Object.keys(parse(await w.onDisk())['edges'] as object)).toEqual(['e1']);
    expect(w.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: w.storage.join(w.project.dir, 'schemas', copies[0]!),
    });
    // the base is ours now: a second write copies nothing
    editTitle(w, 'Again', 'e1', 'n1');
    await w.open().persistence.save();
    expect(bak(await w.names())).toHaveLength(1);
  });

  it('С-21 control: absent at entry and nothing appears: no copy, no message', async () => {
    const w = await world({ index: noIndex, c: null });

    await w.open().contracts.enter();
    addContract(w, 'e1', http('n1'));
    await w.open().persistence.save();
    expect(bak(await w.names())).toEqual([]);
    expect(w.session.getSnapshot().notice).toBeNull();
    expect(w.writesOfC()).toHaveLength(1);
  });

  it('С-21: a newer-version file appears over an absent base: С-09 wins, no copy and no write of C', async () => {
    const w = await world({ index: noIndex, c: null });

    await w.open().contracts.enter();
    const newer = JSON.stringify({ formatVersion: 2, schemaId: w.alphaId, edges: {} });

    await w.putOutside(newer);
    addContract(w, 'e1', http('n1'));
    await w.open().persistence.save();
    expect(await w.onDisk()).toBe(newer);
    expect(bak(await w.names())).toEqual([]);
    expect(w.open().persistence.status).toBe('error');
  });

  it('С-21 via start over for missing: a file that appeared meanwhile is copied aside and the user told', async () => {
    const w = await world({ c: null });

    await w.open().contracts.enter();
    expect(w.phase().kind).toBe('blocked');
    const appeared = serializeContracts(docOf(w.alphaId));

    await w.putOutside(appeared);
    const result = await w.open().contracts.startOver();

    expect(result?.copy).toMatch(/\.bak\.json$/);
    expect(await w.onDisk(result!.copy!)).toBe(appeared);
    expect(w.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: result!.copy });
    expect(parse(await w.onDisk())['edges']).toEqual({});
  });

  it('С-22: the read is held and the user goes back: unloaded; the late text is not installed; entering again reads anew', async () => {
    const w = await world();
    const held = w.storage.hold('readText', (p) => p === w.cPath);
    const entering = w.open().contracts.enter();

    await held.reached;
    expect(w.phase().kind).toBe('loading');
    w.open().contracts.leave();
    expect(w.phase().kind).toBe('unloaded');
    held.release();
    await entering;
    await settleAll();
    expect(w.phase().kind).toBe('unloaded');
    await w.open().contracts.enter();
    expect(w.phase().kind).toBe('ready');
    expect(w.readsOfC()).toHaveLength(2);
  });
});
