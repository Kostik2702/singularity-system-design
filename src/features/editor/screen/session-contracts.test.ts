import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsCorruptReason } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/projects/project';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { StorageError } from '@/storage/errors';
import { serializeContracts } from '@/storage/serialization';
import {
  contractsFileOf,
  createProject,
  createSchema,
  loadContracts,
  saveSchema,
} from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { makeOldDate } from '@/storage/testing/clock';
import { nextTask } from '@/storage/testing/tasks';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { ProjectOpError } from './errors';
import { createProjectSession } from './project-session';

afterEach(() => vi.restoreAllMocks());

/** `e1` carries one contract and `e2` two (the index); `e3` none. */
function docOf(schemaId: string, edges?: Record<string, unknown[]>): ContractsFile {
  return {
    formatVersion: 1,
    schemaId,
    edges: edges ?? {
      e1: [createHttpEntry('c1')],
      e2: [createHttpEntry('c2'), createHttpEntry('c3')],
    },
  } as ContractsFile;
}

interface Options {
  autosave?: boolean;
  /** `contractCount` per edge in the file of the schema. Default: e1 = 1, e2 = 2. */
  index?: Record<string, number>;
  /** What lies at the contracts path before the session starts: a document, a raw text, or nothing. */
  contracts?:
    ContractsFile | string | null | ((ids: { alpha: string; beta: string }) => ContractsFile);
  /** The owner of the contracts file (an id the project does not know) — a leftover. */
  hasSecond?: boolean;
  /** `project.json` lists Beta with the file of the contracts of Alpha, so the path is already taken. */
  hasConflict?: boolean;
}

/** The index of an edge: a count of 0 is no key. */
function counted(count: number | undefined) {
  return count === undefined || count === 0 ? {} : { contractCount: count };
}

interface BetaListing {
  storage: ScriptedStorage;
  project: Project;
  betaId: string;
}

async function listBetaOnFileOfAlpha({ storage, project, betaId }: BetaListing): Promise<Project> {
  const entries = project.manifest.schemas.map((entry) =>
    entry.id === betaId
      ? { ...entry, file: contractsFileOf(project.manifest.schemas[0]!.file) }
      : entry,
  );
  const listed = { ...project, manifest: { ...project.manifest, schemas: entries } };

  await storage.writeText(
    storage.join(listed.dir, 'project.json'),
    JSON.stringify(listed.manifest),
  );

  return listed;
}

interface GivenContracts {
  storage: ScriptedStorage;
  contractsPath: string;
  given: Options['contracts'];
  alphaId: string;
  betaId: string;
}

/** Without a given file the contracts of Alpha are written; `null` writes none. */
async function writeGivenContracts(planted: GivenContracts) {
  const { storage, contractsPath, alphaId, betaId } = planted;
  const given = planted.given === undefined ? docOf(alphaId) : planted.given;
  const contractsFile =
    typeof given === 'function' ? given({ alpha: alphaId, beta: betaId }) : given;

  if (contractsFile !== null) {
    await storage.writeText(
      contractsPath,
      typeof contractsFile === 'string' ? contractsFile : serializeContracts(contractsFile),
    );
  }
}

async function createWorld(options: Options = {}) {
  const {
    autosave = false,
    index = { e1: 1, e2: 2 },
    hasSecond = false,
    hasConflict = false,
  } = options;
  const storage = new ScriptedStorage(new MemoryStorage());
  let project: Project = unwrap(
    await createProject(storage, { root: '/p', name: 'Chat' }, { now: makeOldDate }),
  );
  const first = unwrap(
    await createSchema({ adapter: storage, project }, 'Alpha', { now: makeOldDate }),
  );

  project = first.project;
  const alphaId = first.schema.id;
  let betaId = '';

  if (hasSecond || hasConflict) {
    const next = unwrap(
      await createSchema({ adapter: storage, project }, 'Beta', { now: makeOldDate }),
    );

    project = next.project;
    betaId = next.schema.id;
  }

  const schema: SchemaFile = blankSchema({
    id: alphaId,
    name: 'Alpha',
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
      { id: 'c', type: 'db', name: 'C' },
    ],
    edges: [
      { id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' }, ...counted(index.e1) },
      { id: 'e2', type: 'http', from: { node: 'b' }, to: { node: 'c' }, ...counted(index.e2) },
      { id: 'e3', type: 'http', from: { node: 'a' }, to: { node: 'c' } },
    ],
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, c: { x: 200, y: 0 } },
      edges: { e1: { waypoints: [] }, e2: { waypoints: [] }, e3: { waypoints: [] } },
    },
  });

  project = unwrap(await saveSchema({ adapter: storage, project }, schema, { now: makeOldDate }));

  if (hasConflict) {
    project = await listBetaOnFileOfAlpha({ storage, project, betaId });
  }

  const contractsPath = storage.join(
    project.dir,
    contractsFileOf(project.manifest.schemas[0]!.file),
  );

  await writeGivenContracts({ storage, contractsPath, given: options.contracts, alphaId, betaId });

  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => autosave,
    onLeave,
  });

  session.start();
  await nextTask();
  const open = () => session.getSnapshot().session!;
  // What the test arranged is not what the session did
  const mark = storage.log.length;
  const calls = (op: string, suffix: string) =>
    storage.log.slice(mark).filter((call) => call.op === op && call.path.endsWith(suffix));
  const fileNames = async () =>
    (await storage.list(storage.join(project.dir, 'schemas'))).map((entry) => entry.name);

  return {
    storage,
    session,
    project,
    onLeave,
    alphaId,
    betaId,
    contractsPath,
    open,
    phase: () => open().store.getState().contracts,
    calls,
    fileNames,
    /** The text at the contracts path now. */
    onDisk: () => storage.readText(contractsPath),
  };
}

type World = Awaited<ReturnType<typeof createWorld>>;

function editTitle(world: World, value: string) {
  return world
    .open()
    .store.getState()
    .dispatch({
      type: 'setContractValue',
      edgeId: 'e1',
      contractId: 'c1',
      path: ['title'],
      value,
    });
}

function moveNode(world: World) {
  return world
    .open()
    .store.getState()
    .dispatch({
      type: 'moveNodes',
      moves: [{ id: 'a', x: 5, y: 5 }],
    });
}

describe('a session that does not enter the contracts (NFR-23)', () => {
  it('moving nodes, deleting and undoing an edge with contracts and saving touch no *.contracts.json', async () => {
    const world = await createWorld({ autosave: true });
    const mark = world.storage.log.length;
    const { store, persistence } = world.open();

    moveNode(world);
    store.getState().dispatch({ type: 'removeEdges', ids: ['e1'] });
    store.getState().undo();
    store.getState().dispatch({ type: 'removeEdges', ids: ['e2'] });
    await persistence.save();
    await world.session.unsavedWork.flush();
    const log = world.storage.log.slice(mark);

    // Control: the log does see the schema file written, so the filter is not looking at nothing
    expect(log.some((call) => call.op === 'writeText' && call.path.endsWith('/alpha.json'))).toBe(
      true,
    );
    expect(log.filter((call) => call.path.includes('.contracts.'))).toEqual([]);
    expect(world.phase().kind).toBe('unloaded');
  });

  it('control: entering is what reads the file', async () => {
    const world = await createWorld();

    await world.open().contracts.enter();
    expect(world.calls('readText', '.contracts.json')).toHaveLength(1);
  });
});

describe('enter and leave', () => {
  it('enter when ready reads nothing', async () => {
    const world = await createWorld();
    const { contracts } = world.open();

    await contracts.enter();
    expect(world.phase().kind).toBe('ready');
    await contracts.enter();
    expect(world.calls('readText', '.contracts.json')).toHaveLength(1);
  });

  it('two enters while loading are one read and one promise', async () => {
    const world = await createWorld();
    const held = world.storage.hold('readText', (path) => path.endsWith('.contracts.json'));
    const { contracts } = world.open();
    const first = contracts.enter();
    const second = contracts.enter();

    await held.reached;
    expect(world.phase().kind).toBe('loading');
    held.release();
    await Promise.all([first, second]);
    expect(first).toBe(second);
    expect(world.calls('readText', '.contracts.json')).toHaveLength(1);
    expect(world.phase().kind).toBe('ready');
  });

  it('leave while loading: phase unloaded, the late result never reaches the store (С-22)', async () => {
    const world = await createWorld();
    const held = world.storage.hold('readText', (path) => path.endsWith('.contracts.json'));
    const { contracts, store } = world.open();
    const entering = contracts.enter();

    await held.reached;
    contracts.leave();
    expect(world.phase().kind).toBe('unloaded');
    held.release();
    await entering;
    await nextTask();
    expect(world.phase().kind).toBe('unloaded');
    // A new entry starts a new read
    await contracts.enter();
    expect(world.calls('readText', '.contracts.json')).toHaveLength(2);
    expect(store.getState().contracts.kind).toBe('ready');
  });

  it('the result of a session that went away is dropped (С-16)', async () => {
    const world = await createWorld({ hasSecond: true });
    const held = world.storage.hold('readText', (path) => path.endsWith('.contracts.json'));
    const old = world.open();
    const entering = old.contracts.enter();

    await held.reached;
    world.session.select(world.betaId);
    await nextTask();
    expect(world.open().key).not.toBe(old.key);
    held.release();
    await entering;
    await nextTask();
    expect(old.store.getState().contracts.kind).toBe('loading');
    expect(world.phase().kind).toBe('unloaded');
    // A stale handle starts nothing
    const reads = world.calls('readText', '.contracts.json').length;

    await old.contracts.enter();
    expect(world.calls('readText', '.contracts.json')).toHaveLength(reads);
  });

  it('the late result of a cancelled load does not change the base of the write (С-22)', async () => {
    const world = await createWorld({ contracts: null, index: { e1: 0, e2: 0 } });
    const held = world.storage.hold('readText', (path) => path.endsWith('.contracts.json'));
    const { contracts, persistence, store } = world.open();
    const first = contracts.enter();

    await held.reached;
    contracts.leave();
    // The second entry finds no file: the base is `absent`
    await contracts.enter();
    // A file appears; the first read, which is still parked, will see it as the file of this schema
    const planted = serializeContracts(docOf(world.alphaId, { e3: [createHttpEntry('z')] }));

    await world.storage.writeText(world.contractsPath, planted);
    held.release();
    await first;
    await nextTask();
    store
      .getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry('n1') as never });
    await persistence.save();
    // The base is still `absent`: the file that appeared is copied before it is replaced
    const copies = (await world.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    expect(
      await world.storage.readText(world.storage.join(world.project.dir, 'schemas', copies[0]!)),
    ).toBe(planted);
  });

  it('leave when ready without edits releases the document', async () => {
    const world = await createWorld();
    const { contracts } = world.open();

    await contracts.enter();
    contracts.leave();
    expect(world.phase().kind).toBe('unloaded');
  });

  it('leave keeps the document with a step of the contracts, saved or not', async () => {
    const world = await createWorld();
    const { contracts, persistence } = world.open();

    await contracts.enter();
    expect(editTitle(world, 'T')).toEqual({ ok: true });
    contracts.leave();
    expect(world.phase().kind).toBe('ready');
    await persistence.save();
    expect(persistence.hasSettledContracts()).toBe(true);
    contracts.leave();
    // Saved, but the step can still be undone from the schema view: held
    expect(world.phase().kind).toBe('ready');
  });

  it('leave keeps the document while its write runs, although the store would release it (F1 of SSD-512)', async () => {
    const world = await createWorld();
    const original = await world.onDisk();
    const { contracts, persistence, store } = world.open();

    await contracts.enter();
    editTitle(world, 'T');
    const held = world.storage.hold('writeText', (path) => path.endsWith('.contracts.json'));
    const saving = persistence.save();

    await held.reached;
    // Back to the saved state during the write, then a step of the schema cuts the redo: no step of the
    // contracts is left and the part is clean for the store, while the disk is about to hold the edit
    store.getState().undo();
    moveNode(world);
    expect(persistence.hasSettledContracts()).toBe(false);
    contracts.leave();
    expect(world.phase().kind).toBe('ready');
    held.release();
    await saving;
    await persistence.save();
    expect(persistence.hasSettledContracts()).toBe(true);
    // The disk was brought back to what the memory holds
    expect(JSON.parse(await world.onDisk())).toEqual(JSON.parse(original));
    contracts.leave();
    expect(world.phase().kind).toBe('unloaded');
  });
});

describe('the release after a write that the leave found running (NFR-22b, SSD-530)', () => {
  /**
   * The document is `ready`, no step of the contracts is left (the store would release it), and the part is
   * unsaved: the edit was saved, undone, and a step of the schema cut the redo. The write of the undone
   * state is parked at the disk.
   */
  async function writing(options: Options = {}) {
    const world = await createWorld(options);
    const original = await world.onDisk();
    const { contracts, persistence, store } = world.open();

    await contracts.enter();
    editTitle(world, 'T');
    await persistence.save();
    store.getState().undo();
    moveNode(world);
    expect(store.getState().hasUnsavedContracts).toBe(true);
    const held = world.storage.hold('writeText', (path) => path.endsWith('.contracts.json'));
    const saving = persistence.save();

    await held.reached;
    expect(persistence.hasSettledContracts()).toBe(false);

    return { world, original, contracts, persistence, store, held, saving };
  }

  it('the leave during the write, then its success: the document is released without another leave', async () => {
    const { world, original, contracts, held, saving } = await writing();

    contracts.leave();
    expect(world.phase().kind).toBe('ready');
    held.release();
    await saving;
    await nextTask();
    expect(world.phase().kind).toBe('unloaded');
    expect(JSON.parse(await world.onDisk())).toEqual(JSON.parse(original));
  });

  it('a change of the schema while the write runs does not cancel the release', async () => {
    const { world, contracts, store, held, saving } = await writing();

    contracts.leave();
    store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'b', x: 9, y: 9 }] });
    await nextTask();
    expect(world.phase().kind).toBe('ready');
    held.release();
    await saving;
    await nextTask();
    expect(world.phase().kind).toBe('unloaded');
  });

  it('what is released is on disk: the read for the export sees it', async () => {
    const { world, original, contracts, held, saving } = await writing();

    contracts.leave();
    held.release();
    await saving;
    await nextTask();
    expect(world.phase().kind).toBe('unloaded');
    expect(await contracts.readForExport()).toEqual({ ok: true, value: JSON.parse(original) });
  });

  it('control: the write that ends while the user is in the view releases nothing', async () => {
    const { world, held, saving } = await writing();

    held.release();
    await saving;
    await nextTask();
    expect(world.phase().kind).toBe('ready');
  });

  it('the entry before the end of the write: the document is not released, nor re-read', async () => {
    const { world, contracts, held, saving } = await writing();
    const reads = world.calls('readText', '.contracts.json').length;

    contracts.leave();
    await contracts.enter();
    held.release();
    await saving;
    await nextTask();
    expect(world.phase().kind).toBe('ready');
    expect(world.calls('readText', '.contracts.json')).toHaveLength(reads);
    // The next leave finds the part settled: the ordinary release
    contracts.leave();
    expect(world.phase().kind).toBe('unloaded');
  });

  it('the write fails: the document stays with its edits; the repeat that succeeds releases it', async () => {
    const { world, original, contracts, persistence, store, held, saving } = await writing();

    contracts.leave();
    held.fail();
    await saving.catch(() => undefined);
    await nextTask();
    expect(world.phase().kind).toBe('ready');
    expect(store.getState().hasUnsavedContracts).toBe(true);
    expect(persistence.hasSettledContracts()).toBe(false);
    await persistence.save();
    await nextTask();
    expect(world.phase().kind).toBe('unloaded');
    expect(JSON.parse(await world.onDisk())).toEqual(JSON.parse(original));
  });

  it('a step of the contracts that is left: the store holds the document, as at an ordinary leave', async () => {
    const world = await createWorld();
    const { contracts, persistence } = world.open();

    await contracts.enter();
    editTitle(world, 'T');
    const held = world.storage.hold('writeText', (path) => path.endsWith('.contracts.json'));
    const saving = persistence.save();

    await held.reached;
    contracts.leave();
    held.release();
    await saving;
    await nextTask();
    expect(persistence.hasSettledContracts()).toBe(true);
    expect(world.phase().kind).toBe('ready');
  });

  it('an edit made after the leave, before the end of the write: kept, and written by the next write', async () => {
    const { world, contracts, persistence, held, saving } = await writing();

    contracts.leave();
    // From the schema view: the contracts part changes again, and this change is a step the store keeps
    editTitle(world, 'U');
    held.release();
    await saving;
    await nextTask();
    expect(world.phase().kind).toBe('ready');
    await persistence.save();
    await nextTask();
    expect(persistence.hasSettledContracts()).toBe(true);
    expect(world.phase().kind).toBe('ready');
    expect(JSON.parse(await world.onDisk()).edges.e1[0].title).toBe('U');
  });

  it('a session that went away while the release was armed: what settles in its store is not released (С-16)', async () => {
    const world = await createWorld({ hasSecond: true });
    const { contracts, persistence, store } = world.open();

    await contracts.enter();
    editTitle(world, 'T');
    await persistence.save();
    store.getState().undo();
    moveNode(world);
    // Unsaved and without a step of the contracts: the leave arms the release
    contracts.leave();
    expect(world.phase().kind).toBe('ready');
    const old = world.open();

    world.session.select(world.betaId);
    world.session.answerLeave('discard');
    await nextTask();
    // Control: the other schema is the open one
    expect(world.open().key).not.toBe(old.key);
    store.getState().markSaved('contracts');
    await nextTask();
    expect(persistence.hasSettledContracts()).toBe(true);
    expect(old.store.getState().contracts.kind).toBe('ready');
  });

  /** Counts what `store.subscribe` hands out and what is given back. */
  const countSubscriptions = (store: ReturnType<World['open']>['store']) => {
    const counts = { made: 0, off: 0 };
    const real = store.subscribe.bind(store);

    vi.spyOn(store, 'subscribe').mockImplementation((listener) => {
      counts.made += 1;
      const unsubscribe = real(listener);

      return () => {
        counts.off += 1;
        unsubscribe();
      };
    });

    return counts;
  };

  it('a double leave during the write subscribes once, and the subscription is gone after the release', async () => {
    const { world, contracts, store, held, saving } = await writing();
    const counts = countSubscriptions(store);

    contracts.leave();
    contracts.leave();
    expect(counts.made).toBe(1);
    held.release();
    await saving;
    await nextTask();
    expect(world.phase().kind).toBe('unloaded');
    expect(counts.off).toBe(counts.made);
  });

  it('the entry in the same task as the settling write: the document in the view is not released', async () => {
    const { world, contracts, store, held, saving } = await writing();

    contracts.leave();
    let hasEntered = false;

    // Subscribed AFTER the arming listener: that one has queued its microtask when this one enters
    store.subscribe((state, previous) => {
      if (!hasEntered && previous.hasUnsavedContracts && !state.hasUnsavedContracts) {
        hasEntered = true;
        void contracts.enter();
      }
    });

    held.release();
    await saving;
    await nextTask();
    expect(hasEntered).toBe(true);
    expect(world.phase().kind).toBe('ready');
  });

  it('a session that went away while armed: the next notification of its store removes the subscription', async () => {
    const world = await createWorld({ hasSecond: true });
    const { contracts, persistence, store } = world.open();

    await contracts.enter();
    editTitle(world, 'T');
    await persistence.save();
    store.getState().undo();
    moveNode(world);
    const counts = countSubscriptions(store);

    contracts.leave();
    expect(counts.made).toBe(1);
    const old = world.open();

    world.session.select(world.betaId);
    world.session.answerLeave('discard');
    await nextTask();
    expect(world.open().key).not.toBe(old.key);
    old.store.getState().markSaved('contracts');
    await nextTask();
    expect(old.store.getState().contracts.kind).toBe('ready');
    expect(counts.off).toBe(counts.made);
  });
});

describe('the reasons of a block (3.2.9, К-17)', () => {
  const expectNoWrite = (world: World) =>
    expect(world.calls('writeText', '.contracts.json')).toEqual([]);

  it('conflict: the path is the file of another schema; its id is the owner', async () => {
    const world = await createWorld({ hasConflict: true, contracts: null });

    await world.open().contracts.enter();
    expect(world.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'conflict', path: world.contractsPath, ownerId: world.betaId },
    });
    expectNoWrite(world);
  });

  it('corrupt: the first error of the format is the reason', async () => {
    const world = await createWorld({ contracts: 'not json' });

    await world.open().contracts.enter();
    const phase = world.phase();

    expect(phase.kind).toBe('blocked');

    if (phase.kind !== 'blocked') {
      return;
    }

    expect(phase.block).toMatchObject({ code: 'corrupt', path: world.contractsPath });
    const reason: ContractsCorruptReason = { kind: 'json', line: 1 };

    expect(phase.block).toMatchObject({ reason });
    expectNoWrite(world);
  });

  it('newer_version', async () => {
    const world = await createWorld({
      contracts: JSON.stringify({ ...docOf('x'), formatVersion: 99 }),
    });

    await world.open().contracts.enter();
    expect(world.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'newer_version', path: world.contractsPath },
    });
    expectNoWrite(world);
  });

  it('io: a failed read', async () => {
    const world = await createWorld();

    world.storage.failOn('readText', { match: (path) => path.endsWith('.contracts.json') });
    await world.open().contracts.enter();
    expect(world.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'io', path: world.contractsPath },
    });
    expectNoWrite(world);
  });

  it('foreign: the file of another live schema', async () => {
    const world = await createWorld({ hasSecond: true, contracts: ({ beta }) => docOf(beta) });

    await world.open().contracts.enter();
    expect(world.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'foreign', path: world.contractsPath, ownerId: world.betaId },
    });
    expectNoWrite(world);
  });

  it('missing: no file while the index promises contracts (С-07)', async () => {
    const world = await createWorld({ contracts: null });

    await world.open().contracts.enter();
    expect(world.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'missing', path: world.contractsPath, expected: 3 },
    });
    expectNoWrite(world);
  });

  it('retry reads again and gets ready once the file is back', async () => {
    const world = await createWorld({ contracts: 'not json' });
    const { contracts } = world.open();

    await contracts.enter();
    expect(world.phase().kind).toBe('blocked');
    await world.storage.writeText(world.contractsPath, serializeContracts(docOf(world.alphaId)));
    await contracts.retry();
    expect(world.phase().kind).toBe('ready');
    expect(world.calls('readText', '.contracts.json')).toHaveLength(2);
  });
});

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

  it('a file of another schema: the same message with the path of the copy (С-21)', async () => {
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

  it('the file the block told about is another by now: refused, nothing written (SSD-829)', async () => {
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

  it('for "not found" with a file that appeared: the copy is made and the frame is told once (С-21)', async () => {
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

  it('only the stamp failed: the disk is changed, so it is done by the disk: ready, empty, the copy named, the next edit makes no copy (R1-2)', async () => {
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

  it('only the stamp failed on "not found" with a file that appeared: the copy is named and the frame is told (R1-2, С-21)', async () => {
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

  it('the empty file failed after the copy: null and the phase stays blocked (R1-2)', async () => {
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

  it('the empty file failed after the copy twice, then passed: one copy, the one the caller gets (SSD-597)', async () => {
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

  it('the file changed between the failed start and the repeat: a copy of the new bytes too (SSD-597)', async () => {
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

describe('the first write of the contracts (С-21)', () => {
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

  it('base leftover: the file of the other schema goes to a copy, the path is told (SSD-804)', async () => {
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
    // The manifest is written first by the schema part (the index changed), then by the stamp of C: fail the second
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

  /** Fails the stamp of C (the second write of `project.json`: the first is the index of the schema part). */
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

  it('a file appeared and only the stamp failed: the copy is told at once and the repeat keeps it, no second copy (R1-2)', async () => {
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

  it('the stamp error names the folder, not project.json: C still counts as written, the repeat makes no copy (R1-2)', async () => {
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

  it('the file failed after the copy twice, then passed: one copy, named once the write passes (SSD-597)', async () => {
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

  it('the file changed between the failed write and the repeat: a copy of the new bytes too, the notice names the last (SSD-597)', async () => {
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

  it('a failed copy: C is not written, the error is the error of the write, the edit stays in memory', async () => {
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

describe('both parts at leaving and closing (С-15)', () => {
  it('unsavedWork and the question see an unsaved contracts part alone', async () => {
    const world = await createWorld();

    await world.open().contracts.enter();
    editTitle(world, 'T');
    expect(world.open().store.getState().hasUnsavedSchema).toBe(false);
    expect(world.session.unsavedWork.hasUnsavedChanges()).toBe(true);
    world.session.leave();
    expect(world.session.getSnapshot().leaveQuestion).not.toBeNull();
    expect(world.onLeave).not.toHaveBeenCalled();
  });

  it('"Save" writes the contracts part, then leaves', async () => {
    const world = await createWorld();

    await world.open().contracts.enter();
    const stamped = world.session.getSnapshot().project.manifest.schemas[0]!.updatedAt;

    editTitle(world, 'Saved title');
    world.session.leave();
    world.session.answerLeave('save');
    await nextTask();
    expect(world.onLeave).toHaveBeenCalledTimes(1);
    expect(JSON.parse(await world.onDisk()).edges.e1[0].title).toBe('Saved title');
    // The write went through the queue of the project: the stamp of `project.json` is its value now
    expect(world.session.getSnapshot().project.manifest.schemas[0]!.updatedAt).not.toBe(stamped);
  });

  it('"Don\'t save" drops both parts: nothing is written, nothing counts as unsaved', async () => {
    const world = await createWorld();
    const before = await world.onDisk();

    await world.open().contracts.enter();
    editTitle(world, 'T');
    moveNode(world);
    const schemaWrites = world.calls('writeText', '/alpha.json').length;

    world.session.leave();
    world.session.answerLeave('discard');
    await nextTask();
    await world.session.unsavedWork.flush();
    expect(world.onLeave).toHaveBeenCalledTimes(1);
    expect(await world.onDisk()).toBe(before);
    expect(world.calls('writeText', '/alpha.json')).toHaveLength(schemaWrites);
    expect(world.session.unsavedWork.hasUnsavedChanges()).toBe(false);
  });

  it('the close of the window writes the contracts with autosave on', async () => {
    const world = await createWorld({ autosave: true });

    await world.open().contracts.enter();
    editTitle(world, 'Closed');
    await world.session.unsavedWork.flush();
    expect(world.session.unsavedWork.hasUnsavedChanges()).toBe(false);
    expect(JSON.parse(await world.onDisk()).edges.e1[0].title).toBe('Closed');
  });

  it('dispose writes the contracts part as well (the final flush of the session)', async () => {
    const world = await createWorld({ autosave: true });

    await world.open().contracts.enter();
    editTitle(world, 'Disposed');
    world.session.dispose();
    await nextTask();
    expect(JSON.parse(await world.onDisk()).edges.e1[0].title).toBe('Disposed');
  });
});

describe('entering right after Ctrl+S while S is written (К-08)', () => {
  it('no "Unsaved" and no second write of S', async () => {
    // The document holds two contracts for e1 while the index says one: the load changes the index of the schema
    const world = await createWorld({
      contracts: ({ alpha }) =>
        docOf(alpha, {
          e1: [createHttpEntry('c1'), createHttpEntry('c9')],
          e2: [createHttpEntry('c2'), createHttpEntry('c3')],
        }),
    });
    const { persistence, contracts, store } = world.open();

    moveNode(world);
    const held = world.storage.hold('writeText', (path) => path.endsWith('/alpha.json'));
    const saving = persistence.save();

    await held.reached;
    const entering = contracts.enter();

    await nextTask();
    held.release();
    await Promise.all([saving, entering]);
    expect(store.getState().contracts.kind).toBe('ready');
    expect(store.getState().schema.edges[0]!.contractCount).toBe(2);
    expect(persistence.status).toBe('saved');
    expect(persistence.hasUnsavedChanges()).toBe(false);
    expect(world.session.unsavedWork.hasUnsavedChanges()).toBe(false);
    await persistence.save();
    expect(world.calls('writeText', '/alpha.json')).toHaveLength(1);
    expect(world.calls('writeText', '.contracts.json')).toEqual([]);
  });
});

describe('readForExport', () => {
  it('ready: the document of the store, with its unsaved edits, no read', async () => {
    const world = await createWorld();
    const { contracts } = world.open();

    await contracts.enter();
    editTitle(world, 'Draft');
    const reads = world.calls('readText', '.contracts.json').length;
    const result = await contracts.readForExport();

    expect(result.ok && result.value).toBe((world.phase() as { doc: ContractsFile }).doc);
    expect(world.calls('readText', '.contracts.json')).toHaveLength(reads);
  });

  it('not loaded: reads around the store and leaves the phase alone', async () => {
    const world = await createWorld();
    const result = await world.open().contracts.readForExport();

    expect(result).toEqual({ ok: true, value: docOf(world.alphaId) });
    expect(world.phase().kind).toBe('unloaded');
  });

  it('no file and no promise: null; no file while the index promises: not_found with the path', async () => {
    const none = await createWorld({ contracts: null, index: { e1: 0, e2: 0 } });

    expect(await none.open().contracts.readForExport()).toEqual({ ok: true, value: null });
    const promised = await createWorld({ contracts: null });

    expect(await promised.open().contracts.readForExport()).toEqual({
      ok: false,
      error: { code: 'not_found', path: promised.contractsPath },
    });
  });

  it('the blocking outcomes are errors with the path', async () => {
    const corrupt = await createWorld({ contracts: 'not json' });
    const bad = await corrupt.open().contracts.readForExport();

    expect(!bad.ok && bad.error).toMatchObject({ code: 'corrupt', path: corrupt.contractsPath });
    const newer = await createWorld({
      contracts: JSON.stringify({ ...docOf('x'), formatVersion: 99 }),
    });
    const tooNew = await newer.open().contracts.readForExport();

    expect(!tooNew.ok && tooNew.error).toMatchObject({
      code: 'newer_version',
      path: newer.contractsPath,
    });
    const taken = await createWorld({ hasConflict: true, contracts: null });
    const conflict = await taken.open().contracts.readForExport();

    expect(!conflict.ok && conflict.error).toMatchObject({
      code: 'contracts_path_conflict',
      path: taken.contractsPath,
    });
    const foreign = await createWorld({ hasSecond: true, contracts: ({ beta }) => docOf(beta) });
    const other = await foreign.open().contracts.readForExport();

    expect(!other.ok && other.error).toMatchObject({
      code: 'schema_mismatch',
      path: foreign.contractsPath,
      schemaId: foreign.betaId,
    });
  });
});

describe('the fixture', () => {
  it('control: the file the tests plant is a document of this schema for `loadContracts`', async () => {
    const world = await createWorld();
    const loaded = unwrap(
      await loadContracts({ adapter: world.storage, project: world.project }, world.alphaId),
    );

    expect(loaded.kind).toBe('ours');
  });
});

describe('the base `ours` remembers its file (SSD-789)', () => {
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

describe('after a refusal the file is read before every write until one passes (G-39)', () => {
  const entered = async () => {
    const world = await createWorld({ hasSecond: true });

    await world.open().contracts.enter();
    const theirs = serializeContracts(docOf(world.betaId));
    const manifest = world.storage.join(world.project.dir, 'project.json');

    return { world, theirs, manifest };
  };

  /** Runs `act` right after each of the next `times` writes of the contracts of Alpha. */
  const afterWrites = (world: World, times: number, act: () => Promise<void>) => {
    const real = world.storage.writeText.bind(world.storage);
    let left = times;

    world.storage.writeText = async (path, text) => {
      await real(path, text);

      if (path === world.contractsPath && left > 0) {
        left -= 1;
        await act();
      }
    };
  };

  const dropEntry = async (world: World, manifest: string) => {
    const raw = JSON.parse(await world.storage.readText(manifest)) as { schemas: { id: string }[] };

    raw.schemas = raw.schemas.filter((entry) => entry.id !== world.alphaId);
    await world.storage.inner.writeText(manifest, JSON.stringify(raw));
  };

  const contractsReads = (world: World, from: number) =>
    world.storage.log
      .slice(from)
      .filter((call) => call.path === world.contractsPath && call.op.startsWith('read')).length;

  it('schema_mismatch: the next save does not write over the file either', async () => {
    const { world, theirs, manifest } = await entered();
    const { persistence } = world.open();

    afterWrites(world, 1, async () => {
      await dropEntry(world, manifest);
      await world.storage.inner.writeText(world.contractsPath, theirs);
    });

    editTitle(world, 'New');
    await persistence.save();
    expect(persistence.lastError).toMatchObject({ projectError: { code: 'schema_mismatch' } });

    await persistence.save();
    expect(persistence.lastError).toMatchObject({ projectError: { code: 'schema_mismatch' } });
    expect(await world.onDisk()).toBe(theirs);

    // The file is taken away: the write passes, and after it nothing is read any more
    await world.storage.remove(world.contractsPath);
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    const mark = world.storage.log.length;

    editTitle(world, 'Newer');
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect(contractsReads(world, mark)).toBe(0);
  });

  it('io on project.json with nothing written: what appeared meanwhile is read, not written over', async () => {
    const { world, theirs, manifest } = await entered();
    const { persistence } = world.open();

    afterWrites(world, 2, async () => {
      await dropEntry(world, manifest);
      await world.storage.inner.remove(world.contractsPath);
    });

    editTitle(world, 'New');
    await persistence.save();
    expect(persistence.lastError).toMatchObject({
      projectError: { code: 'io', path: manifest },
      hasWrittenContracts: false,
    });

    await world.storage.inner.writeText(world.contractsPath, theirs);
    await persistence.save();
    expect(persistence.lastError).toMatchObject({ projectError: { code: 'schema_mismatch' } });
    expect(await world.onDisk()).toBe(theirs);
  });

  it('newer_version on the repeat: the next save does not write over the newer file', async () => {
    const { world, manifest } = await entered();
    const { persistence } = world.open();
    const newer = JSON.stringify({ formatVersion: 99, schemaId: 'sch_gone', edges: {} });

    afterWrites(world, 1, async () => {
      await dropEntry(world, manifest);
      await world.storage.inner.writeText(world.contractsPath, newer);
    });

    editTitle(world, 'New');
    await persistence.save();
    expect(persistence.lastError).toMatchObject({ projectError: { code: 'newer_version' } });

    await persistence.save();

    expect(persistence.lastError).toMatchObject({ projectError: { code: 'newer_version' } });
    expect(await world.onDisk()).toBe(newer);
  });

  /** The read of `project.json` that stamps the write passes, the first one of the repeat fails. */
  const failReadOfRepeat = (world: World, manifest: string) => {
    const real = world.storage.readText.bind(world.storage);
    let reads = 0;

    world.storage.readText = (path) =>
      path === manifest && ++reads === 2
        ? Promise.reject(new StorageError('io', 'Injected readText failure', { path }))
        : real(path);
  };

  it.each([
    ['another schema of the project', true],
    ['a schema that is not in the project', false],
  ])(
    'project.json not read on the repeat, the file of %s at the path: not lost',
    async (_title, isLive) => {
      const { world, manifest } = await entered();
      const { persistence } = world.open();
      const other = serializeContracts(docOf(isLive ? world.betaId : 'sch_gone'));

      afterWrites(world, 1, async () => {
        await dropEntry(world, manifest);
        await world.storage.inner.writeText(world.contractsPath, other);
        failReadOfRepeat(world, manifest);
      });

      editTitle(world, 'New');
      await persistence.save();
      expect(persistence.lastError).toMatchObject({
        projectError: { code: 'manifest_unreadable' },
      });

      await persistence.save();

      // The bytes are still there: at their place, or in the copy made before the write
      const names = (await world.fileNames()).filter(
        (name) => name === 'alpha.contracts.json' || name.endsWith('.bak.json'),
      );
      const texts = await Promise.all(
        names.map((name) =>
          world.storage.readText(world.storage.join(world.project.dir, 'schemas', name)),
        ),
      );

      expect(texts).toContain(other);

      if (isLive) {
        expect(await world.onDisk()).toBe(other);
      }
    },
  );

  it('no space on the repeat: the next save reads the file before it writes', async () => {
    const { world, manifest } = await entered();
    const { persistence } = world.open();

    afterWrites(world, 1, async () => {
      await dropEntry(world, manifest);
      await world.storage.inner.remove(world.contractsPath);
      world.storage.failOn('writeText', { match: world.contractsPath });
    });

    editTitle(world, 'New');
    await persistence.save();
    expect(persistence.lastError).toMatchObject({
      projectError: { code: 'io', path: world.contractsPath },
    });

    const mark = world.storage.log.length;

    await persistence.save();

    expect(persistence.lastError).toBeNull();
    expect(
      world.storage.log.slice(mark).find((call) => call.path === world.contractsPath)?.op,
    ).toBe('readBytes');
  });

  it.each([
    ['the write of the contracts fails', 'writeText'],
    ['project.json is not read on the first pass', 'readText'],
  ] as const)('an ordinary refusal (%s) leaves the base: nothing is read', async (_title, op) => {
    const { world, manifest } = await entered();
    const { persistence } = world.open();

    world.storage.failOn(op, { match: op === 'writeText' ? world.contractsPath : manifest });
    editTitle(world, 'New');
    await persistence.save();
    expect(persistence.lastError).toBeInstanceOf(ProjectOpError);

    const mark = world.storage.log.length;

    await persistence.save();

    expect(persistence.lastError).toBeNull();
    expect(contractsReads(world, mark)).toBe(0);
  });
});

describe('after a repeat that was refused (SSD-864)', () => {
  const manifestOf = (world: World) => world.storage.join(world.project.dir, 'project.json');
  const schemaFile = (world: World, name: string) =>
    world.storage.join(world.project.dir, 'schemas', name);
  const copiesOf = async (world: World) =>
    (await world.fileNames())
      .filter((name) => name.endsWith('.bak.json'))
      .map((name) => schemaFile(world, name));
  /** Runs `act` right after the next write of the contracts of Alpha. */
  const afterWrite = (world: World, act: () => Promise<void>) => {
    const real = world.storage.writeText.bind(world.storage);
    let isArmed = true;

    world.storage.writeText = async (path, text) => {
      await real(path, text);

      if (path === world.contractsPath && isArmed) {
        isArmed = false;
        await act();
      }
    };
  };

  const readEntries = async (world: World) =>
    JSON.parse(await world.storage.inner.readText(manifestOf(world))) as Project['manifest'];
  /** Another program takes the entry of Alpha and its schema file away; the answer puts both back. */
  const takeAway = async (world: World) => {
    const { inner } = world.storage;
    const manifest = await inner.readText(manifestOf(world));
    const schema = await inner.readText(schemaFile(world, 'alpha.json'));
    const raw = await readEntries(world);

    raw.schemas = raw.schemas.filter((entry) => entry.id !== world.alphaId);
    await inner.writeText(manifestOf(world), JSON.stringify(raw));
    await inner.remove(schemaFile(world, 'alpha.json'));

    return async () => {
      await inner.writeText(manifestOf(world), manifest);
      await inner.writeText(schemaFile(world, 'alpha.json'), schema);
    };
  };

  /** The schema file alone goes under a new name, where the contracts cannot be written. */
  const moveSchema = async (world: World) => {
    const { inner } = world.storage;
    const moved = schemaFile(world, 'moved.json');

    await inner.writeText(moved, await inner.readText(schemaFile(world, 'alpha.json')));
    await inner.remove(schemaFile(world, 'alpha.json'));
    const raw = await readEntries(world);

    raw.schemas = raw.schemas.map((entry) =>
      entry.id === world.alphaId ? { ...entry, file: 'schemas/moved.json' } : entry,
    );
    await inner.writeText(manifestOf(world), JSON.stringify(raw));
    world.storage.failOn('writeText', { match: schemaFile(world, 'moved.contracts.json') });
  };

  const addContract = (world: World, id: string) =>
    world
      .open()
      .store.getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry(id) as never });

  describe.each(['a write', '"Start over"'] as const)('%s answered "written"', (operation) => {
    it.each([
      ['schema_mismatch', 'of another live schema'],
      ['newer_version', 'of a newer version'],
    ])('%s: the next write does not overwrite a file %s put at the path', async (code) => {
      const options: Options = { hasSecond: true };

      if (operation === '"Start over"') {
        options.contracts = 'x';
      }

      const world = await createWorld(options);
      const { contracts, persistence } = world.open();

      await contracts.enter();
      let restore = async () => {};

      afterWrite(world, async () => {
        restore = await takeAway(world);
        world.storage.failOn('writeText', { match: world.contractsPath });
      });

      if (operation === 'a write') {
        editTitle(world, 'New');
        await persistence.save();
        expect(persistence.lastError).toMatchObject({ hasWrittenContracts: true });
      } else {
        expect(await contracts.startOver()).not.toBeNull();
      }

      world.storage.clearFailures();
      await restore();
      const theirs =
        code === 'schema_mismatch'
          ? serializeContracts(docOf(world.betaId))
          : JSON.stringify({ formatVersion: 99, schemaId: world.betaId, edges: {} });

      await world.storage.inner.writeText(world.contractsPath, theirs);

      addContract(world, 'n1');
      await persistence.save();

      expect(await world.onDisk()).toBe(theirs);
      expect(persistence.lastError).toMatchObject({ projectError: { code } });
    });
  });

  it.each(['passes', 'fails at project.json only'])(
    'a write answered "not written" after a copy: the next one, which %s, names that copy, once',
    async (next) => {
      const world = await createWorld({ contracts: null, index: { e1: 0, e2: 0 } });
      const { contracts, persistence } = world.open();

      await contracts.enter();
      await world.storage.writeText(world.contractsPath, 'not json');
      addContract(world, 'n1');
      afterWrite(world, () => moveSchema(world));
      await persistence.save();
      expect(persistence.lastError).toMatchObject({ hasWrittenContracts: false });
      expect(world.session.getSnapshot().notice).toBeNull();
      const copies = await copiesOf(world);

      expect(copies).toHaveLength(1);

      if (next !== 'passes') {
        world.storage.failOn('writeText', { match: manifestOf(world) });
      }

      await persistence.save();

      expect(await copiesOf(world)).toEqual(copies);
      expect(world.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: copies[0],
        other: 'unknown',
      });
      world.session.report(null);
      addContract(world, 'n2');
      await persistence.save();
      expect(persistence.lastError).toBeNull();
      expect(world.session.getSnapshot().notice).toBeNull();
    },
  );

  it('"Start over" answered "not written" after a copy: the next one makes none and names that copy, once', async () => {
    const world = await createWorld({ contracts: 'not json' });
    const { contracts, persistence } = world.open();

    await contracts.enter();
    let restore = async () => {};

    afterWrite(world, async () => {
      restore = await takeAway(world);
      await world.storage.inner.remove(world.contractsPath);
    });

    expect(await contracts.startOver()).toBeNull();
    expect(world.session.getSnapshot().notice).toBeNull();
    const copies = await copiesOf(world);

    expect(copies).toHaveLength(1);
    await restore();

    expect(await contracts.startOver()).toEqual({ copy: copies[0] });

    expect(await copiesOf(world)).toEqual(copies);
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsStartedOver',
      path: copies[0],
    });
    world.session.report(null);
    addContract(world, 'n1');
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect(world.session.getSnapshot().notice).toBeNull();
  });

  it('the next write takes the same copy for the same bytes: one message, and none after it', async () => {
    const world = await createWorld({ contracts: null, index: { e1: 0, e2: 0 } });
    const { contracts, persistence } = world.open();

    await contracts.enter();
    await world.storage.writeText(world.contractsPath, 'not json');
    addContract(world, 'n1');
    let restore = async () => {};

    afterWrite(world, async () => {
      restore = await takeAway(world);
      await world.storage.inner.writeText(world.contractsPath, 'not json');
      world.storage.failOn('writeText', { match: world.contractsPath });
    });

    await persistence.save();
    expect(persistence.lastError).toMatchObject({ hasWrittenContracts: false });
    expect(world.session.getSnapshot().notice).toBeNull();
    const copies = await copiesOf(world);

    expect(copies).toHaveLength(1);
    world.storage.clearFailures();
    await restore();

    await persistence.save();

    expect(persistence.lastError).toBeNull();
    expect(await copiesOf(world)).toEqual(copies);
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: copies[0],
      other: 'unknown',
    });
    world.session.report(null);
    addContract(world, 'n2');
    await persistence.save();
    expect(world.session.getSnapshot().notice).toBeNull();
  });
});

describe('startOver: a refused read is told, a refused write is left to the panel (SSD-835)', () => {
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

interface BringOptions {
  isRecordBack?: boolean;
}

describe('the save of a removed schema with nothing edited only adds what the disk lacks (SSD-835, G-53)', () => {
  /** Alpha is taken out of the project, record and files; the window learns of it. */
  async function lost(isLoaded: boolean) {
    const world = await createWorld({ hasSecond: true, contracts: ({ alpha }) => docOf(alpha) });
    const { dir } = world.session.getSnapshot().project;
    const disk = world.storage.inner;
    const path = {
      manifest: `${dir}/project.json`,
      sheet: `${dir}/schemas/alpha.json`,
      contracts: `${dir}/${contractsFileOf('schemas/alpha.json')}`,
    };
    const manifest = await disk.readText(path.manifest);
    const sheet = await disk.readText(path.sheet);
    const contracts = await disk.readText(path.contracts);

    if (isLoaded) {
      await world.open().contracts.enter();
      expect(world.phase().kind).toBe('ready');
    }

    const raw = JSON.parse(manifest) as { schemas: { id: string }[] };

    raw.schemas = raw.schemas.filter((schema) => schema.id !== world.alphaId);
    await disk.writeText(path.manifest, JSON.stringify(raw));
    await disk.remove(path.sheet);
    await disk.remove(path.contracts);
    await world.session.rename(world.betaId, 'Other');
    expect(world.session.getSnapshot().removed.has(world.alphaId)).toBe(true);
    const other = {
      sheet: sheet.replace('"Alpha"', '"Returned"'),
      contracts: contracts.replaceAll('/x', '/returned'),
    };
    const press = () => world.open().persistence.save();
    const status = () => world.open().persistence.status;
    /** The press whose write of `project.json` is refused. */
    const refused = async () => {
      world.storage.failOn('writeText', { match: path.manifest });
      await press();
      expect(status()).toBe('error');
    };

    const bring = async (
      files: ('sheet' | 'contracts')[],
      { isRecordBack = false }: BringOptions = {},
    ) => {
      for (const file of files) {
        await disk.writeText(path[file], other[file]);
      }

      if (isRecordBack) {
        await disk.writeText(path.manifest, manifest);
      }
    };

    const read = (file: keyof typeof path) => disk.readText(path[file]);
    const listed = async () =>
      (JSON.parse(await read('manifest')) as { schemas: { id: string }[] }).schemas.some(
        (schema) => schema.id === world.alphaId,
      );

    return { world, disk, path, other, press, refused, bring, read, listed, status };
  }

  it.each([true, false])(
    'refused half way, then all of it came back: nothing changes (contracts loaded: %s)',
    async (isLoaded) => {
      const stage = await lost(isLoaded);

      await stage.refused();
      await stage.bring(['sheet', 'contracts'], { isRecordBack: true });
      const record = await stage.read('manifest');

      await stage.press();
      expect(await stage.read('sheet')).toBe(stage.other.sheet);
      expect(await stage.read('contracts')).toBe(stage.other.contracts);
      expect(await stage.read('manifest')).toBe(record);
      expect(stage.status()).toBe('saved');
      expect(stage.world.session.getSnapshot().removed.size).toBe(0);
      expect(
        (await stage.disk.list(`${stage.world.session.getSnapshot().project.dir}/schemas`)).length,
      ).toBe(3);
    },
  );

  it('the files alone came back: the record is written, they stay', async () => {
    const stage = await lost(true);

    await stage.bring(['sheet', 'contracts']);
    await stage.press();
    expect(await stage.listed()).toBe(true);
    expect(await stage.read('sheet')).toBe(stage.other.sheet);
    expect(await stage.read('contracts')).toBe(stage.other.contracts);
    expect(stage.status()).toBe('saved');
    expect(stage.world.session.getSnapshot().project.manifest.schemas).toHaveLength(2);
    expect(stage.world.session.getSnapshot().returned).toEqual([]);
  });

  it('the sheet alone came back: the loaded contracts are written beside it', async () => {
    const stage = await lost(true);

    await stage.bring(['sheet']);
    await stage.press();
    expect(await stage.listed()).toBe(true);
    expect(await stage.read('sheet')).toBe(stage.other.sheet);
    expect(await stage.read('contracts')).toContain('/x');
    expect(stage.status()).toBe('saved');
  });

  it('refused and nothing came back: the next press adds the rest and keeps the written sheet', async () => {
    const stage = await lost(true);

    await stage.refused();
    await stage.press();
    expect(await stage.listed()).toBe(true);
    expect(await stage.read('contracts')).toContain('/x');
    expect(stage.status()).toBe('saved');
    // The one of the first press
    expect(stage.world.calls('writeText', stage.path.sheet)).toHaveLength(1);
    expect(stage.world.session.getSnapshot().returned).toEqual([]);
  });

  it('refused on the record alone: no file is touched, and the next press writes it', async () => {
    const stage = await lost(true);

    await stage.bring(['sheet', 'contracts']);
    await stage.refused();
    expect(await stage.listed()).toBe(false);
    await stage.press();
    expect(await stage.listed()).toBe(true);
    expect(await stage.read('sheet')).toBe(stage.other.sheet);
    expect(await stage.read('contracts')).toBe(stage.other.contracts);
    expect(stage.status()).toBe('saved');
  });

  it('edited between the presses: the save is the usual one', async () => {
    const stage = await lost(true);

    await stage.refused();
    await stage.bring(['sheet', 'contracts'], { isRecordBack: true });
    moveNode(stage.world);
    await stage.press();
    expect(await stage.read('sheet')).not.toContain('"Returned"');
    // The contracts of the window replace those that came back, after a copy of those is taken
    expect(await stage.read('contracts')).not.toContain('/returned');
    expect(
      (await stage.disk.list(`${stage.world.session.getSnapshot().project.dir}/schemas`)).length,
    ).toBe(4);
  });

  it('an edit undone to the pressed state is no edit', async () => {
    const stage = await lost(true);

    await stage.refused();
    await stage.bring(['sheet', 'contracts'], { isRecordBack: true });
    const store = stage.world.open().store;

    moveNode(stage.world);
    store.getState().undo();
    await stage.press();
    expect(await stage.read('sheet')).toBe(stage.other.sheet);
    expect(await stage.read('contracts')).toBe(stage.other.contracts);
  });

  const DAMAGED = '<<<<<<< HEAD\n{"id": "sc';
  const names = async (stage: Awaited<ReturnType<typeof lost>>) =>
    (await stage.disk.list(`${stage.world.session.getSnapshot().project.dir}/schemas`)).map(
      (listedEntry) => listedEntry.name,
    );
  const copies = async (stage: Awaited<ReturnType<typeof lost>>) =>
    (await names(stage)).filter((name) => name.endsWith('.bak.json'));
  /** A circle of the schema and the contracts never lets a timer run: stop it. */
  const guard = (stage: Awaited<ReturnType<typeof lost>>) => {
    const { log } = stage.world.storage;
    const from = log.length;
    const push = log.push.bind(log);

    log.push = (...calls) => {
      if (log.length - from > 300) {
        throw new Error('more than 300 calls');
      }

      return push(...calls);
    };
  };

  /** The sheet that the project names for Alpha. */
  const named = async (stage: Awaited<ReturnType<typeof lost>>) => {
    const raw = JSON.parse(await stage.read('manifest')) as {
      schemas: { id: string; file: string }[];
    };
    const { file } = raw.schemas.find((schema) => schema.id === stage.world.alphaId)!;

    return stage.disk.readText(`${stage.world.session.getSnapshot().project.dir}/${file}`);
  };

  it.each(['entry', 'no entry', 'no project.json'])(
    'a sheet file that does not say whose it is is not X (G-57): %s',
    async (how) => {
      const stage = await lost(true);

      await stage.disk.writeText(stage.path.sheet, DAMAGED);
      await stage.bring(['contracts'], { isRecordBack: how === 'entry' });

      if (how === 'no project.json') {
        await stage.disk.remove(stage.path.manifest);
      }

      guard(stage);
      await stage.press();
      expect(stage.status()).toBe('saved');
      expect(JSON.parse(await named(stage))).toMatchObject({ id: stage.world.alphaId });

      if (how === 'no entry') {
        expect(await stage.read('sheet')).toBe(DAMAGED);
      }
    },
  );

  it('a damaged sheet, project.json refused: the next press passes', async () => {
    const stage = await lost(true);

    await stage.disk.writeText(stage.path.sheet, DAMAGED);
    await stage.bring(['contracts'], { isRecordBack: true });
    guard(stage);
    await stage.refused();
    await stage.press();
    expect(stage.status()).toBe('saved');
    expect(JSON.parse(await named(stage))).toMatchObject({ id: stage.world.alphaId });
    expect(await stage.read('contracts')).toBe(stage.other.contracts);
  });

  it('no sheet, other contracts beside: they are copied, then written from the window (G-56)', async () => {
    const stage = await lost(true);

    await stage.bring(['contracts']);
    await stage.press();
    expect(stage.status()).toBe('saved');
    expect(await stage.read('contracts')).not.toContain('/returned');
    const [copy, ...more] = await copies(stage);

    expect(more).toEqual([]);
    const dir = stage.world.session.getSnapshot().project.dir;

    expect(await stage.disk.readText(`${dir}/schemas/${copy}`)).toBe(stage.other.contracts);
  });

  it('the write of those contracts refused: the next press makes no second copy', async () => {
    const stage = await lost(true);

    await stage.bring(['contracts']);
    stage.world.storage.failOn('writeText', { match: stage.path.contracts });
    await stage.press();
    expect(stage.status()).toBe('error');
    await stage.press();
    expect(stage.status()).toBe('saved');
    expect(await stage.read('contracts')).not.toContain('/returned');
    expect(await copies(stage)).toHaveLength(1);
  });
});

describe('the contracts of an edge that is not in the schema (SSD-893)', () => {
  const edges = { e1: [createHttpEntry('c1')], gone: [createHttpEntry('g')] };
  const entered = async (list: Record<string, unknown[]> = edges, autosave = false) => {
    const world = await createWorld({
      autosave,
      index: { e1: 1, e2: 0 },
      contracts: ({ alpha }) => docOf(alpha, list),
    });
    const there = await world.storage.inner.readText(world.contractsPath);

    await world.open().contracts.enter();
    const copies = async () =>
      (await world.fileNames()).filter((name) => name.endsWith('.bak.json'));
    const save = async (title: string) => {
      editTitle(world, title);
      await world.open().persistence.save();
    };

    return { world, there, copies, save };
  };

  const getSchemaPath = (world: World, name: string) =>
    world.storage.join(world.project.dir, 'schemas', name);
  const reads = (world: World) =>
    world.calls('readText', '.contracts.json').length +
    world.calls('readBytes', '.contracts.json').length;

  it('the first write copies the file and tells it once; later writes read and copy nothing', async () => {
    const { world, there, copies, save } = await entered();

    await save('one');
    const [copy] = await copies();

    expect(await world.storage.readText(getSchemaPath(world, copy!))).toBe(there);
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: getSchemaPath(world, copy!),
      hasDropped: true,
    });
    expect(
      Object.keys(JSON.parse(await world.storage.inner.readText(world.contractsPath)).edges),
    ).toEqual(['e1']);
    world.session.report(null);
    await save('two');
    expect(await copies()).toHaveLength(1);
    expect(world.session.getSnapshot().notice).toBeNull();
    // The load, and one read before each of the two writes
    expect(reads(world)).toBe(3);
  });

  it('the copy put back over the file is copied again before the next write', async () => {
    const { world, there, copies, save } = await entered();

    await save('one');
    await world.storage.inner.writeText(world.contractsPath, there);
    await save('two');
    expect(await copies()).toHaveLength(2);
    expect(world.session.getSnapshot().notice).toMatchObject({ hasDropped: true });
  });

  it('a copy that fails keeps the file; the repeat makes it', async () => {
    const { world, there, copies, save } = await entered();

    world.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    await save('one');
    expect(await world.storage.inner.readText(world.contractsPath)).toBe(there);
    expect(world.open().persistence.status).toBe('error');
    await world.open().persistence.save();
    expect(await copies()).toHaveLength(1);
    expect(
      Object.keys(JSON.parse(await world.storage.inner.readText(world.contractsPath)).edges),
    ).toEqual(['e1']);
  });

  it('a write that fails after the copy tells it, with its reason, when the repeat lands', async () => {
    const { world, copies, save } = await entered();

    world.storage.failOn('writeText', { match: (path) => path === world.contractsPath });
    await save('one');
    expect(world.session.getSnapshot().notice).toBeNull();
    await world.open().persistence.save();
    expect(await copies()).toHaveLength(1);
    expect(world.session.getSnapshot().notice).toMatchObject({ hasDropped: true });
  });

  it('nothing to lose: one read, one write per save, no copy', async () => {
    const { world, copies, save } = await entered({ e1: [createHttpEntry('c1')], gone: [] });

    await save('one');
    await save('two');
    expect(await copies()).toEqual([]);
    expect(reads(world)).toBe(1);
  });

  it('an edge removed in this session is not one to copy, though the file is read', async () => {
    const { world, copies, save } = await entered({
      e1: [createHttpEntry('c1')],
      e2: [createHttpEntry('c2')],
      gone: [createHttpEntry('g')],
    });

    await save('one');
    world.session.report(null);
    world
      .open()
      .store.getState()
      .dispatch({ type: 'removeEdges', ids: ['e2'] });
    await save('two');
    expect(await copies()).toHaveLength(1);
  });
});

describe('whose the copied file was (SSD-968)', () => {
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

  it('"Start over" on its own file with an edge the schema does not have: the plain message (G-12)', async () => {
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
