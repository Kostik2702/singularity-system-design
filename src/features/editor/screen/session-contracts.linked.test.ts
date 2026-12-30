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

const NOW = () => new Date(2020, 0, 2, 12);
const settleAll = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const isC = (path: string) => path.endsWith('.contracts.json');

const DOC = (schemaId: string): ContractsFile =>
  ({
    formatVersion: 1,
    schemaId,
    edges: { e1: [{ id: 'c1', form: 'http', method: 'GET', path: '/x' }] },
  }) as ContractsFile;

async function world(options: { second?: boolean; c?: string | null } = {}) {
  const storage = new ScriptedStorage(new MemoryStorage());
  let project: Project = unwrap(
    await createProject(storage, { root: '/p', name: 'Chat' }, { now: NOW }),
  );
  const first = unwrap(await createSchema({ adapter: storage, project }, 'Alpha', { now: NOW }));

  project = first.project;
  const alphaId = first.schema.id;
  let betaId = '';

  if (options.second) {
    const next = unwrap(await createSchema({ adapter: storage, project }, 'Beta', { now: NOW }));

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

  project = unwrap(await saveSchema({ adapter: storage, project }, schema, { now: NOW }));
  const cPath = storage.join(project.dir, contractsFileOf(project.manifest.schemas[0]!.file));
  const given = options.c === undefined ? serializeContracts(DOC(alphaId)) : options.c;

  if (given !== null) {
    await storage.writeText(cPath, given);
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
    cPath,
    alphaId,
    betaId,
    open,
    phase: () => open().store.getState().contracts,
    reads: () =>
      storage.log.slice(mark).filter((call) => call.op === 'readText' && isC(call.path)).length,
  };
}

type World = Awaited<ReturnType<typeof world>>;

const editTitle = (w: World) =>
  w
    .open()
    .store.getState()
    .dispatch({
      type: 'setContractValue',
      edgeId: 'e1',
      contractId: 'c1',
      path: ['title'],
      value: 'T',
    });

const moveNode = (w: World) =>
  w
    .open()
    .store.getState()
    .dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 5, y: 5 }] });

describe('withContracts: the load and the phase it hands to run', () => {
  it('loads, calls run once with ready and returns its result; the view is not entered', async () => {
    const w = await world();
    const seen: string[] = [];
    const result = await w.open().contracts.withContracts((phase) => {
      seen.push(phase.kind);

      return 'done';
    });

    expect(result).toBe('done');
    expect(seen).toEqual(['ready']);
    expect(w.reads()).toBe(1);
  });

  it('run sees the document in the store: it is synchronous after the load', async () => {
    const w = await world();
    const result = await w.open().contracts.withContracts((phase) => {
      expect(w.phase()).toBe(phase);

      return phase.kind === 'ready' ? Object.keys(phase.doc.edges) : null;
    });

    expect(result).toEqual(['e1']);
  });

  it('a blocked file: run gets blocked; a later call reads again (blocked -> loading)', async () => {
    const w = await world({ c: '{ not json' });
    const first = await w.open().contracts.withContracts((phase) => phase.kind);

    expect(first).toBe('blocked');
    expect(w.reads()).toBe(1);
    expect(w.phase().kind).toBe('blocked');
    await w.storage.writeText(w.cPath, serializeContracts(DOC(w.alphaId)));
    const second = await w.open().contracts.withContracts((phase) => phase.kind);

    expect(second).toBe('ready');
    expect(w.reads()).toBe(2);
  });

  it('no file while the index promises contracts: run gets blocked missing (С-07), as at the entry', async () => {
    const w = await world({ c: null });
    const block = await w
      .open()
      .contracts.withContracts((phase) => (phase.kind === 'blocked' ? phase.block.code : null));

    expect(block).toBe('missing');
  });

  it('a throw of run is passed on, and the document is still handled after it', async () => {
    const w = await world();

    await expect(
      w.open().contracts.withContracts(() => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(w.phase().kind).toBe('unloaded');
  });
});

describe('withContracts: what happens to the document after run', () => {
  it('settled, no step of the contracts: released (unloaded); inView was never set', async () => {
    const w = await world();

    await w.open().contracts.withContracts(() => undefined);
    expect(w.phase().kind).toBe('unloaded');
    // control: the document was loaded, so "unloaded" is a release and not "never loaded"
    expect(w.reads()).toBe(1);
  });

  it('a step of the contracts written by run: the document is held (FR-134), saved or not', async () => {
    const w = await world();
    const { contracts, persistence } = w.open();

    await contracts.withContracts(() => editTitle(w));
    expect(w.phase().kind).toBe('ready');
    await persistence.save();
    expect(persistence.hasSettledContracts()).toBe(true);
    // a later loader finds it loaded: no second read, and it is held still
    await contracts.withContracts(() => undefined);
    expect(w.reads()).toBe(1);
    expect(w.phase().kind).toBe('ready');
  });

  it('while the view is entered nothing is released', async () => {
    const w = await world();
    const { contracts } = w.open();

    await contracts.enter();
    await contracts.withContracts(() => undefined);
    expect(w.phase().kind).toBe('ready');
    contracts.leave();
    expect(w.phase().kind).toBe('unloaded');
  });

  /** Ready, no step of the contracts left, the part unsaved and its write parked at the disk; the view not entered. */
  async function unsettled() {
    const w = await world();
    const { contracts, persistence, store } = w.open();

    await contracts.withContracts(() => editTitle(w));
    await persistence.save();
    store.getState().undo();
    moveNode(w);
    expect(store.getState().hasUnsavedContracts).toBe(true);
    const held = w.storage.hold('writeText', (path) => isC(path));
    const saving = persistence.save();

    await held.reached;
    expect(persistence.hasSettledContracts()).toBe(false);
    expect(w.phase().kind).toBe('ready');

    return { w, contracts, held, saving };
  }

  it('unsettled: the release is armed and happens when the write settles', async () => {
    const { w, contracts, held, saving } = await unsettled();

    await contracts.withContracts(() => undefined);
    expect(w.phase().kind).toBe('ready');
    held.release();
    await saving;
    await settleAll();
    expect(w.phase().kind).toBe('unloaded');
  });

  it('control: without the loader the same settled write releases nothing', async () => {
    const { w, held, saving } = await unsettled();

    held.release();
    await saving;
    await settleAll();
    expect(w.phase().kind).toBe('ready');
  });

  it('unsettled, then the entry before the write ends: the document in the view is not released', async () => {
    const { w, contracts, held, saving } = await unsettled();

    await contracts.withContracts(() => undefined);
    await contracts.enter();
    held.release();
    await saving;
    await settleAll();
    expect(w.phase().kind).toBe('ready');
  });
});

describe('withContracts and the entry share one load; the leave cancels only the entry (С-22)', () => {
  it('an enter while the loader reads joins the same read, and the view is then entered', async () => {
    const w = await world();
    const held = w.storage.hold('readText', (path) => isC(path));
    const { contracts } = w.open();
    const kinds: string[] = [];
    const linked = contracts.withContracts((phase) => kinds.push(phase.kind));

    await held.reached;
    expect(w.phase().kind).toBe('loading');
    const entering = contracts.enter();

    held.release();
    await Promise.all([linked, entering]);
    expect(w.reads()).toBe(1);
    expect(kinds).toEqual(['ready']);
    // the entry set inView: the loader released nothing
    expect(w.phase().kind).toBe('ready');
  });

  it('a withContracts while the entry reads joins that read', async () => {
    const w = await world();
    const held = w.storage.hold('readText', (path) => isC(path));
    const { contracts } = w.open();
    const entering = contracts.enter();

    await held.reached;
    const linked = contracts.withContracts((phase) => phase.kind);

    held.release();
    await expect(linked).resolves.toBe('ready');
    await entering;
    expect(w.reads()).toBe(1);
    expect(w.phase().kind).toBe('ready');
  });

  it('a leave while the loader reads does not cancel it: run is called, then the document is released', async () => {
    const w = await world();
    const held = w.storage.hold('readText', (path) => isC(path));
    const { contracts } = w.open();
    const linked = contracts.withContracts((phase) => phase.kind);

    await held.reached;
    contracts.leave();
    expect(w.phase().kind).toBe('loading');
    held.release();
    await expect(linked).resolves.toBe('ready');
    expect(w.reads()).toBe(1);
    expect(w.phase().kind).toBe('unloaded');
  });

  it('the entry, the loader that joined it, then a leave: the load is not cancelled', async () => {
    const w = await world();
    const held = w.storage.hold('readText', (path) => isC(path));
    const { contracts } = w.open();
    const entering = contracts.enter();

    await held.reached;
    const linked = contracts.withContracts((phase) => phase.kind);

    contracts.leave();
    held.release();
    await expect(linked).resolves.toBe('ready');
    await entering;
    expect(w.reads()).toBe(1);
    expect(w.phase().kind).toBe('unloaded');
  });

  it('control: the leave cancels the load that only the entry made', async () => {
    const w = await world();
    const held = w.storage.hold('readText', (path) => isC(path));
    const { contracts } = w.open();
    const entering = contracts.enter();

    await held.reached;
    contracts.leave();
    expect(w.phase().kind).toBe('unloaded');
    held.release();
    await entering;
    await settleAll();
    expect(w.phase().kind).toBe('unloaded');
  });

  it('two loaders on one read: both run, the document is released once, after the last', async () => {
    const w = await world();
    const held = w.storage.hold('readText', (path) => isC(path));
    const { contracts } = w.open();
    const seen: string[] = [];
    const first = contracts.withContracts((phase) => seen.push(`1:${phase.kind}`));

    await held.reached;
    const second = contracts.withContracts((phase) => seen.push(`2:${phase.kind}`));

    held.release();
    await Promise.all([first, second]);
    expect(seen).toEqual(['1:ready', '2:ready']);
    expect(w.reads()).toBe(1);
    expect(w.phase().kind).toBe('unloaded');
  });
});

describe('withContracts: no result', () => {
  it('a session that went away while it read: run is not called, null; the old store is untouched', async () => {
    const w = await world({ second: true });
    const held = w.storage.hold('readText', (path) => isC(path));
    const old = w.open();
    const run = vi.fn();
    const linked = old.contracts.withContracts(run);

    await held.reached;
    w.session.select(w.betaId);
    await settleAll();
    expect(w.open().key).not.toBe(old.key);
    held.release();
    await expect(linked).resolves.toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(old.store.getState().contracts.kind).toBe('loading');
    expect(w.phase().kind).toBe('unloaded');
  });

  it('a stale handle starts nothing: null and no read', async () => {
    const w = await world({ second: true });
    const old = w.open();

    w.session.select(w.betaId);
    await settleAll();
    const run = vi.fn();

    await expect(old.contracts.withContracts(run)).resolves.toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(w.reads()).toBe(0);
  });

  it('a "Start over" that is writing: null, no second read', async () => {
    const w = await world({ c: '{ not json' });

    await w.open().contracts.enter();
    expect(w.phase().kind).toBe('blocked');
    const reads = w.reads();
    const held = w.storage.hold('writeText', (path) => isC(path));
    const starting = w.open().contracts.startOver();

    await held.reached;
    const run = vi.fn();

    await expect(w.open().contracts.withContracts(run)).resolves.toBeNull();
    expect(run).not.toHaveBeenCalled();
    held.release();
    await starting;
    expect(w.reads()).toBe(reads);
  });
});
