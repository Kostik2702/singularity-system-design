// The session and contracts together: files untouched until asked, the phase kept while the contracts are not settled.
import { describe, expect, it } from 'vitest';
import type { PersistenceStatus } from '@/common/types/editor/persistence-status';
import {
  docOf,
  editTitle,
  http,
  moveNode,
  parse,
  settleAll,
  createWorld,
  type World,
} from './support';

function isContractsFile(path: string) {
  return path.endsWith('.contracts.json');
}

/** Every call of any kind on a contracts file. */
function contractsCalls(world: World) {
  return world.calls().filter((call) => isContractsFile(call.path));
}

describe('NFR-23: contracts are not touched without need', () => {
  it('NFR-23: a session without entry or export never touches *.contracts.json (edits, saves, switches, leave)', async () => {
    const world = await createWorld({ hasBeta: true, autosave: true });

    moveNode(world, 7);
    await world.open().persistence.save();
    world.session.select(world.betaId);
    await settleAll();
    await settleAll();
    world.session.select(world.alphaId);
    await settleAll();
    await settleAll();
    moveNode(world, 9);
    await world.open().persistence.save();
    expect(world.schemaWriteCalls().length).toBeGreaterThanOrEqual(2);
    expect(contractsCalls(world)).toEqual([]);
    // control: the same filter sees the file once the user enters
    await world.open().contracts.enter();
    expect(contractsCalls(world).length).toBeGreaterThan(0);
  });

  it('NFR-23: a sheet edit with loaded and clean contracts writes 0 times C', async () => {
    const world = await createWorld();

    await world.open().contracts.enter();
    expect(world.phase().kind).toBe('ready');
    moveNode(world);
    await world.open().persistence.save();
    expect(world.schemaWriteCalls()).toHaveLength(1);
    expect(world.contractsWriteCalls()).toEqual([]);
    // control: a contracts edit is a write of C
    editTitle(world, 'T');
    await world.open().persistence.save();
    expect(world.contractsWriteCalls()).toHaveLength(1);
  });
});

describe('К-08: entering right after Ctrl+S while S is written', () => {
  it('К-08: no "unsaved" (dirty) and no second write of S; the read waits for the S write', async () => {
    const world = await createWorld({ autosave: true });
    const persistence = world.open().persistence;

    moveNode(world);
    const held = world.storage.hold('writeText', (path) => path === world.schemaPath);
    const seen: PersistenceStatus[] = [];
    const stop = persistence.subscribe(() => seen.push(persistence.status));
    const saving = persistence.save();

    await held.reached;
    const entering = world.open().contracts.enter();

    await settleAll();
    // the read of the contracts queues behind the write of the schema that started earlier
    expect(world.contractsReads()).toEqual([]);
    held.release();
    await saving;
    await entering;
    await settleAll();
    await new Promise((resolve) => setTimeout(resolve, 50));
    stop();
    expect(world.phase().kind).toBe('ready');
    expect(seen).not.toContain('dirty');
    expect(persistence.status).toBe('saved');
    expect(persistence.hasUnsavedChanges()).toBe(false);
    expect(world.schemaWriteCalls()).toHaveLength(1);
    expect(world.contractsWriteCalls()).toEqual([]);
  });

  it('К-08: also when the entry reconciles the index (С-03 file): no "dirty", one write of S, the read waits', async () => {
    const world = await createWorld({
      autosave: true,
      contracts: ({ alpha }) => docOf(alpha, { e1: [http('c1')] }),
    });
    const persistence = world.open().persistence;

    moveNode(world);
    const held = world.storage.hold('writeText', (path) => path === world.schemaPath);
    const seen: PersistenceStatus[] = [];
    const stop = persistence.subscribe(() => seen.push(persistence.status));
    const saving = persistence.save();

    await held.reached;
    const entering = world.open().contracts.enter();

    await settleAll();
    expect(world.contractsReads()).toEqual([]);
    held.release();
    await saving;
    await entering;
    await new Promise((resolve) => setTimeout(resolve, 50));
    stop();
    expect(world.indexSum()).toBe(1);
    expect(seen).not.toContain('dirty');
    expect(persistence.hasUnsavedChanges()).toBe(false);
    expect(world.schemaWriteCalls()).toHaveLength(1);
  });

  it('К-08 control: the same counter sees a second write of S and the same recorder sees "dirty"', async () => {
    const world = await createWorld();
    const persistence = world.open().persistence;

    moveNode(world);
    const held = world.storage.hold('writeText', (path) => path === world.schemaPath);
    const seen: PersistenceStatus[] = [];
    const stop = persistence.subscribe(() => seen.push(persistence.status));
    const saving = persistence.save();

    await held.reached;
    moveNode(world, 42);
    held.release();
    await saving;
    await settleAll();
    expect(world.schemaWriteCalls()).toHaveLength(2);
    moveNode(world, 43);
    await settleAll();
    stop();
    expect(seen).toContain('dirty');
  });
});

describe('T9.1: the contracts phase does not change while contractsSettled() is false', () => {
  it('T9.1: leave during the write of C keeps the document; an edited document stays for the session (ОВ-05)', async () => {
    const world = await createWorld();

    await world.open().contracts.enter();
    editTitle(world, 'Kept');
    const held = world.storage.hold('writeText', (path) => path === world.contractsPath);
    const saving = world.open().persistence.save();

    await held.reached;
    expect(world.open().persistence.hasSettledContracts()).toBe(false);
    world.open().contracts.leave();
    expect(world.phase().kind).toBe('ready');
    held.release();
    await saving;
    expect(world.open().persistence.hasSettledContracts()).toBe(true);
    world.open().contracts.leave();
    expect(world.phase().kind).toBe('ready');
    const edges = parse(await world.onDisk())['edges'] as Record<string, { title?: string }[]>;

    expect(edges['e1']![0]!.title).toBe('Kept');
  });

  it('T9.1 (SSD-512 F1): undo to saved during the write and the redo cut — leave keeps C until the write is over, then disk = memory', async () => {
    const world = await createWorld();

    await world.open().contracts.enter();
    editTitle(world, 'Kept');
    const held = world.storage.hold('writeText', (path) => path === world.contractsPath);
    const saving = world.open().persistence.save();

    await held.reached;
    world.open().store.getState().undo();
    moveNode(world, 33);
    world.open().contracts.leave();
    expect(world.phase().kind).toBe('ready');
    held.release();
    await saving;
    await settleAll();
    // the write put "Kept" on disk while memory went back: still unsaved, and a save brings the disk back
    await world.open().persistence.save();
    const edges = parse(await world.onDisk())['edges'] as Record<string, { title?: string }[]>;

    expect(edges['e1']![0]!.title).toBeUndefined();
    world.open().contracts.leave();
    expect(world.phase().kind).toBe('unloaded');
  });

  it('T9.1: leave with unsaved contracts (autosave off) keeps them; nothing is lost on re-entry', async () => {
    const world = await createWorld();

    await world.open().contracts.enter();
    editTitle(world, 'Unsaved');
    world.open().contracts.leave();
    expect(world.phase().kind).toBe('ready');
    await world.open().contracts.enter();
    const phase = world.phase();

    expect(phase.kind === 'ready' && (phase.doc.edges['e1']![0] as { title?: string }).title).toBe(
      'Unsaved',
    );
    expect(world.contractsReads()).toHaveLength(1);
  });
});

describe('С-04 / С-05 end to end: the parts are independent', () => {
  it('С-04: the write of C fails: S still written, status error, edits kept; the next save writes C', async () => {
    const world = await createWorld();

    await world.open().contracts.enter();
    editTitle(world, 'C1');
    moveNode(world, 11);
    world.storage.failOn('writeText', { match: (path) => path === world.contractsPath });
    await world.open().persistence.save();
    const persistence = world.open().persistence;

    expect(persistence.status).toBe('error');
    expect(persistence.hasUnsavedChanges()).toBe(true);
    const nodes = (
      parse(await world.onDisk(world.schemaPath))['layout'] as {
        nodes: Record<string, { x: number }>;
      }
    ).nodes;

    expect(nodes['a']!.x).toBe(11);
    await persistence.save();
    expect(persistence.status).toBe('saved');
    const edges = parse(await world.onDisk())['edges'] as Record<string, { title?: string }[]>;

    expect(edges['e1']![0]!.title).toBe('C1');
  });

  it('С-05: the write of S fails: C still written, status error; the next save writes S', async () => {
    const world = await createWorld();

    await world.open().contracts.enter();
    editTitle(world, 'C2');
    moveNode(world, 12);
    world.storage.failOn('writeText', { match: (path) => path === world.schemaPath });
    await world.open().persistence.save();
    const persistence = world.open().persistence;

    expect(persistence.status).toBe('error');
    const edges = parse(await world.onDisk())['edges'] as Record<string, { title?: string }[]>;

    expect(edges['e1']![0]!.title).toBe('C2');
    await persistence.save();
    expect(persistence.status).toBe('saved');
    const nodes = (
      parse(await world.onDisk(world.schemaPath))['layout'] as {
        nodes: Record<string, { x: number }>;
      }
    ).nodes;

    expect(nodes['a']!.x).toBe(12);
  });
});

describe('US-16 at the session level', () => {
  it('US-16: edit, back to the schema with autosave, a new session of the project reads the edit from disk', async () => {
    const world = await createWorld({ autosave: true, hasBeta: true });

    await world.open().contracts.enter();
    editTitle(world, 'Persisted');
    world.open().contracts.leave();
    world.session.select(world.betaId);
    await settleAll();
    await settleAll();
    world.session.select(world.alphaId);
    await settleAll();
    await settleAll();
    await world.open().contracts.enter();
    const phase = world.phase();

    expect(phase.kind === 'ready' && (phase.doc.edges['e1']![0] as { title?: string }).title).toBe(
      'Persisted',
    );
  });
});
