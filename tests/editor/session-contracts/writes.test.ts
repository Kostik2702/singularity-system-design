// SSD-476 CT-T4: NFR-23, К-08, T9.1 (phase kept while contractsSettled() is false), С-04/С-05 end to end, US-16.
import { describe, expect, it } from 'vitest';
import type { PersistenceStatus } from '@/common/types/editor/persistence-status';
import { docOf, editTitle, http, moveNode, parse, settleAll, world } from './support';

const isContractsFile = (p: string) => p.endsWith('.contracts.json');

describe('NFR-23: contracts are not touched without need', () => {
  it('NFR-23: a session without entry or export never touches *.contracts.json (edits, saves, switches, leave)', async () => {
    const w = await world({ beta: true, autosave: true });

    moveNode(w, 7);
    await w.open().persistence.save();
    w.session.select(w.betaId);
    await settleAll();
    await settleAll();
    w.session.select(w.alphaId);
    await settleAll();
    await settleAll();
    moveNode(w, 9);
    await w.open().persistence.save();
    expect(w.writesOfS().length).toBeGreaterThanOrEqual(2);
    expect(w.calls(undefined, isContractsFile)).toEqual([]);
    // control: the same filter sees the file once the user enters
    await w.open().contracts.enter();
    expect(w.calls(undefined, isContractsFile).length).toBeGreaterThan(0);
  });

  it('NFR-23: a sheet edit with loaded and clean contracts writes 0 times C', async () => {
    const w = await world();

    await w.open().contracts.enter();
    expect(w.phase().kind).toBe('ready');
    moveNode(w);
    await w.open().persistence.save();
    expect(w.writesOfS()).toHaveLength(1);
    expect(w.writesOfC()).toEqual([]);
    // control: a contracts edit is a write of C
    editTitle(w, 'T');
    await w.open().persistence.save();
    expect(w.writesOfC()).toHaveLength(1);
  });
});

describe('К-08: entering right after Ctrl+S while S is written', () => {
  it('К-08: no "unsaved" (dirty) and no second write of S; the read waits for the S write', async () => {
    const w = await world({ autosave: true });
    const p = w.open().persistence;

    moveNode(w);
    const held = w.storage.hold('writeText', (path) => path === w.sPath);
    const seen: PersistenceStatus[] = [];
    const stop = p.subscribe(() => seen.push(p.status));
    const saving = p.save();

    await held.reached;
    const entering = w.open().contracts.enter();

    await settleAll();
    // the read of C queues behind the write of S that started earlier (С-16, write-queue)
    expect(w.readsOfC()).toEqual([]);
    held.release();
    await saving;
    await entering;
    await settleAll();
    await new Promise((r) => setTimeout(r, 50));
    stop();
    expect(w.phase().kind).toBe('ready');
    expect(seen).not.toContain('dirty');
    expect(p.status).toBe('saved');
    expect(p.hasUnsavedChanges()).toBe(false);
    expect(w.writesOfS()).toHaveLength(1);
    expect(w.writesOfC()).toEqual([]);
  });

  it('К-08: also when the entry reconciles the index (С-03 file): no "dirty", one write of S, the read waits', async () => {
    const w = await world({ autosave: true, c: ({ alpha }) => docOf(alpha, { e1: [http('c1')] }) });
    const p = w.open().persistence;

    moveNode(w);
    const held = w.storage.hold('writeText', (path) => path === w.sPath);
    const seen: PersistenceStatus[] = [];
    const stop = p.subscribe(() => seen.push(p.status));
    const saving = p.save();

    await held.reached;
    const entering = w.open().contracts.enter();

    await settleAll();
    expect(w.readsOfC()).toEqual([]);
    held.release();
    await saving;
    await entering;
    await new Promise((r) => setTimeout(r, 50));
    stop();
    expect(w.indexSum()).toBe(1);
    expect(seen).not.toContain('dirty');
    expect(p.hasUnsavedChanges()).toBe(false);
    expect(w.writesOfS()).toHaveLength(1);
  });

  it('К-08 control: the same counter sees a second write of S and the same recorder sees "dirty"', async () => {
    const w = await world();
    const p = w.open().persistence;

    moveNode(w);
    const held = w.storage.hold('writeText', (path) => path === w.sPath);
    const seen: PersistenceStatus[] = [];
    const stop = p.subscribe(() => seen.push(p.status));
    const saving = p.save();

    await held.reached;
    moveNode(w, 42);
    held.release();
    await saving;
    await settleAll();
    expect(w.writesOfS()).toHaveLength(2);
    moveNode(w, 43);
    await settleAll();
    stop();
    expect(seen).toContain('dirty');
  });
});

describe('T9.1: the contracts phase does not change while contractsSettled() is false', () => {
  it('T9.1: leave during the write of C keeps the document; an edited document stays for the session (ОВ-05)', async () => {
    const w = await world();

    await w.open().contracts.enter();
    editTitle(w, 'Kept');
    const held = w.storage.hold('writeText', (path) => path === w.cPath);
    const saving = w.open().persistence.save();

    await held.reached;
    expect(w.open().persistence.hasSettledContracts()).toBe(false);
    w.open().contracts.leave();
    expect(w.phase().kind).toBe('ready');
    held.release();
    await saving;
    expect(w.open().persistence.hasSettledContracts()).toBe(true);
    w.open().contracts.leave();
    expect(w.phase().kind).toBe('ready');
    const edges = parse(await w.onDisk())['edges'] as Record<string, { title?: string }[]>;

    expect(edges['e1']![0]!.title).toBe('Kept');
  });

  it('T9.1 (SSD-512 F1): undo to saved during the write and the redo cut — leave keeps C until the write is over, then disk = memory', async () => {
    const w = await world();

    await w.open().contracts.enter();
    editTitle(w, 'Kept');
    const held = w.storage.hold('writeText', (path) => path === w.cPath);
    const saving = w.open().persistence.save();

    await held.reached;
    w.open().store.getState().undo();
    moveNode(w, 33);
    w.open().contracts.leave();
    expect(w.phase().kind).toBe('ready');
    held.release();
    await saving;
    await settleAll();
    // the write put "Kept" on disk while memory went back: still unsaved, and a save brings the disk back
    await w.open().persistence.save();
    const edges = parse(await w.onDisk())['edges'] as Record<string, { title?: string }[]>;

    expect(edges['e1']![0]!.title).toBeUndefined();
    w.open().contracts.leave();
    expect(w.phase().kind).toBe('unloaded');
  });

  it('T9.1: leave with unsaved contracts (autosave off) keeps them; nothing is lost on re-entry', async () => {
    const w = await world();

    await w.open().contracts.enter();
    editTitle(w, 'Unsaved');
    w.open().contracts.leave();
    expect(w.phase().kind).toBe('ready');
    await w.open().contracts.enter();
    const phase = w.phase();

    expect(phase.kind === 'ready' && (phase.doc.edges['e1']![0] as { title?: string }).title).toBe(
      'Unsaved',
    );
    expect(w.readsOfC()).toHaveLength(1);
  });
});

describe('С-04 / С-05 end to end: the parts are independent', () => {
  it('С-04: the write of C fails: S still written, status error, edits kept; the next save writes C', async () => {
    const w = await world();

    await w.open().contracts.enter();
    editTitle(w, 'C1');
    moveNode(w, 11);
    w.storage.failOn('writeText', { match: (p) => p === w.cPath });
    await w.open().persistence.save();
    const p = w.open().persistence;

    expect(p.status).toBe('error');
    expect(p.hasUnsavedChanges()).toBe(true);
    const nodes = (
      parse(await w.onDisk(w.sPath))['layout'] as { nodes: Record<string, { x: number }> }
    ).nodes;

    expect(nodes['a']!.x).toBe(11);
    await p.save();
    expect(p.status).toBe('saved');
    const edges = parse(await w.onDisk())['edges'] as Record<string, { title?: string }[]>;

    expect(edges['e1']![0]!.title).toBe('C1');
  });

  it('С-05: the write of S fails: C still written, status error; the next save writes S', async () => {
    const w = await world();

    await w.open().contracts.enter();
    editTitle(w, 'C2');
    moveNode(w, 12);
    w.storage.failOn('writeText', { match: (p) => p === w.sPath });
    await w.open().persistence.save();
    const p = w.open().persistence;

    expect(p.status).toBe('error');
    const edges = parse(await w.onDisk())['edges'] as Record<string, { title?: string }[]>;

    expect(edges['e1']![0]!.title).toBe('C2');
    await p.save();
    expect(p.status).toBe('saved');
    const nodes = (
      parse(await w.onDisk(w.sPath))['layout'] as { nodes: Record<string, { x: number }> }
    ).nodes;

    expect(nodes['a']!.x).toBe(12);
  });
});

describe('US-16 at the session level', () => {
  it('US-16: edit, back to the schema with autosave, a new session of the project reads the edit from disk', async () => {
    const w = await world({ autosave: true, beta: true });

    await w.open().contracts.enter();
    editTitle(w, 'Persisted');
    w.open().contracts.leave();
    w.session.select(w.betaId);
    await settleAll();
    await settleAll();
    w.session.select(w.alphaId);
    await settleAll();
    await settleAll();
    await w.open().contracts.enter();
    const phase = w.phase();

    expect(phase.kind === 'ready' && (phase.doc.edges['e1']![0] as { title?: string }).title).toBe(
      'Persisted',
    );
  });
});
