// @vitest-environment node
// SSD-903 (tester): the notice "Unsaved changes could not be saved" lives only while the open schema has unsaved
// changes. S-1 and S-3 to S-8 through the public Session API on a scripted storage; S-2 (the switch of autosave)
// is in tests/e2e/save/unsaved-notice.spec.ts. Expectations are typed from the scenarios by hand.
import { describe, expect, it, vi } from 'vitest';
import { blankSchema } from '@/model/fixtures';
import { serializeContracts, serializeSchema } from '@/storage/serialization';
import {
  docOf,
  editTitle,
  http,
  addContract,
  moveNode,
  settleAll,
  createWorld,
  type World,
  type WorldOptions,
} from '@tests/editor/session-contracts/support';

const UNSAVED = { kind: 'unsaved' };

function until(check: () => void) {
  return vi.waitFor(check, { timeout: 5000, interval: 5 });
}

function snapshot(world: World) {
  return world.session.getSnapshot();
}

function notice(world: World) {
  return snapshot(world).notice;
}

function status(world: World) {
  return world.open().persistence.status;
}

function save(world: World) {
  return world.open().persistence.save();
}

function manifestOf(world: World) {
  return world.storage.join(world.project.dir, 'project.json');
}

function isSheet(world: World) {
  return (path: string) => path === world.schemaPath;
}

function nodeX(text: string) {
  return (JSON.parse(text) as { layout: { nodes: Record<string, { x: number }> } }).layout.nodes.a!
    .x;
}

async function titleOnDisk(world: World) {
  return (JSON.parse(await world.onDisk()) as { edges: { e1: { title?: string }[] } }).edges.e1[0]!
    .title;
}

/** "Back to the projects", "Save" in the question. */
async function leaveAndSave(world: World) {
  world.session.leave();
  await until(() => expect(snapshot(world).leaveQuestion).not.toBeNull());
  world.session.answerLeave('save');
  await until(() => expect(snapshot(world).isBusy).toBe(false));
}

/** An edit of the sheet, the way out with "save", the write of `path` refused until `clearFailures`. */
async function refused(options: WorldOptions = { beta: true }, path?: (world: World) => string) {
  const world = await createWorld(options);

  moveNode(world, 40);
  const target = path?.(world) ?? world.schemaPath;

  world.storage.failOn('writeText', { match: (filePath) => filePath === target, times: Infinity });
  await leaveAndSave(world);
  expect(notice(world)).toEqual(UNSAVED);
  expect(world.onLeave).not.toHaveBeenCalled();

  return world;
}

function thenGoneForGood(world: World, schemaId: string) {
  expect(notice(world)).toBeNull();
  expect(status(world)).toBe('saved');
  expect(world.open().schemaId).toBe(schemaId);
  moveNode(world, 90);
  expect(notice(world)).toBeNull();
  expect(status(world)).toBe('dirty');
}

describe('S-1: written or undone, the notice goes by itself', () => {
  it('X, the button "Save"', async () => {
    const world = await refused();

    world.storage.clearFailures();

    await world.session.unsavedWork.save();

    expect(nodeX(await world.onDisk(world.schemaPath))).toBe(40);
    thenGoneForGood(world, world.alphaId);
  });

  it('X, the edit undone down to what is written, nothing saved', async () => {
    const world = await refused();

    world.storage.clearFailures();
    const calls = world.storage.log.length;

    world.open().store.getState().undo();

    expect(world.storage.log).toHaveLength(calls);
    thenGoneForGood(world, world.alphaId);
  });

  it('X, "Save" and a node moved while the write runs: both are written', async () => {
    const world = await refused();

    world.storage.clearFailures();
    const held = world.storage.hold('writeText', isSheet(world));
    const saving = world.session.unsavedWork.save();

    await held.reached;
    moveNode(world, 70);
    expect(notice(world)).toEqual(UNSAVED);

    held.release();
    await saving;

    expect(nodeX(await world.onDisk(world.schemaPath))).toBe(70);
    thenGoneForGood(world, world.alphaId);
  });

  it('Y opened after X, a save', async () => {
    const world = await createWorld({ beta: true });

    world.session.select(world.betaId);
    await settleAll();
    expect(world.open().schemaId).toBe(world.betaId);
    world.open().store.getState().dispatch({ type: 'renameSchema', name: 'Edited' });
    world.storage.failOn('writeText', {
      match: (filePath) => filePath.includes('/schemas/'),
      times: Infinity,
    });
    await leaveAndSave(world);
    expect(notice(world)).toEqual(UNSAVED);
    world.storage.clearFailures();

    await save(world);

    expect(notice(world)).toBeNull();
    expect(status(world)).toBe('saved');
    expect(world.open().schemaId).toBe(world.betaId);
    world.open().store.getState().dispatch({ type: 'renameSchema', name: 'Once more' });
    expect(notice(world)).toBeNull();
    expect(status(world)).toBe('dirty');
  });
});

describe('S-3: saved under the question of the next way out', () => {
  it('the notice goes, the question stays, "Cancel" keeps X', async () => {
    const world = await refused();

    world.storage.clearFailures();
    world.session.leave();
    await until(() => expect(snapshot(world).leaveQuestion).not.toBeNull());
    expect(notice(world)).toEqual(UNSAVED);

    await save(world);

    expect(notice(world)).toBeNull();
    expect(snapshot(world).leaveQuestion).not.toBeNull();
    world.session.answerLeave('cancel');
    await settleAll();
    expect(world.open().schemaId).toBe(world.alphaId);
    expect(notice(world)).toBeNull();
    expect(status(world)).toBe('saved');
    expect(world.onLeave).not.toHaveBeenCalled();
  });
});

describe('S-4: not everything is written, the notice stays', () => {
  const rows: [string, (world: World) => string, 'save' | 'leave' | 'undo'][] = [
    ['the sheet file, "Save" again', (world) => world.schemaPath, 'save'],
    ['the sheet file, the way out and "Save" again', (world) => world.schemaPath, 'leave'],
    [
      'the contracts file only, the sheet written, "Save" again',
      (world) => world.contractsPath,
      'save',
    ],
    ['the record in project.json only, all edits undone', manifestOf, 'undo'],
  ];

  it.each(rows)('%s', async (_label, pathOf, action) => {
    const world = await createWorld({ beta: true });

    await world.open().contracts.enter();
    moveNode(world, 40);
    editTitle(world, 'New title');
    const path = pathOf(world);

    world.storage.failOn('writeText', { match: (filePath) => filePath === path, times: Infinity });
    await leaveAndSave(world);
    expect(notice(world)).toEqual(UNSAVED);

    if (path === world.contractsPath) {
      expect(nodeX(await world.onDisk(world.schemaPath))).toBe(40);
    }

    if (action === 'save') {
      await save(world);
    }

    if (action === 'leave') {
      await leaveAndSave(world);
    }

    if (action === 'undo') {
      world.open().store.getState().undo();
      world.open().store.getState().undo();
      await settleAll();
    }

    expect(notice(world)).toEqual(UNSAVED);
    expect(status(world)).toBe('error');

    world.storage.clearFailures();
    await save(world);

    expect(status(world)).toBe('saved');
    expect(notice(world)).toBeNull();

    if (action !== 'undo') {
      expect(nodeX(await world.onDisk(world.schemaPath))).toBe(40);
      expect(await titleOnDisk(world)).toBe('New title');
    } else {
      expect(nodeX(await world.onDisk(world.schemaPath))).toBe(0);
      expect(await titleOnDisk(world)).toBeUndefined();
    }
  });
});

describe('S-5: an action of the user takes the notice down, as before', () => {
  it('the cross, then a refused "Save": it does not come back', async () => {
    const world = await refused();

    world.session.report(null);
    expect(notice(world)).toBeNull();

    await world.session.unsavedWork.save().catch(() => undefined);

    expect(notice(world)).toBeNull();
    expect(status(world)).toBe('error');
  });

  it('Y renamed: X stays unsaved', async () => {
    const world = await refused();

    expect((await world.session.rename(world.betaId, 'Gamma')).ok).toBe(true);

    expect(notice(world)).toBeNull();
    expect(status(world)).toBe('error');
  });

  it('Y chosen and "Don\'t save": Y is open, nothing of X is on disk', async () => {
    const world = await refused();

    world.storage.clearFailures();

    world.session.select(world.betaId);
    await until(() => expect(snapshot(world).leaveQuestion).not.toBeNull());
    world.session.answerLeave('discard');
    await until(() => expect(world.open().schemaId).toBe(world.betaId));

    expect(notice(world)).toBeNull();
    expect(status(world)).toBe('saved');
    expect(nodeX(await world.onDisk(world.schemaPath))).toBe(0);
  });
});

describe('S-6: the way out while the repeated save runs', () => {
  it.each(['passes', 'is refused'])('the write %s', async (outcome) => {
    const world = await refused();

    world.storage.clearFailures();
    const held = world.storage.hold('writeText', isSheet(world));
    const saving = world.session.unsavedWork.save();

    await held.reached;
    world.session.leave();

    if (outcome === 'passes') {
      held.release();
    } else {
      held.fail(new Error('disk full'));
    }

    await saving.catch(() => undefined);

    if (outcome === 'passes') {
      await until(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
      expect(snapshot(world).leaveQuestion).toBeNull();

      return;
    }

    await until(() => expect(snapshot(world).leaveQuestion).not.toBeNull());
    world.session.answerLeave('cancel');
    await settleAll();
    expect(world.open().schemaId).toBe(world.alphaId);
    expect(notice(world)).toBeNull();
    expect(status(world)).toBe('error');
    expect(world.onLeave).not.toHaveBeenCalled();
  });
});

describe('S-7: a save that passes leaves another notice', () => {
  const failures: [string, string, (world: World) => Promise<unknown>][] = [
    [
      'create',
      'create',
      (world) => {
        world.storage.failOn('writeText', { match: (filePath) => filePath.includes('/schemas/') });

        return world.session.create('Gamma');
      },
    ],
    [
      'rename of Y',
      'rename',
      (world) => {
        world.storage.failOn('writeText', { match: (filePath) => filePath === manifestOf(world) });

        return world.session.rename(world.betaId, 'Gamma');
      },
    ],
    [
      'delete of Y',
      'delete',
      (world) => {
        world.storage.failOn('writeText', { match: (filePath) => filePath === manifestOf(world) });

        return world.session.remove(world.betaId);
      },
    ],
    [
      'open of Y',
      'load',
      async (world) => {
        world.storage.failOn('readText', { match: (filePath) => filePath.includes('/schemas/') });
        world.session.select(world.betaId);
        await settleAll();
      },
    ],
  ];

  it.each(failures)('%s failed', async (_label, kind, fail) => {
    const world = await createWorld({ beta: true });

    await fail(world);
    await settleAll();
    expect(notice(world)).toMatchObject({ kind });
    expect(world.open().schemaId).toBe(world.alphaId);
    const shown = notice(world);

    moveNode(world, 40);

    await save(world);

    expect(status(world)).toBe('saved');
    expect(notice(world)).toBe(shown);
    world.session.report(null);
    expect(notice(world)).toBeNull();
  });

  it('the copy of the contracts file, told during this very write in place of "unsaved"', async () => {
    const remnant = serializeContracts(docOf('sch_a', { e1: [http('old_1')] }));
    const world = await createWorld({ index: {}, contracts: remnant });

    await world.open().contracts.enter();
    addContract(world, 'e1', http('new_1'));
    // nothing lands at the way out, neither the copy nor a file: the copy is made by the next save
    world.storage.failOn('writeText', { match: () => true, times: Infinity });
    world.storage.failOn('writeBytes', { match: () => true, times: Infinity });
    await leaveAndSave(world);
    expect(notice(world)).toEqual(UNSAVED);
    expect((await world.names()).filter((name) => name.endsWith('.bak.json'))).toEqual([]);
    // the schema that owns the file comes back to project.json
    const manifest = JSON.parse(await world.onDisk(manifestOf(world))) as { schemas: unknown[] };

    manifest.schemas.push({ id: 'sch_a', file: 'schemas/a2.json', name: 'Former' });
    await world.putOutside(
      serializeSchema(
        blankSchema({
          id: 'sch_a',
          name: 'Former',
          nodes: [
            { id: 'a', type: 'client', name: 'A' },
            { id: 'b', type: 'service', name: 'B' },
          ],
          edges: [
            { id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' }, contractCount: 1 },
          ],
          layout: {
            nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
            edges: { e1: { waypoints: [] } },
          },
        }),
      ),
      world.storage.join(world.project.dir, 'schemas', 'a2.json'),
    );
    await world.putOutside(JSON.stringify(manifest), manifestOf(world));
    world.storage.clearFailures();

    await save(world);

    expect(status(world)).toBe('saved');
    expect(notice(world)).toMatchObject({ kind: 'contractsAside' });
    world.session.report(null);
    expect(notice(world)).toBeNull();
  });
});

describe('S-8: the storage is touched as before the change', () => {
  it('refusal at the way out, a refused repeat, a save that passes, one more edit', async () => {
    const world = await refused();

    await save(world);
    world.storage.clearFailures();
    await save(world);
    moveNode(world, 90);
    await settleAll();

    const journal = world
      .calls()
      .map(
        (call) =>
          `${call.op} ${call.path.replace(world.project.dir, '').replace(/\d{8}T\d{6}Z/, 'T')}`,
      );

    expect(journal).toMatchInlineSnapshot(`
      [
        "readText /project.json",
        "readBytes /schemas/alpha.json",
        "writeText /schemas/alpha.json",
        "readText /project.json",
        "readBytes /schemas/alpha.json",
        "writeText /schemas/alpha.json",
        "readText /project.json",
        "readBytes /schemas/alpha.json",
        "writeText /schemas/alpha.json",
        "readText /project.json",
        "writeText /project.json",
      ]
    `);
  });
});

// The listener of the change must not make the screen render when there is no notice to take down. A save that
// writes tells the screen once (the new date of the record in project.json), an edit tells it nothing.
describe('the screen is told nothing more', () => {
  it('no notice: an edit tells nothing, a save tells once', async () => {
    const world = await createWorld({ beta: true });
    const listener = vi.fn();

    world.session.subscribe(listener);
    moveNode(world, 40);
    expect(listener).not.toHaveBeenCalled();
    await save(world);
    moveNode(world, 50);
    await save(world);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('with the notice: one more time, to take it down, and never again', async () => {
    const world = await refused();

    world.storage.clearFailures();
    const listener = vi.fn();

    world.session.subscribe(listener);
    await save(world);
    expect(listener).toHaveBeenCalledTimes(2);
    moveNode(world, 50);
    await save(world);
    expect(listener).toHaveBeenCalledTimes(3);
  });
});
