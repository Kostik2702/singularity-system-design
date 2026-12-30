import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { serializeContracts } from '@/storage/serialization';
import { loadContracts } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { nextTask } from '@/storage/testing/tasks';
import { createHttpEntry } from '@/model/fixtures-contracts';
import {
  docOf,
  type Options,
  createWorld,
  type World,
  editTitle,
  moveNode,
} from '@/features/editor/screen/testing/contracts-world';

afterEach(() => vi.restoreAllMocks());

describe('a session that does not enter the contracts', () => {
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

  it('leave while loading: phase unloaded, the late result never reaches the store', async () => {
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

  it('the result of a session that went away is dropped', async () => {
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

  it('the late result of a cancelled load does not change the base of the write', async () => {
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

  it('leave keeps the document while its write runs, although the store would release it', async () => {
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

describe('the release after a write that the leave found running', () => {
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

  it('a session that went away while the release was armed: what settles in its store is not released', async () => {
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

describe('both parts at leaving and closing', () => {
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
    // A slow write of the contracts yields between its parts, so the leave is more than one turn away
    await vi.waitFor(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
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

    await vi.waitFor(async () => {
      expect(JSON.parse(await world.onDisk()).edges.e1[0].title).toBe('Disposed');
    });
  });
});

describe('entering right after Ctrl+S while the schema file is written', () => {
  it('no "Unsaved" and no second write of the schema file', async () => {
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
