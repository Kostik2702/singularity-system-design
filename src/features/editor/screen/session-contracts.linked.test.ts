import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { Project } from '@/common/types/storage/project';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeContracts } from '@/storage/serialization';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createProjectSession } from './project-session';

// `withContracts`: the loader of a command from the schema view (SSD-730, 3.5 "Загрузчик из вида схемы", 7.6).

afterEach(() => vi.restoreAllMocks());

function now() {
  return new Date(2020, 0, 2, 12);
}

function settleAll() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function isContractsPath(path: string) {
  return path.endsWith('.contracts.json');
}

function docOf(schemaId: string): ContractsFile {
  return {
    formatVersion: 1,
    schemaId,
    edges: { e1: [{ id: 'c1', form: 'http', method: 'GET', path: '/x' }] },
  } as ContractsFile;
}

async function createWorld(options: { second?: boolean; contracts?: string | null } = {}) {
  const storage = new ScriptedStorage(new MemoryStorage());
  let project: Project = unwrap(
    await createProject(storage, { root: '/p', name: 'Chat' }, { now }),
  );
  const first = unwrap(await createSchema({ adapter: storage, project }, 'Alpha', { now }));

  project = first.project;
  const alphaId = first.schema.id;
  let betaId = '';

  if (options.second) {
    const next = unwrap(await createSchema({ adapter: storage, project }, 'Beta', { now }));

    project = next.project;
    betaId = next.schema.id;
  }

  const schema = blankSchema({
    id: alphaId,
    name: 'Alpha',
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: [{ id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' }, contractCount: 1 }],
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
      edges: { e1: { waypoints: [] } },
    },
  });

  project = unwrap(await saveSchema({ adapter: storage, project }, schema, { now }));
  const contractsPath = storage.join(
    project.dir,
    contractsFileOf(project.manifest.schemas[0]!.file),
  );
  const given =
    options.contracts === undefined ? serializeContracts(docOf(alphaId)) : options.contracts;

  if (given !== null) {
    await storage.writeText(contractsPath, given);
  }

  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => false,
    onLeave: vi.fn(),
  });

  session.start();
  await settleAll();
  const open = () => session.getSnapshot().session!;
  const mark = storage.log.length;

  return {
    storage,
    session,
    contractsPath,
    alphaId,
    betaId,
    open,
    phase: () => open().store.getState().contracts,
    reads: () =>
      storage.log.slice(mark).filter((call) => call.op === 'readText' && isContractsPath(call.path))
        .length,
  };
}

type World = Awaited<ReturnType<typeof createWorld>>;

function editTitle(world: World) {
  return world
    .open()
    .store.getState()
    .dispatch({
      type: 'setContractValue',
      edgeId: 'e1',
      contractId: 'c1',
      path: ['title'],
      value: 'T',
    });
}

function moveNode(world: World) {
  return world
    .open()
    .store.getState()
    .dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 5, y: 5 }] });
}

describe('withContracts: the load and the phase it hands to run', () => {
  it('loads, calls run once with ready and returns its result; the view is not entered', async () => {
    const world = await createWorld();
    const seen: string[] = [];
    const result = await world.open().contracts.withContracts((phase) => {
      seen.push(phase.kind);

      return 'done';
    });

    expect(result).toBe('done');
    expect(seen).toEqual(['ready']);
    expect(world.reads()).toBe(1);
  });

  it('run sees the document in the store: it is synchronous after the load', async () => {
    const world = await createWorld();
    const result = await world.open().contracts.withContracts((phase) => {
      expect(world.phase()).toBe(phase);

      return phase.kind === 'ready' ? Object.keys(phase.doc.edges) : null;
    });

    expect(result).toEqual(['e1']);
  });

  it('a blocked file: run gets blocked; a later call reads again (blocked -> loading)', async () => {
    const world = await createWorld({ contracts: '{ not json' });
    const first = await world.open().contracts.withContracts((phase) => phase.kind);

    expect(first).toBe('blocked');
    expect(world.reads()).toBe(1);
    expect(world.phase().kind).toBe('blocked');
    await world.storage.writeText(world.contractsPath, serializeContracts(docOf(world.alphaId)));
    const second = await world.open().contracts.withContracts((phase) => phase.kind);

    expect(second).toBe('ready');
    expect(world.reads()).toBe(2);
  });

  it('no file while the index promises contracts: run gets blocked missing (С-07), as at the entry', async () => {
    const world = await createWorld({ contracts: null });
    const block = await world
      .open()
      .contracts.withContracts((phase) => (phase.kind === 'blocked' ? phase.block.code : null));

    expect(block).toBe('missing');
  });

  it('a throw of run is passed on, and the document is still handled after it', async () => {
    const world = await createWorld();

    await expect(
      world.open().contracts.withContracts(() => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(world.phase().kind).toBe('unloaded');
  });
});

describe('withContracts: what happens to the document after run', () => {
  it('settled, no step of the contracts: released (unloaded); inView was never set', async () => {
    const world = await createWorld();

    await world.open().contracts.withContracts(() => undefined);
    expect(world.phase().kind).toBe('unloaded');
    // control: the document was loaded, so "unloaded" is a release and not "never loaded"
    expect(world.reads()).toBe(1);
  });

  it('a step of the contracts written by run: the document is held (FR-134), saved or not', async () => {
    const world = await createWorld();
    const { contracts, persistence } = world.open();

    await contracts.withContracts(() => editTitle(world));
    expect(world.phase().kind).toBe('ready');
    await persistence.save();
    expect(persistence.hasSettledContracts()).toBe(true);
    // a later loader finds it loaded: no second read, and it is held still
    await contracts.withContracts(() => undefined);
    expect(world.reads()).toBe(1);
    expect(world.phase().kind).toBe('ready');
  });

  it('while the view is entered nothing is released', async () => {
    const world = await createWorld();
    const { contracts } = world.open();

    await contracts.enter();
    await contracts.withContracts(() => undefined);
    expect(world.phase().kind).toBe('ready');
    contracts.leave();
    expect(world.phase().kind).toBe('unloaded');
  });

  /** Ready, no step of the contracts left, the part unsaved and its write parked at the disk; the view not entered. */
  async function unsettled() {
    const world = await createWorld();
    const { contracts, persistence, store } = world.open();

    await contracts.withContracts(() => editTitle(world));
    await persistence.save();
    store.getState().undo();
    moveNode(world);
    expect(store.getState().hasUnsavedContracts).toBe(true);
    const held = world.storage.hold('writeText', (path) => isContractsPath(path));
    const saving = persistence.save();

    await held.reached;
    expect(persistence.hasSettledContracts()).toBe(false);
    expect(world.phase().kind).toBe('ready');

    return { world, contracts, held, saving };
  }

  it('unsettled: the release is armed and happens when the write settles', async () => {
    const { world, contracts, held, saving } = await unsettled();

    await contracts.withContracts(() => undefined);
    expect(world.phase().kind).toBe('ready');
    held.release();
    await saving;
    await settleAll();
    expect(world.phase().kind).toBe('unloaded');
  });

  it('control: without the loader the same settled write releases nothing', async () => {
    const { world, held, saving } = await unsettled();

    held.release();
    await saving;
    await settleAll();
    expect(world.phase().kind).toBe('ready');
  });

  it('unsettled, then the entry before the write ends: the document in the view is not released', async () => {
    const { world, contracts, held, saving } = await unsettled();

    await contracts.withContracts(() => undefined);
    await contracts.enter();
    held.release();
    await saving;
    await settleAll();
    expect(world.phase().kind).toBe('ready');
  });
});

describe('withContracts and the entry share one load; the leave cancels only the entry (С-22)', () => {
  it('an enter while the loader reads joins the same read, and the view is then entered', async () => {
    const world = await createWorld();
    const held = world.storage.hold('readText', (path) => isContractsPath(path));
    const { contracts } = world.open();
    const kinds: string[] = [];
    const linked = contracts.withContracts((phase) => kinds.push(phase.kind));

    await held.reached;
    expect(world.phase().kind).toBe('loading');
    const entering = contracts.enter();

    held.release();
    await Promise.all([linked, entering]);
    expect(world.reads()).toBe(1);
    expect(kinds).toEqual(['ready']);
    // the entry set inView: the loader released nothing
    expect(world.phase().kind).toBe('ready');
  });

  it('a withContracts while the entry reads joins that read', async () => {
    const world = await createWorld();
    const held = world.storage.hold('readText', (path) => isContractsPath(path));
    const { contracts } = world.open();
    const entering = contracts.enter();

    await held.reached;
    const linked = contracts.withContracts((phase) => phase.kind);

    held.release();
    await expect(linked).resolves.toBe('ready');
    await entering;
    expect(world.reads()).toBe(1);
    expect(world.phase().kind).toBe('ready');
  });

  it('a leave while the loader reads does not cancel it: run is called, then the document is released', async () => {
    const world = await createWorld();
    const held = world.storage.hold('readText', (path) => isContractsPath(path));
    const { contracts } = world.open();
    const linked = contracts.withContracts((phase) => phase.kind);

    await held.reached;
    contracts.leave();
    expect(world.phase().kind).toBe('loading');
    held.release();
    await expect(linked).resolves.toBe('ready');
    expect(world.reads()).toBe(1);
    expect(world.phase().kind).toBe('unloaded');
  });

  it('the entry, the loader that joined it, then a leave: the load is not cancelled', async () => {
    const world = await createWorld();
    const held = world.storage.hold('readText', (path) => isContractsPath(path));
    const { contracts } = world.open();
    const entering = contracts.enter();

    await held.reached;
    const linked = contracts.withContracts((phase) => phase.kind);

    contracts.leave();
    held.release();
    await expect(linked).resolves.toBe('ready');
    await entering;
    expect(world.reads()).toBe(1);
    expect(world.phase().kind).toBe('unloaded');
  });

  it('control: the leave cancels the load that only the entry made', async () => {
    const world = await createWorld();
    const held = world.storage.hold('readText', (path) => isContractsPath(path));
    const { contracts } = world.open();
    const entering = contracts.enter();

    await held.reached;
    contracts.leave();
    expect(world.phase().kind).toBe('unloaded');
    held.release();
    await entering;
    await settleAll();
    expect(world.phase().kind).toBe('unloaded');
  });

  it('two loaders on one read: both run, the document is released once, after the last', async () => {
    const world = await createWorld();
    const held = world.storage.hold('readText', (path) => isContractsPath(path));
    const { contracts } = world.open();
    const seen: string[] = [];
    const first = contracts.withContracts((phase) => seen.push(`1:${phase.kind}`));

    await held.reached;
    const second = contracts.withContracts((phase) => seen.push(`2:${phase.kind}`));

    held.release();
    await Promise.all([first, second]);
    expect(seen).toEqual(['1:ready', '2:ready']);
    expect(world.reads()).toBe(1);
    expect(world.phase().kind).toBe('unloaded');
  });
});

describe('withContracts: no result', () => {
  it('a session that went away while it read: run is not called, null; the old store is untouched', async () => {
    const world = await createWorld({ second: true });
    const held = world.storage.hold('readText', (path) => isContractsPath(path));
    const old = world.open();
    const run = vi.fn();
    const linked = old.contracts.withContracts(run);

    await held.reached;
    world.session.select(world.betaId);
    await settleAll();
    expect(world.open().key).not.toBe(old.key);
    held.release();
    await expect(linked).resolves.toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(old.store.getState().contracts.kind).toBe('loading');
    expect(world.phase().kind).toBe('unloaded');
  });

  it('a stale handle starts nothing: null and no read', async () => {
    const world = await createWorld({ second: true });
    const old = world.open();

    world.session.select(world.betaId);
    await settleAll();
    const run = vi.fn();

    await expect(old.contracts.withContracts(run)).resolves.toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(world.reads()).toBe(0);
  });

  it('a "Start over" that is writing: null, no second read', async () => {
    const world = await createWorld({ contracts: '{ not json' });

    await world.open().contracts.enter();
    expect(world.phase().kind).toBe('blocked');
    const reads = world.reads();
    const held = world.storage.hold('writeText', (path) => isContractsPath(path));
    const starting = world.open().contracts.startOver();

    await held.reached;
    const run = vi.fn();

    await expect(world.open().contracts.withContracts(run)).resolves.toBeNull();
    expect(run).not.toHaveBeenCalled();
    held.release();
    await starting;
    expect(world.reads()).toBe(reads);
  });
});
