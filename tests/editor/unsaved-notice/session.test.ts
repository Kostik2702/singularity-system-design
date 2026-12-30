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
  world,
  type World,
  type WorldOptions,
} from '@tests/editor/session-contracts/support';

const UNSAVED = { kind: 'unsaved' };
const until = (check: () => void) => vi.waitFor(check, { timeout: 5000, interval: 5 });

const snapshot = (w: World) => w.session.getSnapshot();
const notice = (w: World) => snapshot(w).notice;
const status = (w: World) => w.open().persistence.status;
const save = (w: World) => w.open().persistence.save();
const manifestOf = (w: World) => w.storage.join(w.project.dir, 'project.json');
const isSheet = (w: World) => (path: string) => path === w.sPath;
const nodeX = (text: string) =>
  (JSON.parse(text) as { layout: { nodes: Record<string, { x: number }> } }).layout.nodes.a!.x;
const titleOnDisk = async (w: World) =>
  (JSON.parse(await w.onDisk()) as { edges: { e1: { title?: string }[] } }).edges.e1[0]!.title;

/** "Back to the projects", "Save" in the question. */
async function leaveAndSave(w: World) {
  w.session.leave();
  await until(() => expect(snapshot(w).leaveQuestion).not.toBeNull());
  w.session.answerLeave('save');
  await until(() => expect(snapshot(w).isBusy).toBe(false));
}

/** An edit of the sheet, the way out with "save", the write of `path` refused until `clearFailures`. */
async function refused(options: WorldOptions = { beta: true }, path?: (w: World) => string) {
  const w = await world(options);

  moveNode(w, 40);
  const target = path?.(w) ?? w.sPath;

  w.storage.failOn('writeText', { match: (p) => p === target, times: Infinity });
  await leaveAndSave(w);
  expect(notice(w)).toEqual(UNSAVED);
  expect(w.onLeave).not.toHaveBeenCalled();

  return w;
}

function thenGoneForGood(w: World, schemaId: string) {
  expect(notice(w)).toBeNull();
  expect(status(w)).toBe('saved');
  expect(w.open().schemaId).toBe(schemaId);
  moveNode(w, 90);
  expect(notice(w)).toBeNull();
  expect(status(w)).toBe('dirty');
}

describe('S-1: written or undone, the notice goes by itself', () => {
  it('X, the button "Save"', async () => {
    const w = await refused();

    w.storage.clearFailures();

    await w.session.unsavedWork.save();

    expect(nodeX(await w.onDisk(w.sPath))).toBe(40);
    thenGoneForGood(w, w.alphaId);
  });

  it('X, the edit undone down to what is written, nothing saved', async () => {
    const w = await refused();

    w.storage.clearFailures();
    const calls = w.storage.log.length;

    w.open().store.getState().undo();

    expect(w.storage.log).toHaveLength(calls);
    thenGoneForGood(w, w.alphaId);
  });

  it('X, "Save" and a node moved while the write runs: both are written', async () => {
    const w = await refused();

    w.storage.clearFailures();
    const held = w.storage.hold('writeText', isSheet(w));
    const saving = w.session.unsavedWork.save();

    await held.reached;
    moveNode(w, 70);
    expect(notice(w)).toEqual(UNSAVED);

    held.release();
    await saving;

    expect(nodeX(await w.onDisk(w.sPath))).toBe(70);
    thenGoneForGood(w, w.alphaId);
  });

  it('Y opened after X, a save', async () => {
    const w = await world({ beta: true });

    w.session.select(w.betaId);
    await settleAll();
    expect(w.open().schemaId).toBe(w.betaId);
    w.open().store.getState().dispatch({ type: 'renameSchema', name: 'Edited' });
    w.storage.failOn('writeText', { match: (p) => p.includes('/schemas/'), times: Infinity });
    await leaveAndSave(w);
    expect(notice(w)).toEqual(UNSAVED);
    w.storage.clearFailures();

    await save(w);

    expect(notice(w)).toBeNull();
    expect(status(w)).toBe('saved');
    expect(w.open().schemaId).toBe(w.betaId);
    w.open().store.getState().dispatch({ type: 'renameSchema', name: 'Once more' });
    expect(notice(w)).toBeNull();
    expect(status(w)).toBe('dirty');
  });
});

describe('S-3: saved under the question of the next way out', () => {
  it('the notice goes, the question stays, "Cancel" keeps X', async () => {
    const w = await refused();

    w.storage.clearFailures();
    w.session.leave();
    await until(() => expect(snapshot(w).leaveQuestion).not.toBeNull());
    expect(notice(w)).toEqual(UNSAVED);

    await save(w);

    expect(notice(w)).toBeNull();
    expect(snapshot(w).leaveQuestion).not.toBeNull();
    w.session.answerLeave('cancel');
    await settleAll();
    expect(w.open().schemaId).toBe(w.alphaId);
    expect(notice(w)).toBeNull();
    expect(status(w)).toBe('saved');
    expect(w.onLeave).not.toHaveBeenCalled();
  });
});

describe('S-4: not everything is written, the notice stays', () => {
  const rows: [string, (w: World) => string, 'save' | 'leave' | 'undo'][] = [
    ['the sheet file, "Save" again', (w) => w.sPath, 'save'],
    ['the sheet file, the way out and "Save" again', (w) => w.sPath, 'leave'],
    ['the contracts file only, the sheet written, "Save" again', (w) => w.cPath, 'save'],
    ['the record in project.json only, all edits undone', manifestOf, 'undo'],
  ];

  it.each(rows)('%s', async (_label, pathOf, action) => {
    const w = await world({ beta: true });

    await w.open().contracts.enter();
    moveNode(w, 40);
    editTitle(w, 'New title');
    const path = pathOf(w);

    w.storage.failOn('writeText', { match: (p) => p === path, times: Infinity });
    await leaveAndSave(w);
    expect(notice(w)).toEqual(UNSAVED);

    if (path === w.cPath) {
      expect(nodeX(await w.onDisk(w.sPath))).toBe(40);
    }

    if (action === 'save') {
      await save(w);
    }

    if (action === 'leave') {
      await leaveAndSave(w);
    }

    if (action === 'undo') {
      w.open().store.getState().undo();
      w.open().store.getState().undo();
      await settleAll();
    }

    expect(notice(w)).toEqual(UNSAVED);
    expect(status(w)).toBe('error');

    w.storage.clearFailures();
    await save(w);

    expect(status(w)).toBe('saved');
    expect(notice(w)).toBeNull();

    if (action !== 'undo') {
      expect(nodeX(await w.onDisk(w.sPath))).toBe(40);
      expect(await titleOnDisk(w)).toBe('New title');
    } else {
      expect(nodeX(await w.onDisk(w.sPath))).toBe(0);
      expect(await titleOnDisk(w)).toBeUndefined();
    }
  });
});

describe('S-5: an action of the user takes the notice down, as before', () => {
  it('the cross, then a refused "Save": it does not come back', async () => {
    const w = await refused();

    w.session.report(null);
    expect(notice(w)).toBeNull();

    await w.session.unsavedWork.save().catch(() => undefined);

    expect(notice(w)).toBeNull();
    expect(status(w)).toBe('error');
  });

  it('Y renamed: X stays unsaved', async () => {
    const w = await refused();

    expect((await w.session.rename(w.betaId, 'Gamma')).ok).toBe(true);

    expect(notice(w)).toBeNull();
    expect(status(w)).toBe('error');
  });

  it('Y chosen and "Don\'t save": Y is open, nothing of X is on disk', async () => {
    const w = await refused();

    w.storage.clearFailures();

    w.session.select(w.betaId);
    await until(() => expect(snapshot(w).leaveQuestion).not.toBeNull());
    w.session.answerLeave('discard');
    await until(() => expect(w.open().schemaId).toBe(w.betaId));

    expect(notice(w)).toBeNull();
    expect(status(w)).toBe('saved');
    expect(nodeX(await w.onDisk(w.sPath))).toBe(0);
  });
});

describe('S-6: the way out while the repeated save runs', () => {
  it.each(['passes', 'is refused'])('the write %s', async (outcome) => {
    const w = await refused();

    w.storage.clearFailures();
    const held = w.storage.hold('writeText', isSheet(w));
    const saving = w.session.unsavedWork.save();

    await held.reached;
    w.session.leave();

    if (outcome === 'passes') {
      held.release();
    } else {
      held.fail(new Error('disk full'));
    }

    await saving.catch(() => undefined);

    if (outcome === 'passes') {
      await until(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
      expect(snapshot(w).leaveQuestion).toBeNull();

      return;
    }

    await until(() => expect(snapshot(w).leaveQuestion).not.toBeNull());
    w.session.answerLeave('cancel');
    await settleAll();
    expect(w.open().schemaId).toBe(w.alphaId);
    expect(notice(w)).toBeNull();
    expect(status(w)).toBe('error');
    expect(w.onLeave).not.toHaveBeenCalled();
  });
});

describe('S-7: a save that passes leaves another notice', () => {
  const failures: [string, string, (w: World) => Promise<unknown>][] = [
    [
      'create',
      'create',
      (w) => {
        w.storage.failOn('writeText', { match: (p) => p.includes('/schemas/') });

        return w.session.create('Gamma');
      },
    ],
    [
      'rename of Y',
      'rename',
      (w) => {
        w.storage.failOn('writeText', { match: (p) => p === manifestOf(w) });

        return w.session.rename(w.betaId, 'Gamma');
      },
    ],
    [
      'delete of Y',
      'delete',
      (w) => {
        w.storage.failOn('writeText', { match: (p) => p === manifestOf(w) });

        return w.session.remove(w.betaId);
      },
    ],
    [
      'open of Y',
      'load',
      async (w) => {
        w.storage.failOn('readText', { match: (p) => p.includes('/schemas/') });
        w.session.select(w.betaId);
        await settleAll();
      },
    ],
  ];

  it.each(failures)('%s failed', async (_label, kind, fail) => {
    const w = await world({ beta: true });

    await fail(w);
    await settleAll();
    expect(notice(w)).toMatchObject({ kind });
    expect(w.open().schemaId).toBe(w.alphaId);
    const shown = notice(w);

    moveNode(w, 40);

    await save(w);

    expect(status(w)).toBe('saved');
    expect(notice(w)).toBe(shown);
    w.session.report(null);
    expect(notice(w)).toBeNull();
  });

  it('the copy of the contracts file, told during this very write in place of "unsaved"', async () => {
    const remnant = serializeContracts(docOf('sch_a', { e1: [http('old_1')] }));
    const w = await world({ index: {}, c: remnant });

    await w.open().contracts.enter();
    addContract(w, 'e1', http('new_1'));
    // nothing lands at the way out, neither the copy nor a file: the copy is made by the next save
    w.storage.failOn('writeText', { match: () => true, times: Infinity });
    w.storage.failOn('writeBytes', { match: () => true, times: Infinity });
    await leaveAndSave(w);
    expect(notice(w)).toEqual(UNSAVED);
    expect((await w.names()).filter((n) => n.endsWith('.bak.json'))).toEqual([]);
    // the schema that owns the file comes back to project.json
    const manifest = JSON.parse(await w.onDisk(manifestOf(w))) as { schemas: unknown[] };

    manifest.schemas.push({ id: 'sch_a', file: 'schemas/a2.json', name: 'Former' });
    await w.putOutside(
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
      w.storage.join(w.project.dir, 'schemas', 'a2.json'),
    );
    await w.putOutside(JSON.stringify(manifest), manifestOf(w));
    w.storage.clearFailures();

    await save(w);

    expect(status(w)).toBe('saved');
    expect(notice(w)).toMatchObject({ kind: 'contractsAside' });
    w.session.report(null);
    expect(notice(w)).toBeNull();
  });
});

describe('S-8: the storage is touched as before the change', () => {
  it('refusal at the way out, a refused repeat, a save that passes, one more edit', async () => {
    const w = await refused();

    await save(w);
    w.storage.clearFailures();
    await save(w);
    moveNode(w, 90);
    await settleAll();

    const journal = w
      .calls()
      .map((c) => `${c.op} ${c.path.replace(w.project.dir, '').replace(/\d{8}T\d{6}Z/, 'T')}`);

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
    const w = await world({ beta: true });
    const listener = vi.fn();

    w.session.subscribe(listener);
    moveNode(w, 40);
    expect(listener).not.toHaveBeenCalled();
    await save(w);
    moveNode(w, 50);
    await save(w);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('with the notice: one more time, to take it down, and never again', async () => {
    const w = await refused();

    w.storage.clearFailures();
    const listener = vi.fn();

    w.session.subscribe(listener);
    await save(w);
    expect(listener).toHaveBeenCalledTimes(2);
    moveNode(w, 50);
    await save(w);
    expect(listener).toHaveBeenCalledTimes(3);
  });
});
