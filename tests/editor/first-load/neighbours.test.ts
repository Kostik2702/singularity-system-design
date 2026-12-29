// @vitest-environment node
// SSD-868 (tester): what lies next to the late first read. The table "Действие, пока читается X" of the ticket, the click
// that waits behind an operation (SSD-382), the question before leaving (SSD-801), two requests to close the window
// (SSD-330), the screen closed while X is still being read (SSD-805), StrictMode, small projects.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';
import { openProject } from '../../../src/storage/projects';
import { DIR, X, Y, arrive, calm, expectOneWait, ok, readingX } from './support';
import type { World } from './support';

let world: World | null = null;
const open = async (options?: Parameters<typeof readingX>[0]) => (world = await readingX(options));

beforeEach(() => {
  world = null;
});
afterEach(() => {
  if (world !== null) {
    expectOneWait(world.states);
  }
});
const quiet = (id: string | null) => ({ open: id, loading: false, notice: null });

describe('the first schema opens after an action that opened nothing', () => {
  it.each(['during', 'after'] as const)('Y is deleted, X has been read %s it', async (when) => {
    const t = await open();
    const write = t.disk.hold('writeText', '/project.json');
    const removing = t.session.remove(Y.id);

    await arrive(write, 'project.json');

    if (when === 'during') {
      await t.xEnds();
    }

    expect(t.now()).toEqual({ open: null, loading: true, notice: null });
    write.release();
    expect(await removing).toEqual({ ok: true });
    await t.xEnds();
    expect(t.openings).toEqual([X.id]);
    expect(t.now()).toEqual(quiet(X.id));
    expect(t.schemas()).toEqual(['X']);
  });

  it('X renamed during its read keeps the new name after an edit and a save', async () => {
    const t = await open();

    expect(await t.session.rename(X.id, 'New')).toEqual({ ok: true });
    await t.xEnds();
    expect(t.now()).toEqual(quiet(X.id));
    t.addN();
    expect(await t.save()).toBe(true);
    expect(await t.files.json(X.file)).toMatchObject({ name: 'New' });
    expect((await t.files.manifest()).schemas[0]!.name).toBe('New');
    expect(await t.files.nodes(X.file)).toEqual(['Of s_x', 'Billing', 'N']);
  });

  it('two renames one right after the other: X opens once, and not while one of them runs', async () => {
    const t = await open();
    const write = t.disk.hold('writeText', '/project.json');
    const one = t.session.rename(X.id, 'One');

    await arrive(write, 'project.json');
    await t.xEnds();
    const two = one.then(() => t.session.rename(Y.id, 'Two'));

    write.release();
    expect(await two).toEqual({ ok: true });
    await calm();
    expect({ openings: t.openings, busy: t.openedBusy }).toEqual({
      openings: [X.id],
      busy: [false],
    });
    expect(t.now()).toEqual(quiet(X.id));
    expect(t.schemas()).toEqual(['One', 'Two']);
  });
});

describe('FR-6 the wait ends in the very step in which a schema is opened, or none is left', () => {
  it.each([
    ['X by itself', 'XY', (t: World) => t.xEnds(), X.id],
    ['Y by a click', 'XY', (t: World) => t.choose(Y.id), Y.id],
    ['the neighbour of the deleted X', 'XY', (t: World) => t.session.remove(X.id), Y.id],
    ['none: the only X is deleted', 'X', (t: World) => t.session.remove(X.id), null],
  ] as const)('%s', async (_what, schemas, go, opened) => {
    const t = await open({ schemas });

    await go(t);
    expect(t.now()).toEqual(quiet(opened));
    const wrong = t.states.filter(
      (s) => s.loading === (s.open !== null) && (s.open !== null || t.openings.length > 0),
    );

    expect(wrong).toEqual([]);
  });

  it('a created schema', async () => {
    const t = await open();

    expect(await t.session.create('Z')).toEqual({ ok: true });
    expect(t.openings).toHaveLength(1);
    expect(t.states.filter((s) => s.loading === (s.open !== null))).toEqual([]);
  });
});

describe('X is awaited and its read failed during an action', () => {
  it.each([
    ['refused', 'delete', null],
    ['done', null, Y.id],
  ] as const)('X is being deleted, the deletion is %s', async (end, notice, opened) => {
    const t = await open();
    const write = t.disk.hold('writeText', '/project.json');

    void t.session.remove(X.id);
    await arrive(write, 'project.json');
    await t.xFails();
    expect(t.now()).toEqual({ open: null, loading: true, notice: null });

    if (end === 'done') {
      write.release();
    } else {
      write.fail();
    }

    await calm();
    expect(t.now()).toEqual({ open: opened, loading: false, notice });
    expect(t.states.some((s) => s.notice === 'load X')).toBe(false);
  });

  it('Z could not be created: the reason stays, nothing is open, the wait is over', async () => {
    const t = await open();
    const write = t.disk.hold('writeText', '/project.json');

    void t.session.create('Z');
    await arrive(write, 'project.json');
    await t.xFails();
    write.fail();
    await calm();
    expect(t.now()).toEqual({ open: null, loading: false, notice: 'create' });
  });

  it('X was clicked during a rename: its failure is told, the next click reads it again', async () => {
    const t = await open();
    const write = t.disk.hold('writeText', '/project.json');

    void t.session.rename(Y.id, 'R');
    await arrive(write, 'project.json');
    await t.xFails();
    t.session.select(X.id);
    write.release();
    await calm();
    expect(t.now()).toEqual({ open: null, loading: false, notice: 'load X' });
    expect(t.disk.readsOf('/x.json')).toBe(1);
    await t.choose(X.id);
    expect(t.now()).toEqual(quiet(X.id));
    expect(t.disk.readsOf('/x.json')).toBe(2);
  });
});

describe('SSD-382 a click that waits behind the running action', () => {
  it('Y clicked while Z is being created, X has been read meanwhile: Z, then Y, never X', async () => {
    const t = await open();
    const write = t.disk.hold('writeText', '/project.json');
    const creating = t.session.create('Z');

    await arrive(write, 'project.json');
    t.session.select(Y.id);
    await t.xEnds();
    expect(t.openings).toEqual([]);
    const y = t.disk.hold('readText', '/y.json');

    write.release();
    expect(await creating).toEqual({ ok: true });
    await arrive(y, 'the read of Y');
    await calm();
    y.release();
    await calm();
    expect(t.openings).toHaveLength(2);
    expect(t.openings).not.toContain(X.id);
    expect(t.now()).toEqual(quiet(Y.id));
  });

  it('Y clicked during a rename, its read is slow: X that has been read waits for it too', async () => {
    const t = await open();
    const write = t.disk.hold('writeText', '/project.json');

    void t.session.rename(X.id, 'New');
    await arrive(write, 'project.json');
    t.session.select(Y.id);
    await t.xEnds();
    const y = t.disk.hold('readText', '/y.json');

    write.release();
    await arrive(y, 'the read of Y');
    await calm();
    expect(t.now()).toEqual({ open: null, loading: true, notice: null });
    // Y fails after all: X is not lost
    y.fail();
    await calm();
    expect(t.openings).toEqual([X.id]);
    expect(t.now()).toEqual({ open: X.id, loading: false, notice: 'load Y' });
  });
});

describe('SSD-801 the question before leaving Y while X is still being read', () => {
  const asked = async () => {
    const t = await open({ autosave: false, schemas: 'XYW' });

    await t.choose(Y.id);
    t.addN();
    await t.choose(t.w.id);
    expect(t.session.getSnapshot().leaveQuestion?.name).toBe('Y');

    return t;
  };

  it('"Don\'t save", but W cannot be read: Y stays with its edit and can be saved', async () => {
    const t = await asked();
    const w = t.disk.hold('readText', `/${t.w.file}`);

    t.session.answerLeave('discard');
    await arrive(w, 'the read of W');
    await t.xEnds();
    w.fail();
    await calm();
    expect(t.now()).toEqual({ open: Y.id, loading: false, notice: 'load W' });
    expect(t.names()).toContain('N');
    expect(await t.save()).toBe(true);
    expect(await t.files.nodes(Y.file)).toContain('N');
  });

  it.each(['cancel', 'discard'] as const)('"%s"', async (answer) => {
    const t = await asked();

    await t.xEnds();
    t.session.answerLeave(answer);
    await calm();
    expect(t.now()).toEqual(quiet(answer === 'cancel' ? Y.id : t.w.id));

    if (answer === 'cancel') {
      expect(t.names()).toContain('N');
    }

    expect(t.openings).not.toContain(X.id);
    expect(await t.files.nodes(Y.file)).not.toContain('N');
  });
});

it('SSD-330 the window is asked to close twice while X is still being read: the edit of Y is on the disk', async () => {
  const t = await open();

  await t.choose(Y.id);
  t.addN();
  const ended: string[] = [];

  void t.session.unsavedWork.flush().then(() => ended.push('one'));
  void t.session.unsavedWork.flush().then(() => ended.push('two'));
  await calm();
  expect(ended).toEqual(['one', 'two']);
  expect(await t.files.nodes(Y.file)).toContain('N');
  await t.xEnds();
  expect(t.now()).toEqual(quiet(Y.id));
  expect(t.disk.writesOf('/x.json')).toBe(0);
});

describe('SSD-805 the screen goes away while X is still being read', () => {
  it('a new screen of the same project: its edit is not touched by the late read', async () => {
    const t = await open();

    t.session.dispose();
    const again = createProjectSession({
      storage: t.disk,
      initial: ok(await openProject(t.disk, DIR)),
      getAutosave: () => true,
      onLeave: () => undefined,
    });

    again.start();
    await calm();
    const opened = again.getSnapshot().session!;

    expect(opened.schemaId).toBe(X.id);
    opened.store.getState().dispatch({
      type: 'addNode',
      args: { id: 'n_N', type: 'service', name: 'N', position: { x: 900, y: 0 } },
    });
    expect(await opened.persistence.saveAll()).toBe(true);
    const writes = t.disk.writes();

    await t.xEnds();

    expect(again.getSnapshot().session).toBe(opened);
    expect(t.disk.writes()).toBe(writes);
    expect(await t.files.nodes(X.file)).toEqual(['Of s_x', 'Billing', 'N']);
    expect(t.onLeave).not.toHaveBeenCalled();
  });

  it('the edits of Y are written by the closing screen, the late read adds nothing', async () => {
    const t = await open();

    await t.choose(Y.id);
    t.addN();
    t.session.dispose();
    const project = ok(await openProject(t.disk, DIR));

    expect(project.manifest.schemas.map((e) => e.id)).toEqual([X.id, Y.id]);
    expect(await t.files.nodes(Y.file)).toContain('N');
    const files = await t.files.all();

    await t.xEnds();
    expect(t.now().open).toBe(Y.id);
    expect(t.session.unsavedWork.hasUnsavedChanges()).toBe(false);
    expect(await t.files.all()).toEqual(files);
  });
});

describe('StrictMode: mounted, unmounted and mounted again in one task', () => {
  it.each(['first', 'second'] as const)('the %s read ends first, X is edited', async (order) => {
    const t = await open({ start: false });
    const second = t.disk.late('/x.json');

    t.session.start();
    t.session.dispose();
    t.session.start();
    await arrive(second, 'the second read of X');
    const [one, other] = order === 'first' ? [t.x, second] : [second, t.x];

    one.release();
    await calm();
    expect(t.now()).toEqual(quiet(X.id));
    t.addN();
    other.release();
    await calm();
    expect(t.openings).toEqual([X.id]);
    expect(t.names()).toContain('N');
    expect(await t.save()).toBe(true);
    expect(await t.files.nodes(X.file)).toContain('N');
  });
});

describe('small projects', () => {
  it('no schemas: nothing is awaited or read, the created one opens and stays', async () => {
    const t = await open({ schemas: 'none' });

    expect(t.now()).toEqual(quiet(null));
    t.session.start();
    await calm();
    expect(t.now()).toEqual(quiet(null));
    expect(t.disk.log).toEqual([]);
    expect(await t.session.create('Z')).toEqual({ ok: true });
    await calm();
    expect(t.openings).toHaveLength(1);
    expect(t.schemas()).toEqual(['Z']);
  });

  it('one schema: the deletion is refused, X opens and can be edited', async () => {
    const t = await open({ schemas: 'X' });

    t.disk.failOn('writeText', '/project.json', 1);
    expect(await t.session.remove(X.id)).toMatchObject({ ok: false, error: { code: 'io' } });
    expect(t.now()).toEqual({ open: null, loading: true, notice: 'delete' });
    await t.xEnds();
    expect(t.now()).toEqual({ open: X.id, loading: false, notice: 'delete' });
    t.addN();
    expect(await t.save()).toBe(true);
    expect(await t.files.nodes(X.file)).toContain('N');
  });

  it('one schema deleted, a new one created: X that has been read by then opens nothing', async () => {
    const t = await open({ schemas: 'X' });

    expect(await t.session.remove(X.id)).toEqual({ ok: true });
    expect(await t.session.create('Z')).toEqual({ ok: true });
    t.addN();
    await t.xEnds();
    expect(t.openings).toHaveLength(1);
    expect(t.names()).toEqual(['N']);
    expect(t.schemas()).toEqual(['Z']);
  });
});
