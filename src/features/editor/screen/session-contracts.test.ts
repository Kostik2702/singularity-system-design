import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsCorruptReason } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/project';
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
import { ProjectOpError } from './errors';
import { createProjectSession } from './project-session';

afterEach(() => vi.restoreAllMocks());

const NOW = () => new Date(2020, 0, 2, 12);

/** Lets every promise that can settle without outside help settle. */
const settleAll = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const http = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  form: 'http',
  method: 'GET',
  path: '/x',
  ...extra,
});

/** `e1` carries one contract and `e2` two (the index); `e3` none. */
const DOC = (schemaId: string, edges?: Record<string, unknown[]>): ContractsFile =>
  ({
    formatVersion: 1,
    schemaId,
    edges: edges ?? { e1: [http('c1')], e2: [http('c2'), http('c3')] },
  }) as ContractsFile;

interface Options {
  autosave?: boolean;
  /** `contractCount` per edge in the file of the schema. Default: e1 = 1, e2 = 2. */
  index?: Record<string, number>;
  /** What lies at the contracts path before the session starts: a document, a raw text, or nothing. */
  c?: ContractsFile | string | null | ((ids: { alpha: string; beta: string }) => ContractsFile);
  /** The owner of the contracts file (an id the project does not know) — a leftover. */
  second?: boolean;
  /** `project.json` lists Beta with the file of the contracts of Alpha: the path of C is taken (С-20). */
  conflict?: boolean;
}

/** The index of an edge: a count of 0 is no key. */
const counted = (count: number | undefined) =>
  count === undefined || count === 0 ? {} : { contractCount: count };

async function world(options: Options = {}) {
  const { autosave = false, index = { e1: 1, e2: 2 }, second = false, conflict = false } = options;
  const storage = new ScriptedStorage(new MemoryStorage());
  let project: Project = unwrap(
    await createProject(storage, { root: '/p', name: 'Chat' }, { now: NOW }),
  );
  const first = unwrap(await createSchema({ adapter: storage, project }, 'Alpha', { now: NOW }));

  project = first.project;
  const alphaId = first.schema.id;
  let betaId = '';

  if (second || conflict) {
    const next = unwrap(await createSchema({ adapter: storage, project }, 'Beta', { now: NOW }));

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

  project = unwrap(await saveSchema({ adapter: storage, project }, schema, { now: NOW }));

  if (conflict) {
    const entries = project.manifest.schemas.map((entry) =>
      entry.id === betaId
        ? { ...entry, file: contractsFileOf(project.manifest.schemas[0]!.file) }
        : entry,
    );

    project = { ...project, manifest: { ...project.manifest, schemas: entries } };
    await storage.writeText(
      storage.join(project.dir, 'project.json'),
      JSON.stringify(project.manifest),
    );
  }

  const cPath = storage.join(project.dir, contractsFileOf(project.manifest.schemas[0]!.file));
  const given = options.c === undefined ? DOC(alphaId) : options.c;
  const c = typeof given === 'function' ? given({ alpha: alphaId, beta: betaId }) : given;

  if (c !== null) {
    await storage.writeText(cPath, typeof c === 'string' ? c : serializeContracts(c));
  }

  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => autosave,
    onLeave,
  });

  session.start();
  await settleAll();
  const open = () => session.getSnapshot().session!;
  // what the test arranged is not what the session did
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
    cPath,
    open,
    phase: () => open().store.getState().contracts,
    calls,
    fileNames,
    /** The text at the contracts path now. */
    onDisk: () => storage.readText(cPath),
  };
}

type World = Awaited<ReturnType<typeof world>>;

const editTitle = (w: World, value: string) =>
  w
    .open()
    .store.getState()
    .dispatch({
      type: 'setContractValue',
      edgeId: 'e1',
      contractId: 'c1',
      path: ['title'],
      value,
    });

const moveNode = (w: World) =>
  w
    .open()
    .store.getState()
    .dispatch({
      type: 'moveNodes',
      moves: [{ id: 'a', x: 5, y: 5 }],
    });

describe('a session that does not enter the contracts (NFR-23)', () => {
  it('moving nodes, deleting and undoing an edge with contracts and saving touch no *.contracts.json', async () => {
    const w = await world({ autosave: true });
    const mark = w.storage.log.length;
    const { store, persistence } = w.open();

    moveNode(w);
    store.getState().dispatch({ type: 'removeEdges', ids: ['e1'] });
    store.getState().undo();
    store.getState().dispatch({ type: 'removeEdges', ids: ['e2'] });
    await persistence.save();
    await w.session.unsavedWork.flush();
    const log = w.storage.log.slice(mark);

    // control: the log does see the schema file written, so the filter is not looking at nothing
    expect(log.some((call) => call.op === 'writeText' && call.path.endsWith('/alpha.json'))).toBe(
      true,
    );
    expect(log.filter((call) => call.path.includes('.contracts.'))).toEqual([]);
    expect(w.phase().kind).toBe('unloaded');
  });

  it('control: entering is what reads the file', async () => {
    const w = await world();

    await w.open().contracts.enter();
    expect(w.calls('readText', '.contracts.json')).toHaveLength(1);
  });
});

describe('enter and leave', () => {
  it('enter when ready reads nothing', async () => {
    const w = await world();
    const { contracts } = w.open();

    await contracts.enter();
    expect(w.phase().kind).toBe('ready');
    await contracts.enter();
    expect(w.calls('readText', '.contracts.json')).toHaveLength(1);
  });

  it('two enters while loading are one read and one promise', async () => {
    const w = await world();
    const held = w.storage.hold('readText', (path) => path.endsWith('.contracts.json'));
    const { contracts } = w.open();
    const first = contracts.enter();
    const second = contracts.enter();

    await held.reached;
    expect(w.phase().kind).toBe('loading');
    held.release();
    await Promise.all([first, second]);
    expect(first).toBe(second);
    expect(w.calls('readText', '.contracts.json')).toHaveLength(1);
    expect(w.phase().kind).toBe('ready');
  });

  it('leave while loading: phase unloaded, the late result never reaches the store (С-22)', async () => {
    const w = await world();
    const held = w.storage.hold('readText', (path) => path.endsWith('.contracts.json'));
    const { contracts, store } = w.open();
    const entering = contracts.enter();

    await held.reached;
    contracts.leave();
    expect(w.phase().kind).toBe('unloaded');
    held.release();
    await entering;
    await settleAll();
    expect(w.phase().kind).toBe('unloaded');
    // a new entry starts a new read
    await contracts.enter();
    expect(w.calls('readText', '.contracts.json')).toHaveLength(2);
    expect(store.getState().contracts.kind).toBe('ready');
  });

  it('the result of a session that went away is dropped (С-16)', async () => {
    const w = await world({ second: true });
    const held = w.storage.hold('readText', (path) => path.endsWith('.contracts.json'));
    const old = w.open();
    const entering = old.contracts.enter();

    await held.reached;
    w.session.select(w.betaId);
    await settleAll();
    expect(w.open().key).not.toBe(old.key);
    held.release();
    await entering;
    await settleAll();
    expect(old.store.getState().contracts.kind).toBe('loading');
    expect(w.phase().kind).toBe('unloaded');
    // a stale handle starts nothing
    const reads = w.calls('readText', '.contracts.json').length;

    await old.contracts.enter();
    expect(w.calls('readText', '.contracts.json')).toHaveLength(reads);
  });

  it('the late result of a cancelled load does not change the base of the write (С-22)', async () => {
    const w = await world({ c: null, index: { e1: 0, e2: 0 } });
    const held = w.storage.hold('readText', (path) => path.endsWith('.contracts.json'));
    const { contracts, persistence, store } = w.open();
    const first = contracts.enter();

    await held.reached;
    contracts.leave();
    // the second entry finds no file: the base is `absent`
    await contracts.enter();
    // a file appears; the first read, which is still parked, will see it as the file of this schema
    const planted = serializeContracts(DOC(w.alphaId, { e3: [http('z')] }));

    await w.storage.writeText(w.cPath, planted);
    held.release();
    await first;
    await settleAll();
    store.getState().dispatch({ type: 'addContract', edgeId: 'e1', contract: http('n1') as never });
    await persistence.save();
    // the base is still `absent`: the file that appeared is copied before it is replaced
    const copies = (await w.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    expect(await w.storage.readText(w.storage.join(w.project.dir, 'schemas', copies[0]!))).toBe(
      planted,
    );
  });

  it('leave when ready without edits releases the document', async () => {
    const w = await world();
    const { contracts } = w.open();

    await contracts.enter();
    contracts.leave();
    expect(w.phase().kind).toBe('unloaded');
  });

  it('leave keeps the document with a step of the contracts, saved or not', async () => {
    const w = await world();
    const { contracts, persistence } = w.open();

    await contracts.enter();
    expect(editTitle(w, 'T')).toEqual({ ok: true });
    contracts.leave();
    expect(w.phase().kind).toBe('ready');
    await persistence.save();
    expect(persistence.hasSettledContracts()).toBe(true);
    contracts.leave();
    // saved, but the step can still be undone from the schema view: held
    expect(w.phase().kind).toBe('ready');
  });

  it('leave keeps the document while its write runs, although the store would release it (F1 of SSD-512)', async () => {
    const w = await world();
    const original = await w.onDisk();
    const { contracts, persistence, store } = w.open();

    await contracts.enter();
    editTitle(w, 'T');
    const held = w.storage.hold('writeText', (path) => path.endsWith('.contracts.json'));
    const saving = persistence.save();

    await held.reached;
    // back to the saved state during the write, then a step of the schema cuts the redo: no step of the
    // contracts is left and the part is clean for the store, while the disk is about to hold the edit
    store.getState().undo();
    moveNode(w);
    expect(persistence.hasSettledContracts()).toBe(false);
    contracts.leave();
    expect(w.phase().kind).toBe('ready');
    held.release();
    await saving;
    await persistence.save();
    expect(persistence.hasSettledContracts()).toBe(true);
    // the disk was brought back to what the memory holds
    expect(JSON.parse(await w.onDisk())).toEqual(JSON.parse(original));
    contracts.leave();
    expect(w.phase().kind).toBe('unloaded');
  });
});

describe('the release after a write that the leave found running (NFR-22b, SSD-530)', () => {
  /**
   * The document is `ready`, no step of the contracts is left (the store would release it), and the part is
   * unsaved: the edit was saved, undone, and a step of the schema cut the redo. The write of the undone
   * state is parked at the disk.
   */
  async function writing(options: Options = {}) {
    const w = await world(options);
    const original = await w.onDisk();
    const { contracts, persistence, store } = w.open();

    await contracts.enter();
    editTitle(w, 'T');
    await persistence.save();
    store.getState().undo();
    moveNode(w);
    expect(store.getState().hasUnsavedContracts).toBe(true);
    const held = w.storage.hold('writeText', (path) => path.endsWith('.contracts.json'));
    const saving = persistence.save();

    await held.reached;
    expect(persistence.hasSettledContracts()).toBe(false);

    return { w, original, contracts, persistence, store, held, saving };
  }

  it('the leave during the write, then its success: the document is released without another leave', async () => {
    const { w, original, contracts, held, saving } = await writing();

    contracts.leave();
    expect(w.phase().kind).toBe('ready');
    held.release();
    await saving;
    await settleAll();
    expect(w.phase().kind).toBe('unloaded');
    expect(JSON.parse(await w.onDisk())).toEqual(JSON.parse(original));
  });

  it('a change of the schema while the write runs does not cancel the release', async () => {
    const { w, contracts, store, held, saving } = await writing();

    contracts.leave();
    store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'b', x: 9, y: 9 }] });
    await settleAll();
    expect(w.phase().kind).toBe('ready');
    held.release();
    await saving;
    await settleAll();
    expect(w.phase().kind).toBe('unloaded');
  });

  it('what is released is on disk: the read for the export sees it', async () => {
    const { w, original, contracts, held, saving } = await writing();

    contracts.leave();
    held.release();
    await saving;
    await settleAll();
    expect(w.phase().kind).toBe('unloaded');
    expect(await contracts.readForExport()).toEqual({ ok: true, value: JSON.parse(original) });
  });

  it('control: the write that ends while the user is in the view releases nothing', async () => {
    const { w, held, saving } = await writing();

    held.release();
    await saving;
    await settleAll();
    expect(w.phase().kind).toBe('ready');
  });

  it('the entry before the end of the write: the document is not released, nor re-read', async () => {
    const { w, contracts, held, saving } = await writing();
    const reads = w.calls('readText', '.contracts.json').length;

    contracts.leave();
    await contracts.enter();
    held.release();
    await saving;
    await settleAll();
    expect(w.phase().kind).toBe('ready');
    expect(w.calls('readText', '.contracts.json')).toHaveLength(reads);
    // the next leave finds the part settled: the ordinary release
    contracts.leave();
    expect(w.phase().kind).toBe('unloaded');
  });

  it('the write fails: the document stays with its edits; the repeat that succeeds releases it', async () => {
    const { w, original, contracts, persistence, store, held, saving } = await writing();

    contracts.leave();
    held.fail();
    await saving.catch(() => undefined);
    await settleAll();
    expect(w.phase().kind).toBe('ready');
    expect(store.getState().hasUnsavedContracts).toBe(true);
    expect(persistence.hasSettledContracts()).toBe(false);
    await persistence.save();
    await settleAll();
    expect(w.phase().kind).toBe('unloaded');
    expect(JSON.parse(await w.onDisk())).toEqual(JSON.parse(original));
  });

  it('a step of the contracts that is left: the store holds the document, as at an ordinary leave', async () => {
    const w = await world();
    const { contracts, persistence } = w.open();

    await contracts.enter();
    editTitle(w, 'T');
    const held = w.storage.hold('writeText', (path) => path.endsWith('.contracts.json'));
    const saving = persistence.save();

    await held.reached;
    contracts.leave();
    held.release();
    await saving;
    await settleAll();
    expect(persistence.hasSettledContracts()).toBe(true);
    expect(w.phase().kind).toBe('ready');
  });

  it('an edit made after the leave, before the end of the write: kept, and written by the next write', async () => {
    const { w, contracts, persistence, held, saving } = await writing();

    contracts.leave();
    // from the schema view: the contracts part changes again, and this change is a step the store keeps
    editTitle(w, 'U');
    held.release();
    await saving;
    await settleAll();
    expect(w.phase().kind).toBe('ready');
    await persistence.save();
    await settleAll();
    expect(persistence.hasSettledContracts()).toBe(true);
    expect(w.phase().kind).toBe('ready');
    expect(JSON.parse(await w.onDisk()).edges.e1[0].title).toBe('U');
  });

  it('a session that went away while the release was armed: what settles in its store is not released (С-16)', async () => {
    const w = await world({ second: true });
    const { contracts, persistence, store } = w.open();

    await contracts.enter();
    editTitle(w, 'T');
    await persistence.save();
    store.getState().undo();
    moveNode(w);
    // unsaved and without a step of the contracts: the leave arms the release
    contracts.leave();
    expect(w.phase().kind).toBe('ready');
    const old = w.open();

    w.session.select(w.betaId);
    w.session.answerLeave('discard');
    await settleAll();
    // control: the other schema is the open one
    expect(w.open().key).not.toBe(old.key);
    store.getState().markSaved('contracts');
    await settleAll();
    expect(persistence.hasSettledContracts()).toBe(true);
    expect(old.store.getState().contracts.kind).toBe('ready');
  });

  /** Counts what `store.subscribe` hands out and what is given back. */
  const countSubscriptions = (store: ReturnType<World['open']>['store']) => {
    const counts = { made: 0, off: 0 };
    const real = store.subscribe.bind(store);

    vi.spyOn(store, 'subscribe').mockImplementation((listener) => {
      counts.made += 1;
      const un = real(listener);

      return () => {
        counts.off += 1;
        un();
      };
    });

    return counts;
  };

  it('a double leave during the write subscribes once, and the subscription is gone after the release', async () => {
    const { w, contracts, store, held, saving } = await writing();
    const counts = countSubscriptions(store);

    contracts.leave();
    contracts.leave();
    expect(counts.made).toBe(1);
    held.release();
    await saving;
    await settleAll();
    expect(w.phase().kind).toBe('unloaded');
    expect(counts.off).toBe(counts.made);
  });

  it('the entry in the same task as the settling write: the document in the view is not released', async () => {
    const { w, contracts, store, held, saving } = await writing();

    contracts.leave();
    let entered = false;

    // subscribed AFTER the arming listener: that one has queued its microtask when this one enters
    store.subscribe((s, prev) => {
      if (!entered && prev.hasUnsavedContracts && !s.hasUnsavedContracts) {
        entered = true;
        void contracts.enter();
      }
    });
    held.release();
    await saving;
    await settleAll();
    expect(entered).toBe(true);
    expect(w.phase().kind).toBe('ready');
  });

  it('a session that went away while armed: the next notification of its store removes the subscription', async () => {
    const w = await world({ second: true });
    const { contracts, persistence, store } = w.open();

    await contracts.enter();
    editTitle(w, 'T');
    await persistence.save();
    store.getState().undo();
    moveNode(w);
    const counts = countSubscriptions(store);

    contracts.leave();
    expect(counts.made).toBe(1);
    const old = w.open();

    w.session.select(w.betaId);
    w.session.answerLeave('discard');
    await settleAll();
    expect(w.open().key).not.toBe(old.key);
    old.store.getState().markSaved('contracts');
    await settleAll();
    expect(old.store.getState().contracts.kind).toBe('ready');
    expect(counts.off).toBe(counts.made);
  });
});

describe('the reasons of a block (3.2.9, К-17)', () => {
  const expectNoWrite = (w: World) => expect(w.calls('writeText', '.contracts.json')).toEqual([]);

  it('conflict: the path is the file of another schema; its id is the owner', async () => {
    const w = await world({ conflict: true, c: null });

    await w.open().contracts.enter();
    expect(w.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'conflict', path: w.cPath, ownerId: w.betaId },
    });
    expectNoWrite(w);
  });

  it('corrupt: the first error of the format is the reason', async () => {
    const w = await world({ c: 'not json' });

    await w.open().contracts.enter();
    const phase = w.phase();

    expect(phase.kind).toBe('blocked');

    if (phase.kind !== 'blocked') {
      return;
    }

    expect(phase.block).toMatchObject({ code: 'corrupt', path: w.cPath });
    const reason: ContractsCorruptReason = { kind: 'json', line: 1 };

    expect(phase.block).toMatchObject({ reason });
    expectNoWrite(w);
  });

  it('newer_version', async () => {
    const w = await world({ c: JSON.stringify({ ...DOC('x'), formatVersion: 99 }) });

    await w.open().contracts.enter();
    expect(w.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'newer_version', path: w.cPath },
    });
    expectNoWrite(w);
  });

  it('io: a failed read', async () => {
    const w = await world();

    w.storage.failOn('readText', { match: (path) => path.endsWith('.contracts.json') });
    await w.open().contracts.enter();
    expect(w.phase()).toEqual({ kind: 'blocked', block: { code: 'io', path: w.cPath } });
    expectNoWrite(w);
  });

  it('foreign: the file of another live schema', async () => {
    const w = await world({ second: true, c: ({ beta }) => DOC(beta) });

    await w.open().contracts.enter();
    expect(w.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'foreign', path: w.cPath, ownerId: w.betaId },
    });
    expectNoWrite(w);
  });

  it('missing: no file while the index promises contracts (С-07)', async () => {
    const w = await world({ c: null });

    await w.open().contracts.enter();
    expect(w.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'missing', path: w.cPath, expected: 3 },
    });
    expectNoWrite(w);
  });

  it('retry reads again and gets ready once the file is back', async () => {
    const w = await world({ c: 'not json' });
    const { contracts } = w.open();

    await contracts.enter();
    expect(w.phase().kind).toBe('blocked');
    await w.storage.writeText(w.cPath, serializeContracts(DOC(w.alphaId)));
    await contracts.retry();
    expect(w.phase().kind).toBe('ready');
    expect(w.calls('readText', '.contracts.json')).toHaveLength(2);
  });
});

describe('startOver', () => {
  it('copy and an empty file through the queue; ready with an empty document, the index in 0, no step', async () => {
    const w = await world({ c: 'not json' });
    const { contracts, store } = w.open();

    await contracts.enter();
    const stamped = w.session.getSnapshot().project.manifest.schemas[0]!.updatedAt;
    const started = await contracts.startOver();
    const state = store.getState();

    expect(state.contracts).toEqual({ kind: 'ready', doc: DOC(w.alphaId, {}) });
    expect(state.schema.edges.map((edge) => edge.contractCount ?? 0)).toEqual([0, 0, 0]);
    expect(state.canUndo).toBe(false);
    expect(state.isDirty).toBe(false);
    const names = await w.fileNames();
    const copy = names.filter((name) => name.endsWith('.bak.json'));

    expect(copy).toHaveLength(1);
    // the caller gets the path of the copy
    expect(started).toEqual({ copy: w.storage.join(w.project.dir, 'schemas', copy[0]!) });
    expect(await w.storage.readText(w.storage.join(w.project.dir, 'schemas', copy[0]!))).toBe(
      'not json',
    );
    expect(JSON.parse(await w.onDisk())).toMatchObject({ schemaId: w.alphaId, edges: {} });
    // went through the queue of the project: its value is the one the screen shows
    expect(w.session.getSnapshot().project.manifest.schemas[0]!.updatedAt).not.toBe(stamped);
    // the dialog did not name the copy: the frame tells its path once, the one that was written (С-21)
    expect(w.session.getSnapshot().notice).toEqual({
      kind: 'contractsStartedOver',
      path: started!.copy,
    });
  });

  it('a file of another schema: the same message with the path of the copy (С-21)', async () => {
    const w = await world({ second: true, c: ({ beta }) => DOC(beta) });
    const { contracts } = w.open();

    await contracts.enter();
    expect(w.phase()).toMatchObject({ kind: 'blocked', block: { code: 'foreign' } });
    const started = await contracts.startOver();

    expect(started!.copy).toMatch(/\.bak\.json$/);
    expect(w.session.getSnapshot().notice).toEqual({
      kind: 'contractsStartedOver',
      path: started!.copy,
      other: { owner: 'Beta', file: 'beta.contracts.json' },
    });
  });

  it('after it the base is ours: the first edit makes no copy of the file just written', async () => {
    const w = await world({ c: null });
    const { contracts, persistence, store } = w.open();

    await contracts.enter();
    expect(w.phase()).toMatchObject({ kind: 'blocked', block: { code: 'missing' } });
    // nothing was on disk: no copy
    expect(await contracts.startOver()).toEqual({ copy: null });
    expect(w.session.getSnapshot().notice).toBeNull();
    store.getState().dispatch({ type: 'addContract', edgeId: 'e1', contract: http('n1') as never });
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect((await w.fileNames()).filter((name) => name.endsWith('.bak.json'))).toEqual([]);
    expect(JSON.parse(await w.onDisk()).edges).toHaveProperty('e1');
  });

  it('the file the block told about is another by now: refused, nothing written (SSD-829)', async () => {
    const w = await world({ second: true, c: 'not json' });
    const { contracts } = w.open();

    await contracts.enter();
    // another window moved Alpha; a rename of Beta brings the new path into the copy of this one
    const manifest = w.storage.join(w.project.dir, 'project.json');
    const raw = JSON.parse(await w.storage.readText(manifest)) as {
      schemas: { id: string; file: string }[];
    };
    const entry = raw.schemas.find((e) => e.id === w.alphaId)!;

    await w.storage.writeText(
      w.storage.join(w.project.dir, 'schemas/moved.json'),
      await w.storage.readText(w.storage.join(w.project.dir, entry.file)),
    );
    entry.file = 'schemas/moved.json';
    await w.storage.writeText(manifest, JSON.stringify(raw));
    await w.session.rename(w.betaId, 'Gamma');
    const moved = w.session.getSnapshot().project.manifest.schemas.find((e) => e.id === w.alphaId);

    expect(moved!.file).toBe('schemas/moved.json');
    const names = await w.fileNames();

    expect(await contracts.startOver()).toBeNull();
    expect(await w.fileNames()).toEqual(names);

    // told again, about the file of now: it starts over
    await contracts.retry();
    expect(w.phase()).toMatchObject({ kind: 'blocked', block: { code: 'missing' } });
    expect(await contracts.startOver()).toEqual({ copy: null });
  });

  it('a failed copy: the phase and the file are as they were, null', async () => {
    const w = await world({ c: 'not json' });
    const { contracts } = w.open();

    await contracts.enter();
    const before = w.phase();

    w.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    expect(await contracts.startOver()).toBeNull();
    expect(w.phase()).toBe(before);
    expect(await w.onDisk()).toBe('not json');
    expect(await w.fileNames()).not.toContainEqual(expect.stringMatching(/\.bak\.json$/));
  });

  it('refused outside a block, and for a path taken by a schema', async () => {
    const w = await world();
    const { contracts } = w.open();

    expect(await contracts.startOver()).toBeNull();
    await contracts.enter();
    expect(await contracts.startOver()).toBeNull();
    const taken = await world({ conflict: true, c: null });

    await taken.open().contracts.enter();
    expect(await taken.open().contracts.startOver()).toBeNull();
    expect(taken.phase().kind).toBe('blocked');
  });

  it('for "not found" with a file that appeared: the copy is made and the frame is told once (С-21)', async () => {
    const w = await world({ c: null });
    const { contracts } = w.open();

    await contracts.enter();
    expect(w.phase()).toMatchObject({ kind: 'blocked', block: { code: 'missing' } });
    await w.storage.writeText(w.cPath, serializeContracts(DOC(w.alphaId)));
    const started = await contracts.startOver();
    const notice = w.session.getSnapshot().notice;

    expect(notice).toMatchObject({ kind: 'contractsAside' });
    const copy = (await w.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copy).toHaveLength(1);
    expect(notice).toEqual({
      kind: 'contractsAside',
      path: w.storage.join(w.project.dir, 'schemas', copy[0]!),
    });
    expect(started).toEqual({ copy: w.storage.join(w.project.dir, 'schemas', copy[0]!) });
  });

  it('only the stamp failed: the disk is changed, so it is done by the disk: ready, empty, the copy named, the next edit makes no copy (R1-2)', async () => {
    const w = await world({ c: 'not json' });
    const { contracts, persistence, store } = w.open();

    await contracts.enter();
    w.storage.failOn('writeText', { match: (path) => path.endsWith('/project.json') });
    const started = await contracts.startOver();
    const copies = (await w.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    const copy = w.storage.join(w.project.dir, 'schemas', copies[0]!);

    expect(started).toEqual({ copy });
    expect(w.session.getSnapshot().notice).toEqual({ kind: 'contractsStartedOver', path: copy });
    expect(await w.storage.readText(copy)).toBe('not json');
    expect(JSON.parse(await w.onDisk())).toMatchObject({ schemaId: w.alphaId, edges: {} });
    expect(store.getState().contracts).toEqual({ kind: 'ready', doc: DOC(w.alphaId, {}) });
    store.getState().dispatch({ type: 'addContract', edgeId: 'e1', contract: http('n1') as never });
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect((await w.fileNames()).filter((name) => name.endsWith('.bak.json'))).toEqual(copies);
  });

  it('only the stamp failed on "not found" with a file that appeared: the copy is named and the frame is told (R1-2, С-21)', async () => {
    const w = await world({ c: null });
    const { contracts } = w.open();

    await contracts.enter();
    await w.storage.writeText(w.cPath, serializeContracts(DOC(w.alphaId)));
    w.storage.failOn('writeText', { match: (path) => path.endsWith('/project.json') });
    const started = await contracts.startOver();
    const copies = (await w.fileNames()).filter((name) => name.endsWith('.bak.json'));
    const copy = w.storage.join(w.project.dir, 'schemas', copies[0]!);

    expect(started).toEqual({ copy });
    expect(w.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: copy });
    expect(w.phase()).toEqual({ kind: 'ready', doc: DOC(w.alphaId, {}) });
  });

  it('the empty file failed after the copy: null and the phase stays blocked (R1-2)', async () => {
    const w = await world({ c: 'not json' });
    const { contracts } = w.open();

    await contracts.enter();
    const before = w.phase();

    w.storage.failOn('writeText', { match: w.cPath });
    expect(await contracts.startOver()).toBeNull();
    expect(w.phase()).toBe(before);
    expect(await w.onDisk()).toBe('not json');
    // nothing was written: no message
    expect(w.session.getSnapshot().notice).toBeNull();
  });

  it('the empty file failed after the copy twice, then passed: one copy, the one the caller gets (SSD-597)', async () => {
    const w = await world({ c: 'not json' });
    const { contracts } = w.open();

    await contracts.enter();
    w.storage.failOn('writeText', { match: w.cPath, times: 2 });
    expect(await contracts.startOver()).toBeNull();
    expect(await contracts.startOver()).toBeNull();
    expect(w.session.getSnapshot().notice).toBeNull();
    const copies = (await w.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    const copy = w.storage.join(w.project.dir, 'schemas', copies[0]!);

    expect(await contracts.startOver()).toEqual({ copy });
    expect(w.session.getSnapshot().notice).toEqual({ kind: 'contractsStartedOver', path: copy });
    expect((await w.fileNames()).filter((name) => name.endsWith('.bak.json'))).toEqual(copies);
    expect(await w.storage.readText(copy)).toBe('not json');
    expect(w.phase()).toEqual({ kind: 'ready', doc: DOC(w.alphaId, {}) });
  });

  it('the file changed between the failed start and the repeat: a copy of the new bytes too (SSD-597)', async () => {
    const w = await world({ c: 'not json' });
    const { contracts } = w.open();

    await contracts.enter();
    w.storage.failOn('writeText', { match: w.cPath });
    expect(await contracts.startOver()).toBeNull();
    await w.storage.writeText(w.cPath, 'not json either');
    const started = await contracts.startOver();
    const copies = (await w.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(2);
    expect(await w.storage.readText(started!.copy!)).toBe('not json either');
  });

  it('the user went back meanwhile: the disk is written, the store is not changed, the next entry reads it', async () => {
    const w = await world({ c: 'not json' });
    const { contracts } = w.open();

    await contracts.enter();
    const held = w.storage.hold('writeText', (path) => path.endsWith('.contracts.json'));
    const starting = contracts.startOver();

    await held.reached;
    contracts.leave();
    held.release();
    expect(await starting).toEqual({ copy: expect.stringMatching(/\.bak\.json$/) });
    expect(w.phase().kind).toBe('blocked');
    await contracts.enter();
    expect(w.phase()).toEqual({ kind: 'ready', doc: DOC(w.alphaId, {}) });
  });

  it('while it writes, enter and retry start no read', async () => {
    const w = await world({ c: 'not json' });
    const { contracts } = w.open();

    await contracts.enter();
    const reads = w.calls('readText', '.contracts.json').length;
    const held = w.storage.hold('writeText', (path) => path.endsWith('.contracts.json'));
    const starting = contracts.startOver();

    await held.reached;
    await contracts.enter();
    await contracts.retry();
    expect(await contracts.startOver()).toBeNull();
    held.release();
    expect(await starting).toEqual({ copy: expect.stringMatching(/\.bak\.json$/) });
    // the one read of the copy step of `setAsideContracts` (bytes), none of a load (text)
    expect(w.calls('readBytes', '.contracts.json')).toHaveLength(1);
    expect(w.calls('readText', '.contracts.json')).toHaveLength(reads);
    expect(w.phase().kind).toBe('ready');
  });
});

describe('the first write of the contracts (С-21)', () => {
  const noIndex = { e1: 0, e2: 0 };

  it('base absent, the file appeared: a copy next to it, the path once, then the base is ours', async () => {
    const w = await world({ c: null, index: noIndex });
    const { contracts, persistence } = w.open();

    await contracts.enter();
    expect(w.phase().kind).toBe('ready');
    const planted = serializeContracts(DOC(w.alphaId, { e3: [http('z')] }));

    await w.storage.writeText(w.cPath, planted);
    w.open()
      .store.getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: http('n1') as never });
    await persistence.save();
    const copies = (await w.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    expect(await w.storage.readText(w.storage.join(w.project.dir, 'schemas', copies[0]!))).toBe(
      planted,
    );
    expect(JSON.parse(await w.onDisk()).edges).toHaveProperty('e1');
    expect(w.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: w.storage.join(w.project.dir, 'schemas', copies[0]!),
    });
    // after a good write the base is ours: another edit makes no copy and no message
    w.session.report(null);
    w.open()
      .store.getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: http('n2') as never });
    await persistence.save();
    expect((await w.fileNames()).filter((name) => name.endsWith('.bak.json'))).toHaveLength(1);
    expect(w.session.getSnapshot().notice).toBeNull();
  });

  it('base leftover: the file of the other schema goes to a copy, the path is told (SSD-804)', async () => {
    const other = DOC('sch_deleted', { e1: [http('old')] });
    const w = await world({ index: noIndex, c: other });
    const { contracts, persistence } = w.open();

    await contracts.enter();
    expect(w.phase()).toEqual({ kind: 'ready', doc: DOC(w.alphaId, {}) });
    w.open()
      .store.getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: http('n1') as never });
    await persistence.save();
    const copies = (await w.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    const copy = w.storage.join(w.project.dir, 'schemas', copies[0]!);

    expect(await w.storage.readText(copy)).toBe(serializeContracts(other));
    expect(JSON.parse(await w.onDisk()).schemaId).toBe(w.alphaId);
    expect(w.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: copy,
      other: 'unknown',
    });
  });

  it('the file was written and only project.json failed: the repeat makes no copy of our own file', async () => {
    const w = await world({ c: null, index: noIndex });
    const { contracts, persistence } = w.open();

    await contracts.enter();
    w.open()
      .store.getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: http('n1') as never });
    // the manifest is written first by the schema part (the index changed), then by the stamp of C: fail the second
    let manifestWrites = 0;
    const original = w.storage.writeText.bind(w.storage);

    vi.spyOn(w.storage, 'writeText').mockImplementation(async (path, text) => {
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
    // the writer reads this mark: the bytes of C are on disk (linked step, С-27)
    expect(persistence.lastError).toMatchObject({ hasWrittenContracts: true });
    expect(JSON.parse(await w.onDisk()).edges).toHaveProperty('e1');
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect((await w.fileNames()).filter((name) => name.endsWith('.bak.json'))).toEqual([]);
  });

  /** Fails the stamp of C (the second write of `project.json`: the first is the index of the schema part). */
  const failStamp = (w: World, error?: Error) => {
    let manifestWrites = 0;
    const original = w.storage.writeText.bind(w.storage);

    vi.spyOn(w.storage, 'writeText').mockImplementation(async (path, text) => {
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
    const w = await world({ c: null, index: noIndex });
    const { contracts, persistence, store } = w.open();

    await contracts.enter();
    const planted = serializeContracts(DOC(w.alphaId, { e3: [http('z')] }));

    await w.storage.writeText(w.cPath, planted);
    store.getState().dispatch({ type: 'addContract', edgeId: 'e1', contract: http('n1') as never });
    failStamp(w);
    await persistence.save();
    expect(persistence.lastError).toBeInstanceOf(ProjectOpError);
    const copies = (await w.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    const copy = w.storage.join(w.project.dir, 'schemas', copies[0]!);

    expect(await w.storage.readText(copy)).toBe(planted);
    expect(w.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: copy });
    expect(JSON.parse(await w.onDisk()).edges).toHaveProperty('e1');
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect((await w.fileNames()).filter((name) => name.endsWith('.bak.json'))).toEqual(copies);
    expect(w.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: copy });
  });

  it('the stamp error names the folder, not project.json: C still counts as written, the repeat makes no copy (R1-2)', async () => {
    const w = await world({ c: null, index: noIndex });
    const { contracts, persistence, store } = w.open();

    await contracts.enter();
    store.getState().dispatch({ type: 'addContract', edgeId: 'e1', contract: http('n1') as never });
    failStamp(w, new StorageError('io', 'boom', { path: w.project.dir }));
    await persistence.save();
    expect(persistence.lastError).toBeInstanceOf(ProjectOpError);
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect((await w.fileNames()).filter((name) => name.endsWith('.bak.json'))).toEqual([]);
    expect(w.session.getSnapshot().notice).toBeNull();
  });

  it('the file failed after the copy: the base stays, the repeat keeps that copy and tells its path (the message is not lost)', async () => {
    const w = await world({ c: null, index: noIndex });
    const { contracts, persistence, store } = w.open();

    await contracts.enter();
    const planted = serializeContracts(DOC(w.alphaId, { e3: [http('z')] }));

    await w.storage.writeText(w.cPath, planted);
    store.getState().dispatch({ type: 'addContract', edgeId: 'e1', contract: http('n1') as never });
    w.storage.failOn('writeText', { match: w.cPath });
    await persistence.save();
    expect(persistence.lastError).toBeInstanceOf(ProjectOpError);
    expect(persistence.lastError).toMatchObject({ hasWrittenContracts: false });
    expect(w.session.getSnapshot().notice).toBeNull();
    const copies = (await w.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect((await w.fileNames()).filter((name) => name.endsWith('.bak.json'))).toEqual(copies);
    expect(w.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: w.storage.join(w.project.dir, 'schemas', copies[0]!),
    });
  });

  it('the file failed after the copy twice, then passed: one copy, named once the write passes (SSD-597)', async () => {
    const w = await world({ c: null, index: noIndex });
    const { contracts, persistence, store } = w.open();

    await contracts.enter();
    const planted = serializeContracts(DOC(w.alphaId, { e3: [http('z')] }));

    await w.storage.writeText(w.cPath, planted);
    store.getState().dispatch({ type: 'addContract', edgeId: 'e1', contract: http('n1') as never });
    w.storage.failOn('writeText', { match: w.cPath, times: 2 });
    await persistence.save();
    await persistence.save();
    expect(persistence.lastError).toBeInstanceOf(ProjectOpError);
    expect(w.session.getSnapshot().notice).toBeNull();
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    const copies = (await w.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    const copy = w.storage.join(w.project.dir, 'schemas', copies[0]!);

    expect(await w.storage.readText(copy)).toBe(planted);
    expect(w.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: copy });
    // after the good write the base is ours and nothing is remembered: no more copies
    store.getState().dispatch({ type: 'addContract', edgeId: 'e1', contract: http('n2') as never });
    await persistence.save();
    expect((await w.fileNames()).filter((name) => name.endsWith('.bak.json'))).toEqual(copies);
  });

  it('the file changed between the failed write and the repeat: a copy of the new bytes too, the notice names the last (SSD-597)', async () => {
    const w = await world({ c: null, index: noIndex });
    const { contracts, persistence, store } = w.open();

    await contracts.enter();
    await w.storage.writeText(w.cPath, serializeContracts(DOC(w.alphaId, { e3: [http('z')] })));
    store.getState().dispatch({ type: 'addContract', edgeId: 'e1', contract: http('n1') as never });
    w.storage.failOn('writeText', { match: w.cPath });
    await persistence.save();
    const changed = serializeContracts(DOC(w.alphaId, { e3: [http('y')] }));

    await w.storage.writeText(w.cPath, changed);
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    const copies = (await w.fileNames()).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(2);
    const texts = await Promise.all(
      copies.map((name) => w.storage.readText(w.storage.join(w.project.dir, 'schemas', name))),
    );

    expect(texts).toContain(changed);
    const notice = w.session.getSnapshot().notice;

    expect(notice).toMatchObject({ kind: 'contractsAside' });
    const named = (notice as { path: string }).path;

    expect(await w.storage.readText(named)).toBe(changed);
  });

  it('a failed copy: C is not written, the error is the error of the write, the edit stays in memory', async () => {
    const w = await world({ c: null, index: noIndex });
    const { contracts, persistence, store } = w.open();

    await contracts.enter();
    const planted = serializeContracts(DOC(w.alphaId, { e3: [http('z')] }));

    await w.storage.writeText(w.cPath, planted);
    store.getState().dispatch({ type: 'addContract', edgeId: 'e1', contract: http('n1') as never });
    w.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    await persistence.save();
    expect(persistence.lastError).toBeInstanceOf(ProjectOpError);
    expect(await w.onDisk()).toBe(planted);
    expect(store.getState().hasUnsavedContracts).toBe(true);
  });
});

describe('both parts at leaving and closing (С-15)', () => {
  it('unsavedWork and the question see an unsaved contracts part alone', async () => {
    const w = await world();

    await w.open().contracts.enter();
    editTitle(w, 'T');
    expect(w.open().store.getState().hasUnsavedSchema).toBe(false);
    expect(w.session.unsavedWork.hasUnsavedChanges()).toBe(true);
    w.session.leave();
    expect(w.session.getSnapshot().leaveQuestion).not.toBeNull();
    expect(w.onLeave).not.toHaveBeenCalled();
  });

  it('"Save" writes the contracts part, then leaves', async () => {
    const w = await world();

    await w.open().contracts.enter();
    const stamped = w.session.getSnapshot().project.manifest.schemas[0]!.updatedAt;

    editTitle(w, 'Saved title');
    w.session.leave();
    w.session.answerLeave('save');
    await settleAll();
    expect(w.onLeave).toHaveBeenCalledTimes(1);
    expect(JSON.parse(await w.onDisk()).edges.e1[0].title).toBe('Saved title');
    // the write went through the queue of the project: the stamp of `project.json` is its value now
    expect(w.session.getSnapshot().project.manifest.schemas[0]!.updatedAt).not.toBe(stamped);
  });

  it('"Don\'t save" drops both parts: nothing is written, nothing counts as unsaved', async () => {
    const w = await world();
    const before = await w.onDisk();

    await w.open().contracts.enter();
    editTitle(w, 'T');
    moveNode(w);
    const schemaWrites = w.calls('writeText', '/alpha.json').length;

    w.session.leave();
    w.session.answerLeave('discard');
    await settleAll();
    await w.session.unsavedWork.flush();
    expect(w.onLeave).toHaveBeenCalledTimes(1);
    expect(await w.onDisk()).toBe(before);
    expect(w.calls('writeText', '/alpha.json')).toHaveLength(schemaWrites);
    expect(w.session.unsavedWork.hasUnsavedChanges()).toBe(false);
  });

  it('the close of the window writes the contracts with autosave on', async () => {
    const w = await world({ autosave: true });

    await w.open().contracts.enter();
    editTitle(w, 'Closed');
    await w.session.unsavedWork.flush();
    expect(w.session.unsavedWork.hasUnsavedChanges()).toBe(false);
    expect(JSON.parse(await w.onDisk()).edges.e1[0].title).toBe('Closed');
  });

  it('dispose writes the contracts part as well (the final flush of the session)', async () => {
    const w = await world({ autosave: true });

    await w.open().contracts.enter();
    editTitle(w, 'Disposed');
    w.session.dispose();
    await settleAll();
    expect(JSON.parse(await w.onDisk()).edges.e1[0].title).toBe('Disposed');
  });
});

describe('entering right after Ctrl+S while S is written (К-08)', () => {
  it('no "Unsaved" and no second write of S', async () => {
    // the document holds two contracts for e1 while the index says one: the load changes the index of the schema
    const w = await world({
      c: ({ alpha }) => DOC(alpha, { e1: [http('c1'), http('c9')], e2: [http('c2'), http('c3')] }),
    });
    const { persistence, contracts, store } = w.open();

    moveNode(w);
    const held = w.storage.hold('writeText', (path) => path.endsWith('/alpha.json'));
    const saving = persistence.save();

    await held.reached;
    const entering = contracts.enter();

    await settleAll();
    held.release();
    await Promise.all([saving, entering]);
    expect(store.getState().contracts.kind).toBe('ready');
    expect(store.getState().schema.edges[0]!.contractCount).toBe(2);
    expect(persistence.status).toBe('saved');
    expect(persistence.hasUnsavedChanges()).toBe(false);
    expect(w.session.unsavedWork.hasUnsavedChanges()).toBe(false);
    await persistence.save();
    expect(w.calls('writeText', '/alpha.json')).toHaveLength(1);
    expect(w.calls('writeText', '.contracts.json')).toEqual([]);
  });
});

describe('readForExport', () => {
  it('ready: the document of the store, with its unsaved edits, no read', async () => {
    const w = await world();
    const { contracts } = w.open();

    await contracts.enter();
    editTitle(w, 'Draft');
    const reads = w.calls('readText', '.contracts.json').length;
    const result = await contracts.readForExport();

    expect(result.ok && result.value).toBe((w.phase() as { doc: ContractsFile }).doc);
    expect(w.calls('readText', '.contracts.json')).toHaveLength(reads);
  });

  it('not loaded: reads around the store and leaves the phase alone', async () => {
    const w = await world();
    const result = await w.open().contracts.readForExport();

    expect(result).toEqual({ ok: true, value: DOC(w.alphaId) });
    expect(w.phase().kind).toBe('unloaded');
  });

  it('no file and no promise: null; no file while the index promises: not_found with the path', async () => {
    const none = await world({ c: null, index: { e1: 0, e2: 0 } });

    expect(await none.open().contracts.readForExport()).toEqual({ ok: true, value: null });
    const promised = await world({ c: null });

    expect(await promised.open().contracts.readForExport()).toEqual({
      ok: false,
      error: { code: 'not_found', path: promised.cPath },
    });
  });

  it('the blocking outcomes are errors with the path', async () => {
    const corrupt = await world({ c: 'not json' });
    const bad = await corrupt.open().contracts.readForExport();

    expect(!bad.ok && bad.error).toMatchObject({ code: 'corrupt', path: corrupt.cPath });
    const newer = await world({ c: JSON.stringify({ ...DOC('x'), formatVersion: 99 }) });
    const tooNew = await newer.open().contracts.readForExport();

    expect(!tooNew.ok && tooNew.error).toMatchObject({ code: 'newer_version', path: newer.cPath });
    const taken = await world({ conflict: true, c: null });
    const conflict = await taken.open().contracts.readForExport();

    expect(!conflict.ok && conflict.error).toMatchObject({
      code: 'contracts_path_conflict',
      path: taken.cPath,
    });
    const foreign = await world({ second: true, c: ({ beta }) => DOC(beta) });
    const other = await foreign.open().contracts.readForExport();

    expect(!other.ok && other.error).toMatchObject({
      code: 'schema_mismatch',
      path: foreign.cPath,
      schemaId: foreign.betaId,
    });
  });
});

describe('the fixture', () => {
  it('control: the file the tests plant is a document of this schema for `loadContracts`', async () => {
    const w = await world();
    const loaded = unwrap(
      await loadContracts({ adapter: w.storage, project: w.project }, w.alphaId),
    );

    expect(loaded.kind).toBe('ours');
  });
});

describe('the base `ours` remembers its file (SSD-789)', () => {
  it('the path of the schema was corrected onto the contracts of another schema: the write is refused', async () => {
    const w = await world({ second: true });
    const { contracts, persistence } = w.open();

    await contracts.enter();
    const schemas = (name: string) => w.storage.join(w.project.dir, 'schemas', name);
    const manifest = w.storage.join(w.project.dir, 'project.json');
    const theirs = serializeContracts(DOC(w.betaId));
    // elsewhere: the schema files were swapped and project.json corrected, the contracts files stayed
    const raw = JSON.parse(await w.storage.readText(manifest)) as { schemas: { file: string }[] };
    const [alpha, beta] = raw.schemas;

    [alpha!.file, beta!.file] = [beta!.file, alpha!.file];
    await w.storage.writeText(manifest, JSON.stringify(raw));
    await w.storage.writeText(schemas('beta.contracts.json'), theirs);
    const ours = await w.onDisk();

    editTitle(w, 'New');
    await persistence.save();

    expect(await w.storage.readText(schemas('beta.contracts.json'))).toBe(theirs);
    expect(await w.onDisk()).toBe(ours);
    expect(persistence.hasSettledContracts()).toBe(false);
  });
});

describe('after a refusal the file is read before every write until one passes (G-39)', () => {
  const entered = async () => {
    const w = await world({ second: true });

    await w.open().contracts.enter();
    const theirs = serializeContracts(DOC(w.betaId));
    const manifest = w.storage.join(w.project.dir, 'project.json');

    return { w, theirs, manifest };
  };

  /** Runs `act` right after each of the next `times` writes of the contracts of Alpha. */
  const afterWrites = (w: World, times: number, act: () => Promise<void>) => {
    const real = w.storage.writeText.bind(w.storage);
    let left = times;

    w.storage.writeText = async (path, text) => {
      await real(path, text);

      if (path === w.cPath && left > 0) {
        left -= 1;
        await act();
      }
    };
  };

  const dropEntry = async (w: World, manifest: string) => {
    const raw = JSON.parse(await w.storage.readText(manifest)) as { schemas: { id: string }[] };

    raw.schemas = raw.schemas.filter((entry) => entry.id !== w.alphaId);
    await w.storage.inner.writeText(manifest, JSON.stringify(raw));
  };

  const readsOfC = (w: World, from: number) =>
    w.storage.log.slice(from).filter((c) => c.path === w.cPath && c.op.startsWith('read')).length;

  it('schema_mismatch: the next save does not write over the file either', async () => {
    const { w, theirs, manifest } = await entered();
    const { persistence } = w.open();

    afterWrites(w, 1, async () => {
      await dropEntry(w, manifest);
      await w.storage.inner.writeText(w.cPath, theirs);
    });
    editTitle(w, 'New');
    await persistence.save();
    expect(persistence.lastError).toMatchObject({ projectError: { code: 'schema_mismatch' } });

    await persistence.save();
    expect(persistence.lastError).toMatchObject({ projectError: { code: 'schema_mismatch' } });
    expect(await w.onDisk()).toBe(theirs);

    // the file is taken away: the write passes, and after it nothing is read any more
    await w.storage.remove(w.cPath);
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    const mark = w.storage.log.length;

    editTitle(w, 'Newer');
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect(readsOfC(w, mark)).toBe(0);
  });

  it('io on project.json with nothing written: what appeared meanwhile is read, not written over', async () => {
    const { w, theirs, manifest } = await entered();
    const { persistence } = w.open();

    afterWrites(w, 2, async () => {
      await dropEntry(w, manifest);
      await w.storage.inner.remove(w.cPath);
    });
    editTitle(w, 'New');
    await persistence.save();
    expect(persistence.lastError).toMatchObject({
      projectError: { code: 'io', path: manifest },
      hasWrittenContracts: false,
    });

    await w.storage.inner.writeText(w.cPath, theirs);
    await persistence.save();
    expect(persistence.lastError).toMatchObject({ projectError: { code: 'schema_mismatch' } });
    expect(await w.onDisk()).toBe(theirs);
  });

  it('newer_version on the repeat: the next save does not write over the newer file', async () => {
    const { w, manifest } = await entered();
    const { persistence } = w.open();
    const newer = JSON.stringify({ formatVersion: 99, schemaId: 'sch_gone', edges: {} });

    afterWrites(w, 1, async () => {
      await dropEntry(w, manifest);
      await w.storage.inner.writeText(w.cPath, newer);
    });
    editTitle(w, 'New');
    await persistence.save();
    expect(persistence.lastError).toMatchObject({ projectError: { code: 'newer_version' } });

    await persistence.save();

    expect(persistence.lastError).toMatchObject({ projectError: { code: 'newer_version' } });
    expect(await w.onDisk()).toBe(newer);
  });

  /** The read of `project.json` that stamps the write passes, the first one of the repeat fails. */
  const failReadOfRepeat = (w: World, manifest: string) => {
    const real = w.storage.readText.bind(w.storage);
    let reads = 0;

    w.storage.readText = (path) =>
      path === manifest && ++reads === 2
        ? Promise.reject(new StorageError('io', 'Injected readText failure', { path }))
        : real(path);
  };

  it.each([
    ['another schema of the project', true],
    ['a schema that is not in the project', false],
  ])(
    'project.json not read on the repeat, the file of %s at the path: not lost',
    async (_title, live) => {
      const { w, manifest } = await entered();
      const { persistence } = w.open();
      const other = serializeContracts(DOC(live ? w.betaId : 'sch_gone'));

      afterWrites(w, 1, async () => {
        await dropEntry(w, manifest);
        await w.storage.inner.writeText(w.cPath, other);
        failReadOfRepeat(w, manifest);
      });
      editTitle(w, 'New');
      await persistence.save();
      expect(persistence.lastError).toMatchObject({
        projectError: { code: 'manifest_unreadable' },
      });

      await persistence.save();

      // the bytes are still there: at their place, or in the copy made before the write
      const names = (await w.fileNames()).filter(
        (name) => name === 'alpha.contracts.json' || name.endsWith('.bak.json'),
      );
      const texts = await Promise.all(
        names.map((name) => w.storage.readText(w.storage.join(w.project.dir, 'schemas', name))),
      );

      expect(texts).toContain(other);

      if (live) {
        expect(await w.onDisk()).toBe(other);
      }
    },
  );

  it('no space on the repeat: the next save reads the file before it writes', async () => {
    const { w, manifest } = await entered();
    const { persistence } = w.open();

    afterWrites(w, 1, async () => {
      await dropEntry(w, manifest);
      await w.storage.inner.remove(w.cPath);
      w.storage.failOn('writeText', { match: w.cPath });
    });
    editTitle(w, 'New');
    await persistence.save();
    expect(persistence.lastError).toMatchObject({ projectError: { code: 'io', path: w.cPath } });

    const mark = w.storage.log.length;

    await persistence.save();

    expect(persistence.lastError).toBeNull();
    expect(w.storage.log.slice(mark).find((c) => c.path === w.cPath)?.op).toBe('readBytes');
  });

  it.each([
    ['the write of the contracts fails', 'writeText'],
    ['project.json is not read on the first pass', 'readText'],
  ] as const)('an ordinary refusal (%s) leaves the base: nothing is read', async (_title, op) => {
    const { w, manifest } = await entered();
    const { persistence } = w.open();

    w.storage.failOn(op, { match: op === 'writeText' ? w.cPath : manifest });
    editTitle(w, 'New');
    await persistence.save();
    expect(persistence.lastError).toBeInstanceOf(ProjectOpError);

    const mark = w.storage.log.length;

    await persistence.save();

    expect(persistence.lastError).toBeNull();
    expect(readsOfC(w, mark)).toBe(0);
  });
});

describe('after a repeat that was refused (SSD-864)', () => {
  const manifestOf = (w: World) => w.storage.join(w.project.dir, 'project.json');
  const schemaFile = (w: World, name: string) => w.storage.join(w.project.dir, 'schemas', name);
  const copiesOf = async (w: World) =>
    (await w.fileNames())
      .filter((name) => name.endsWith('.bak.json'))
      .map((name) => schemaFile(w, name));
  /** Runs `act` right after the next write of the contracts of Alpha. */
  const afterWrite = (w: World, act: () => Promise<void>) => {
    const real = w.storage.writeText.bind(w.storage);
    let armed = true;

    w.storage.writeText = async (path, text) => {
      await real(path, text);

      if (path === w.cPath && armed) {
        armed = false;
        await act();
      }
    };
  };

  const readEntries = async (w: World) =>
    JSON.parse(await w.storage.inner.readText(manifestOf(w))) as Project['manifest'];
  /** Another program takes the entry of Alpha and its schema file away; the answer puts both back. */
  const takeAway = async (w: World) => {
    const { inner } = w.storage;
    const manifest = await inner.readText(manifestOf(w));
    const schema = await inner.readText(schemaFile(w, 'alpha.json'));
    const raw = await readEntries(w);

    raw.schemas = raw.schemas.filter((entry) => entry.id !== w.alphaId);
    await inner.writeText(manifestOf(w), JSON.stringify(raw));
    await inner.remove(schemaFile(w, 'alpha.json'));

    return async () => {
      await inner.writeText(manifestOf(w), manifest);
      await inner.writeText(schemaFile(w, 'alpha.json'), schema);
    };
  };

  /** The schema file alone goes under a new name, where the contracts cannot be written. */
  const moveSchema = async (w: World) => {
    const { inner } = w.storage;
    const moved = schemaFile(w, 'moved.json');

    await inner.writeText(moved, await inner.readText(schemaFile(w, 'alpha.json')));
    await inner.remove(schemaFile(w, 'alpha.json'));
    const raw = await readEntries(w);

    raw.schemas = raw.schemas.map((entry) =>
      entry.id === w.alphaId ? { ...entry, file: 'schemas/moved.json' } : entry,
    );
    await inner.writeText(manifestOf(w), JSON.stringify(raw));
    w.storage.failOn('writeText', { match: schemaFile(w, 'moved.contracts.json') });
  };

  const addContract = (w: World, id: string) =>
    w
      .open()
      .store.getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: http(id) as never });

  describe.each(['a write', '"Start over"'] as const)('%s answered "written"', (operation) => {
    it.each([
      ['schema_mismatch', 'of another live schema'],
      ['newer_version', 'of a newer version'],
    ])('%s: the next write does not overwrite a file %s put at the path', async (code) => {
      const w = await world({ second: true, ...(operation === 'a write' ? {} : { c: 'x' }) });
      const { contracts, persistence } = w.open();

      await contracts.enter();
      let restore = async () => {};

      afterWrite(w, async () => {
        restore = await takeAway(w);
        w.storage.failOn('writeText', { match: w.cPath });
      });

      if (operation === 'a write') {
        editTitle(w, 'New');
        await persistence.save();
        expect(persistence.lastError).toMatchObject({ hasWrittenContracts: true });
      } else {
        expect(await contracts.startOver()).not.toBeNull();
      }

      w.storage.clearFailures();
      await restore();
      const theirs =
        code === 'schema_mismatch'
          ? serializeContracts(DOC(w.betaId))
          : JSON.stringify({ formatVersion: 99, schemaId: w.betaId, edges: {} });

      await w.storage.inner.writeText(w.cPath, theirs);

      addContract(w, 'n1');
      await persistence.save();

      expect(await w.onDisk()).toBe(theirs);
      expect(persistence.lastError).toMatchObject({ projectError: { code } });
    });
  });

  it.each(['passes', 'fails at project.json only'])(
    'a write answered "not written" after a copy: the next one, which %s, names that copy, once',
    async (next) => {
      const w = await world({ c: null, index: { e1: 0, e2: 0 } });
      const { contracts, persistence } = w.open();

      await contracts.enter();
      await w.storage.writeText(w.cPath, 'not json');
      addContract(w, 'n1');
      afterWrite(w, () => moveSchema(w));
      await persistence.save();
      expect(persistence.lastError).toMatchObject({ hasWrittenContracts: false });
      expect(w.session.getSnapshot().notice).toBeNull();
      const copies = await copiesOf(w);

      expect(copies).toHaveLength(1);

      if (next !== 'passes') {
        w.storage.failOn('writeText', { match: manifestOf(w) });
      }

      await persistence.save();

      expect(await copiesOf(w)).toEqual(copies);
      expect(w.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: copies[0],
        other: 'unknown',
      });
      w.session.report(null);
      addContract(w, 'n2');
      await persistence.save();
      expect(persistence.lastError).toBeNull();
      expect(w.session.getSnapshot().notice).toBeNull();
    },
  );

  it('"Start over" answered "not written" after a copy: the next one makes none and names that copy, once', async () => {
    const w = await world({ c: 'not json' });
    const { contracts, persistence } = w.open();

    await contracts.enter();
    let restore = async () => {};

    afterWrite(w, async () => {
      restore = await takeAway(w);
      await w.storage.inner.remove(w.cPath);
    });
    expect(await contracts.startOver()).toBeNull();
    expect(w.session.getSnapshot().notice).toBeNull();
    const copies = await copiesOf(w);

    expect(copies).toHaveLength(1);
    await restore();

    expect(await contracts.startOver()).toEqual({ copy: copies[0] });

    expect(await copiesOf(w)).toEqual(copies);
    expect(w.session.getSnapshot().notice).toEqual({
      kind: 'contractsStartedOver',
      path: copies[0],
    });
    w.session.report(null);
    addContract(w, 'n1');
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect(w.session.getSnapshot().notice).toBeNull();
  });

  it('the next write takes the same copy for the same bytes: one message, and none after it', async () => {
    const w = await world({ c: null, index: { e1: 0, e2: 0 } });
    const { contracts, persistence } = w.open();

    await contracts.enter();
    await w.storage.writeText(w.cPath, 'not json');
    addContract(w, 'n1');
    let restore = async () => {};

    afterWrite(w, async () => {
      restore = await takeAway(w);
      await w.storage.inner.writeText(w.cPath, 'not json');
      w.storage.failOn('writeText', { match: w.cPath });
    });
    await persistence.save();
    expect(persistence.lastError).toMatchObject({ hasWrittenContracts: false });
    expect(w.session.getSnapshot().notice).toBeNull();
    const copies = await copiesOf(w);

    expect(copies).toHaveLength(1);
    w.storage.clearFailures();
    await restore();

    await persistence.save();

    expect(persistence.lastError).toBeNull();
    expect(await copiesOf(w)).toEqual(copies);
    expect(w.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: copies[0],
      other: 'unknown',
    });
    w.session.report(null);
    addContract(w, 'n2');
    await persistence.save();
    expect(w.session.getSnapshot().notice).toBeNull();
  });
});

describe('startOver: a refused read is told, a refused write is left to the panel (SSD-835)', () => {
  it.each([
    ['the sheet file', (w: Awaited<ReturnType<typeof world>>) => w.cPath.replace('.contracts', '')],
    ['the contracts file', (w: Awaited<ReturnType<typeof world>>) => w.cPath],
  ])('%s cannot be read: told with its path', async (_label, pathOf) => {
    const w = await world({ c: 'not json' });
    const { contracts } = w.open();

    await contracts.enter();
    const path = pathOf(w);

    w.storage.failOn('readBytes', { match: path });
    const refused = vi.fn();

    expect(await contracts.startOver(refused)).toBeNull();
    expect(refused).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'io', isReading: true, path }),
    );
  });

  it('the copy cannot be written: nothing is told', async () => {
    const w = await world({ c: 'not json' });
    const { contracts } = w.open();

    await contracts.enter();
    w.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    const refused = vi.fn();

    expect(await contracts.startOver(refused)).toBeNull();
    expect(refused).not.toHaveBeenCalled();
  });
});

describe('the save of a removed schema with nothing edited only adds what the disk lacks (SSD-835, G-53)', () => {
  /** Alpha is taken out of the project, record and files; the window learns of it. */
  async function lost(loaded: boolean) {
    const w = await world({ second: true, c: ({ alpha }) => DOC(alpha) });
    const { dir } = w.session.getSnapshot().project;
    const disk = w.storage.inner;
    const path = {
      manifest: `${dir}/project.json`,
      sheet: `${dir}/schemas/alpha.json`,
      contracts: `${dir}/${contractsFileOf('schemas/alpha.json')}`,
    };
    const manifest = await disk.readText(path.manifest);
    const sheet = await disk.readText(path.sheet);
    const contracts = await disk.readText(path.contracts);

    if (loaded) {
      await w.open().contracts.enter();
      expect(w.phase().kind).toBe('ready');
    }

    const raw = JSON.parse(manifest) as { schemas: { id: string }[] };

    raw.schemas = raw.schemas.filter((e) => e.id !== w.alphaId);
    await disk.writeText(path.manifest, JSON.stringify(raw));
    await disk.remove(path.sheet);
    await disk.remove(path.contracts);
    await w.session.rename(w.betaId, 'Other');
    expect(w.session.getSnapshot().removed.has(w.alphaId)).toBe(true);
    const other = {
      sheet: sheet.replace('"Alpha"', '"Returned"'),
      contracts: contracts.replaceAll('/x', '/returned'),
    };
    const press = () => w.open().persistence.save();
    const status = () => w.open().persistence.status;
    /** The press whose write of `project.json` is refused. */
    const refused = async () => {
      w.storage.failOn('writeText', { match: path.manifest });
      await press();
      expect(status()).toBe('error');
    };

    const bring = async (files: ('sheet' | 'contracts')[], record = false) => {
      for (const file of files) {
        await disk.writeText(path[file], other[file]);
      }

      if (record) {
        await disk.writeText(path.manifest, manifest);
      }
    };

    const read = (file: keyof typeof path) => disk.readText(path[file]);
    const listed = async () =>
      (JSON.parse(await read('manifest')) as { schemas: { id: string }[] }).schemas.some(
        (e) => e.id === w.alphaId,
      );

    return { w, disk, path, other, press, refused, bring, read, listed, status };
  }

  it.each([true, false])(
    'refused half way, then all of it came back: nothing changes (contracts loaded: %s)',
    async (loaded) => {
      const s = await lost(loaded);

      await s.refused();
      await s.bring(['sheet', 'contracts'], true);
      const record = await s.read('manifest');

      await s.press();
      expect(await s.read('sheet')).toBe(s.other.sheet);
      expect(await s.read('contracts')).toBe(s.other.contracts);
      expect(await s.read('manifest')).toBe(record);
      expect(s.status()).toBe('saved');
      expect(s.w.session.getSnapshot().removed.size).toBe(0);
      expect((await s.disk.list(`${s.w.session.getSnapshot().project.dir}/schemas`)).length).toBe(
        3,
      );
    },
  );

  it('the files alone came back: the record is written, they stay', async () => {
    const s = await lost(true);

    await s.bring(['sheet', 'contracts']);
    await s.press();
    expect(await s.listed()).toBe(true);
    expect(await s.read('sheet')).toBe(s.other.sheet);
    expect(await s.read('contracts')).toBe(s.other.contracts);
    expect(s.status()).toBe('saved');
    expect(s.w.session.getSnapshot().project.manifest.schemas).toHaveLength(2);
    expect(s.w.session.getSnapshot().returned).toEqual([]);
  });

  it('the sheet alone came back: the loaded contracts are written beside it', async () => {
    const s = await lost(true);

    await s.bring(['sheet']);
    await s.press();
    expect(await s.listed()).toBe(true);
    expect(await s.read('sheet')).toBe(s.other.sheet);
    expect(await s.read('contracts')).toContain('/x');
    expect(s.status()).toBe('saved');
  });

  it('refused and nothing came back: the next press adds the rest and keeps the written sheet', async () => {
    const s = await lost(true);

    await s.refused();
    await s.press();
    expect(await s.listed()).toBe(true);
    expect(await s.read('contracts')).toContain('/x');
    expect(s.status()).toBe('saved');
    // the one of the first press
    expect(s.w.calls('writeText', s.path.sheet)).toHaveLength(1);
    expect(s.w.session.getSnapshot().returned).toEqual([]);
  });

  it('refused on the record alone: no file is touched, and the next press writes it', async () => {
    const s = await lost(true);

    await s.bring(['sheet', 'contracts']);
    await s.refused();
    expect(await s.listed()).toBe(false);
    await s.press();
    expect(await s.listed()).toBe(true);
    expect(await s.read('sheet')).toBe(s.other.sheet);
    expect(await s.read('contracts')).toBe(s.other.contracts);
    expect(s.status()).toBe('saved');
  });

  it('edited between the presses: the save is the usual one', async () => {
    const s = await lost(true);

    await s.refused();
    await s.bring(['sheet', 'contracts'], true);
    moveNode(s.w);
    await s.press();
    expect(await s.read('sheet')).not.toContain('"Returned"');
    // the contracts of the window replace those that came back, after a copy (FR-3 of SSD-798)
    expect(await s.read('contracts')).not.toContain('/returned');
    expect((await s.disk.list(`${s.w.session.getSnapshot().project.dir}/schemas`)).length).toBe(4);
  });

  it('an edit undone to the pressed state is no edit', async () => {
    const s = await lost(true);

    await s.refused();
    await s.bring(['sheet', 'contracts'], true);
    const store = s.w.open().store;

    moveNode(s.w);
    store.getState().undo();
    await s.press();
    expect(await s.read('sheet')).toBe(s.other.sheet);
    expect(await s.read('contracts')).toBe(s.other.contracts);
  });

  const DAMAGED = '<<<<<<< HEAD\n{"id": "sc';
  const names = async (s: Awaited<ReturnType<typeof lost>>) =>
    (await s.disk.list(`${s.w.session.getSnapshot().project.dir}/schemas`)).map((e) => e.name);
  const copies = async (s: Awaited<ReturnType<typeof lost>>) =>
    (await names(s)).filter((name) => name.endsWith('.bak.json'));
  /** A circle of the schema and the contracts never lets a timer run: stop it. */
  const guard = (s: Awaited<ReturnType<typeof lost>>) => {
    const { log } = s.w.storage;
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
  const named = async (s: Awaited<ReturnType<typeof lost>>) => {
    const raw = JSON.parse(await s.read('manifest')) as {
      schemas: { id: string; file: string }[];
    };
    const { file } = raw.schemas.find((e) => e.id === s.w.alphaId)!;

    return s.disk.readText(`${s.w.session.getSnapshot().project.dir}/${file}`);
  };

  it.each(['entry', 'no entry', 'no project.json'])(
    'a sheet file that does not say whose it is is not X (G-57): %s',
    async (how) => {
      const s = await lost(true);

      await s.disk.writeText(s.path.sheet, DAMAGED);
      await s.bring(['contracts'], how === 'entry');

      if (how === 'no project.json') {
        await s.disk.remove(s.path.manifest);
      }

      guard(s);
      await s.press();
      expect(s.status()).toBe('saved');
      expect(JSON.parse(await named(s))).toMatchObject({ id: s.w.alphaId });

      if (how === 'no entry') {
        expect(await s.read('sheet')).toBe(DAMAGED);
      }
    },
  );

  it('a damaged sheet, project.json refused: the next press passes', async () => {
    const s = await lost(true);

    await s.disk.writeText(s.path.sheet, DAMAGED);
    await s.bring(['contracts'], true);
    guard(s);
    await s.refused();
    await s.press();
    expect(s.status()).toBe('saved');
    expect(JSON.parse(await named(s))).toMatchObject({ id: s.w.alphaId });
    expect(await s.read('contracts')).toBe(s.other.contracts);
  });

  it('no sheet, other contracts beside: they are copied, then written from the window (G-56)', async () => {
    const s = await lost(true);

    await s.bring(['contracts']);
    await s.press();
    expect(s.status()).toBe('saved');
    expect(await s.read('contracts')).not.toContain('/returned');
    const [copy, ...more] = await copies(s);

    expect(more).toEqual([]);
    const dir = s.w.session.getSnapshot().project.dir;

    expect(await s.disk.readText(`${dir}/schemas/${copy}`)).toBe(s.other.contracts);
  });

  it('the write of those contracts refused: the next press makes no second copy', async () => {
    const s = await lost(true);

    await s.bring(['contracts']);
    s.w.storage.failOn('writeText', { match: s.path.contracts });
    await s.press();
    expect(s.status()).toBe('error');
    await s.press();
    expect(s.status()).toBe('saved');
    expect(await s.read('contracts')).not.toContain('/returned');
    expect(await copies(s)).toHaveLength(1);
  });
});

describe('the contracts of an edge that is not in the schema (SSD-893)', () => {
  const edges = { e1: [http('c1')], gone: [http('g')] };
  const entered = async (list: Record<string, unknown[]> = edges, autosave = false) => {
    const w = await world({
      autosave,
      index: { e1: 1, e2: 0 },
      c: ({ alpha }) => DOC(alpha, list),
    });
    const there = await w.storage.inner.readText(w.cPath);

    await w.open().contracts.enter();
    const copies = async () => (await w.fileNames()).filter((n) => n.endsWith('.bak.json'));
    const save = async (title: string) => {
      editTitle(w, title);
      await w.open().persistence.save();
    };

    return { w, there, copies, save };
  };

  const path = (w: World, name: string) => w.storage.join(w.project.dir, 'schemas', name);
  const reads = (w: World) =>
    w.calls('readText', '.contracts.json').length + w.calls('readBytes', '.contracts.json').length;

  it('the first write copies the file and tells it once; later writes read and copy nothing', async () => {
    const { w, there, copies, save } = await entered();

    await save('one');
    const [copy] = await copies();

    expect(await w.storage.readText(path(w, copy!))).toBe(there);
    expect(w.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: path(w, copy!),
      hasDropped: true,
    });
    expect(Object.keys(JSON.parse(await w.storage.inner.readText(w.cPath)).edges)).toEqual(['e1']);
    w.session.report(null);
    await save('two');
    expect(await copies()).toHaveLength(1);
    expect(w.session.getSnapshot().notice).toBeNull();
    // the load, and one read before each of the two writes
    expect(reads(w)).toBe(3);
  });

  it('the copy put back over the file is copied again before the next write', async () => {
    const { w, there, copies, save } = await entered();

    await save('one');
    await w.storage.inner.writeText(w.cPath, there);
    await save('two');
    expect(await copies()).toHaveLength(2);
    expect(w.session.getSnapshot().notice).toMatchObject({ hasDropped: true });
  });

  it('a copy that fails keeps the file; the repeat makes it', async () => {
    const { w, there, copies, save } = await entered();

    w.storage.failOn('writeBytes', { match: (p) => p.endsWith('.bak.json') });
    await save('one');
    expect(await w.storage.inner.readText(w.cPath)).toBe(there);
    expect(w.open().persistence.status).toBe('error');
    await w.open().persistence.save();
    expect(await copies()).toHaveLength(1);
    expect(Object.keys(JSON.parse(await w.storage.inner.readText(w.cPath)).edges)).toEqual(['e1']);
  });

  it('a write that fails after the copy tells it, with its reason, when the repeat lands', async () => {
    const { w, copies, save } = await entered();

    w.storage.failOn('writeText', { match: (p) => p === w.cPath });
    await save('one');
    expect(w.session.getSnapshot().notice).toBeNull();
    await w.open().persistence.save();
    expect(await copies()).toHaveLength(1);
    expect(w.session.getSnapshot().notice).toMatchObject({ hasDropped: true });
  });

  it('nothing to lose: one read, one write per save, no copy', async () => {
    const { w, copies, save } = await entered({ e1: [http('c1')], gone: [] });

    await save('one');
    await save('two');
    expect(await copies()).toEqual([]);
    expect(reads(w)).toBe(1);
  });

  it('an edge removed in this session is not one to copy, though the file is read', async () => {
    const { w, copies, save } = await entered({
      e1: [http('c1')],
      e2: [http('c2')],
      gone: [http('g')],
    });

    await save('one');
    w.session.report(null);
    w.open()
      .store.getState()
      .dispatch({ type: 'removeEdges', ids: ['e2'] });
    await save('two');
    expect(await copies()).toHaveLength(1);
  });
});

describe('whose the copied file was (SSD-968)', () => {
  const beta = { owner: 'Beta', file: 'beta.contracts.json' };
  const noIndex = { e1: 0, e2: 0 };

  type World = Awaited<ReturnType<typeof world>>;
  const copiesOf = async (w: World) =>
    (await w.fileNames())
      .filter((name) => name.endsWith('.bak.json'))
      .map((name) => w.storage.join(w.project.dir, 'schemas', name));
  const addContract = (w: World, id: string) =>
    w
      .open()
      .store.getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: http(id) as never });
  const own = (w: Awaited<ReturnType<typeof world>>) => DOC(w.alphaId, { e1: [http('theirs')] });

  it.each([
    ['of a schema of the project', (w) => serializeContracts(DOC(w.betaId)), beta],
    [
      'of a schema of the project, broken',
      (w) => JSON.stringify({ schemaId: w.betaId, edges: 5 }),
      beta,
    ],
    ['of a schema that is not there', () => serializeContracts(DOC('sch_gone')), 'unknown'],
    ['not JSON', () => 'not json', 'unknown'],
    ['a schema file', (w) => JSON.stringify({ id: w.betaId, nodes: [] }), 'unknown'],
    ['an id that did not decode', (w) => `{"schemaId":"${w.betaId}\uFFFD"}`, 'unknown'],
    ['its own', (w) => serializeContracts(own(w)), undefined],
    ['its own, broken', (w) => JSON.stringify({ schemaId: w.alphaId, edges: 5 }), undefined],
  ] as [string, (w: Awaited<ReturnType<typeof world>>) => string, unknown][])(
    'a write over a file %s',
    async (_, there, other) => {
      const w = await world({ second: true, c: null, index: noIndex });
      const { contracts, persistence } = w.open();

      await contracts.enter();
      const text = there(w);

      await w.storage.writeText(w.cPath, text);
      addContract(w, 'n1');
      await persistence.save();
      const [copy] = await copiesOf(w);

      expect(await w.storage.readText(copy!)).toBe(text);
      expect(w.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: copy,
        ...(other !== undefined && { other }),
      });
    },
  );

  it('the write failed after the copy: the owner waits with the path, the file gone by then', async () => {
    const w = await world({ second: true, c: null, index: noIndex });
    const { contracts, persistence } = w.open();

    await contracts.enter();
    await w.storage.writeText(w.cPath, serializeContracts(DOC(w.betaId)));
    addContract(w, 'n1');
    w.storage.failOn('writeText', { match: w.cPath });
    await persistence.save();
    expect(w.session.getSnapshot().notice).toBeNull();
    w.storage.clearFailures();
    await w.storage.remove(w.cPath);
    await persistence.save();
    const copies = await copiesOf(w);

    expect(copies).toHaveLength(1);
    expect(w.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: copies[0],
      other: beta,
    });
  });

  it.each([
    ['not found, a file of another schema appeared', null, 'beta', 'contractsStartedOver'],
    ['not found, a file of nobody appeared', null, 'gone', 'contractsAside'],
    ['corrupt, a file of nobody', 'not json', null, 'contractsStartedOver'],
  ] as const)('"Start over" on %s', async (_, c, appears, kind) => {
    const w = await world({ second: true, c });
    const { contracts } = w.open();

    await contracts.enter();

    if (appears !== null) {
      await w.storage.writeText(
        w.cPath,
        serializeContracts(DOC(appears === 'beta' ? w.betaId : 'sch_gone')),
      );
    }

    const started = await contracts.startOver();

    expect(w.session.getSnapshot().notice).toEqual({
      kind,
      path: started!.copy,
      ...(appears === 'beta' && { other: beta }),
    });
  });

  it('"Start over" on its own file with an edge the schema does not have: the plain message (G-12)', async () => {
    const w = await world({ c: 'not json' });
    const { contracts } = w.open();

    await contracts.enter();
    await w.storage.writeText(w.cPath, serializeContracts(DOC(w.alphaId, { gone: [http('x')] })));
    const started = await contracts.startOver();

    expect(w.session.getSnapshot().notice).toEqual({
      kind: 'contractsStartedOver',
      path: started!.copy,
    });
  });
});
