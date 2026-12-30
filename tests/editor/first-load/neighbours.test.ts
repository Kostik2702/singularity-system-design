// @vitest-environment node
// What lies next to the late first read: each action while X is read, the click that waits behind an operation, the
// question before leaving, two requests to close the window, the screen closed during the read, StrictMode.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { openProject } from '@/storage/projects';
import {
  DIR,
  CONTRACTS_PATH_X,
  CONTRACTS_PATH_Y,
  arrive,
  calm,
  expectOneWait,
  ok,
  readingX,
} from './support';
import type { World } from './support';

let world: World | null = null;

async function open(options?: Parameters<typeof readingX>[0]) {
  world = await readingX(options);

  return world;
}

beforeEach(() => {
  world = null;
});

afterEach(() => {
  if (world !== null) {
    expectOneWait(world.states);
  }
});

function quiet(id: string | null) {
  return { open: id, isLoading: false, notice: null };
}

describe('the first schema opens after an action that opened nothing', () => {
  it.each(['during', 'after'] as const)('Y is deleted, X has been read %s it', async (when) => {
    const app = await open();
    const write = app.disk.hold('writeText', '/project.json');
    const removing = app.session.remove(CONTRACTS_PATH_Y.id);

    await arrive(write, 'project.json');

    if (when === 'during') {
      await app.xEnds();
    }

    expect(app.now()).toEqual({ open: null, isLoading: true, notice: null });
    write.release();
    expect(await removing).toEqual({ ok: true });
    await app.xEnds();
    expect(app.openings).toEqual([CONTRACTS_PATH_X.id]);
    expect(app.now()).toEqual(quiet(CONTRACTS_PATH_X.id));
    expect(app.schemas()).toEqual(['X']);
  });

  it('X renamed during its read keeps the new name after an edit and a save', async () => {
    const app = await open();

    expect(await app.session.rename(CONTRACTS_PATH_X.id, 'New')).toEqual({ ok: true });
    await app.xEnds();
    expect(app.now()).toEqual(quiet(CONTRACTS_PATH_X.id));
    app.addServiceNode();
    expect(await app.save()).toBe(true);
    expect(await app.files.json(CONTRACTS_PATH_X.file)).toMatchObject({ name: 'New' });
    expect((await app.files.manifest()).schemas[0]!.name).toBe('New');
    expect(await app.files.nodes(CONTRACTS_PATH_X.file)).toEqual(['Of s_x', 'Billing', 'N']);
  });

  it('two renames one right after the other: X opens once, and not while one of them runs', async () => {
    const app = await open();
    const write = app.disk.hold('writeText', '/project.json');
    const one = app.session.rename(CONTRACTS_PATH_X.id, 'One');

    await arrive(write, 'project.json');
    await app.xEnds();
    const two = one.then(() => app.session.rename(CONTRACTS_PATH_Y.id, 'Two'));

    write.release();
    expect(await two).toEqual({ ok: true });
    await calm();
    expect({ openings: app.openings, busy: app.openedBusy }).toEqual({
      openings: [CONTRACTS_PATH_X.id],
      busy: [false],
    });
    expect(app.now()).toEqual(quiet(CONTRACTS_PATH_X.id));
    expect(app.schemas()).toEqual(['One', 'Two']);
  });
});

describe('FR-6 the wait ends in the very step in which a schema is opened, or none is left', () => {
  it.each([
    [
      'X by itself',
      { schemas: 'XY', go: (app: World) => app.xEnds(), opened: CONTRACTS_PATH_X.id },
    ],
    [
      'Y by a click',
      {
        schemas: 'XY',
        go: (app: World) => app.choose(CONTRACTS_PATH_Y.id),
        opened: CONTRACTS_PATH_Y.id,
      },
    ],
    [
      'the neighbour of the deleted X',
      {
        schemas: 'XY',
        go: (app: World) => app.session.remove(CONTRACTS_PATH_X.id),
        opened: CONTRACTS_PATH_Y.id,
      },
    ],
    [
      'none: the only X is deleted',
      { schemas: 'X', go: (app: World) => app.session.remove(CONTRACTS_PATH_X.id), opened: null },
    ],
  ] as const)('%s', async (_title, { schemas, go, opened }) => {
    const app = await open({ schemas });

    await go(app);
    expect(app.now()).toEqual(quiet(opened));
    const wrong = app.states.filter(
      (seen) =>
        seen.isLoading === (seen.open !== null) && (seen.open !== null || app.openings.length > 0),
    );

    expect(wrong).toEqual([]);
  });

  it('a created schema', async () => {
    const app = await open();

    expect(await app.session.create('Z')).toEqual({ ok: true });
    expect(app.openings).toHaveLength(1);
    expect(app.states.filter((seen) => seen.isLoading === (seen.open !== null))).toEqual([]);
  });
});

describe('X is awaited and its read failed during an action', () => {
  it.each([
    ['refused', 'delete', null],
    ['done', null, CONTRACTS_PATH_Y.id],
  ] as const)('X is being deleted, the deletion is %s', async (end, notice, opened) => {
    const app = await open();
    const write = app.disk.hold('writeText', '/project.json');

    void app.session.remove(CONTRACTS_PATH_X.id);
    await arrive(write, 'project.json');
    await app.xFails();
    expect(app.now()).toEqual({ open: null, isLoading: true, notice: null });

    if (end === 'done') {
      write.release();
    } else {
      write.fail();
    }

    await calm();
    expect(app.now()).toEqual({ open: opened, isLoading: false, notice });
    expect(app.states.some((seen) => seen.notice === 'load X')).toBe(false);
  });

  it('Z could not be created: the reason stays, nothing is open, the wait is over', async () => {
    const app = await open();
    const write = app.disk.hold('writeText', '/project.json');

    void app.session.create('Z');
    await arrive(write, 'project.json');
    await app.xFails();
    write.fail();
    await calm();
    expect(app.now()).toEqual({ open: null, isLoading: false, notice: 'create' });
  });

  it('X was clicked during a rename: its failure is told, the next click reads it again', async () => {
    const app = await open();
    const write = app.disk.hold('writeText', '/project.json');

    void app.session.rename(CONTRACTS_PATH_Y.id, 'R');
    await arrive(write, 'project.json');
    await app.xFails();
    app.session.select(CONTRACTS_PATH_X.id);
    write.release();
    await calm();
    expect(app.now()).toEqual({ open: null, isLoading: false, notice: 'load X' });
    expect(app.disk.readsOf('/x.json')).toBe(1);
    await app.choose(CONTRACTS_PATH_X.id);
    expect(app.now()).toEqual(quiet(CONTRACTS_PATH_X.id));
    expect(app.disk.readsOf('/x.json')).toBe(2);
  });
});

describe('SSD-382 a click that waits behind the running action', () => {
  it('Y clicked while Z is being created, X has been read meanwhile: Z, then Y, never X', async () => {
    const app = await open();
    const write = app.disk.hold('writeText', '/project.json');
    const creating = app.session.create('Z');

    await arrive(write, 'project.json');
    app.session.select(CONTRACTS_PATH_Y.id);
    await app.xEnds();
    expect(app.openings).toEqual([]);
    const heldY = app.disk.hold('readText', '/y.json');

    write.release();
    expect(await creating).toEqual({ ok: true });
    await arrive(heldY, 'the read of Y');
    await calm();
    heldY.release();
    await calm();
    expect(app.openings).toHaveLength(2);
    expect(app.openings).not.toContain(CONTRACTS_PATH_X.id);
    expect(app.now()).toEqual(quiet(CONTRACTS_PATH_Y.id));
  });

  it('Y clicked during a rename, its read is slow: X that has been read waits for it too', async () => {
    const app = await open();
    const write = app.disk.hold('writeText', '/project.json');

    void app.session.rename(CONTRACTS_PATH_X.id, 'New');
    await arrive(write, 'project.json');
    app.session.select(CONTRACTS_PATH_Y.id);
    await app.xEnds();
    const heldY = app.disk.hold('readText', '/y.json');

    write.release();
    await arrive(heldY, 'the read of Y');
    await calm();
    expect(app.now()).toEqual({ open: null, isLoading: true, notice: null });
    // Y fails after all: X is not lost
    heldY.fail();
    await calm();
    expect(app.openings).toEqual([CONTRACTS_PATH_X.id]);
    expect(app.now()).toEqual({ open: CONTRACTS_PATH_X.id, isLoading: false, notice: 'load Y' });
  });
});

describe('SSD-801 the question before leaving Y while X is still being read', () => {
  const asked = async () => {
    const app = await open({ autosave: false, schemas: 'XYW' });

    await app.choose(CONTRACTS_PATH_Y.id);
    app.addServiceNode();
    await app.choose(app.world.id);
    expect(app.session.getSnapshot().leaveQuestion?.name).toBe('Y');

    return app;
  };

  it('"Don\'t save", but W cannot be read: Y stays with its edit and can be saved', async () => {
    const app = await asked();
    const held = app.disk.hold('readText', `/${app.world.file}`);

    app.session.answerLeave('discard');
    await arrive(held, 'the read of W');
    await app.xEnds();
    held.fail();
    await calm();
    expect(app.now()).toEqual({ open: CONTRACTS_PATH_Y.id, isLoading: false, notice: 'load W' });
    expect(app.names()).toContain('N');
    expect(await app.save()).toBe(true);
    expect(await app.files.nodes(CONTRACTS_PATH_Y.file)).toContain('N');
  });

  it.each(['cancel', 'discard'] as const)('"%s"', async (answer) => {
    const app = await asked();

    await app.xEnds();
    app.session.answerLeave(answer);
    await calm();
    expect(app.now()).toEqual(quiet(answer === 'cancel' ? CONTRACTS_PATH_Y.id : app.world.id));

    if (answer === 'cancel') {
      expect(app.names()).toContain('N');
    }

    expect(app.openings).not.toContain(CONTRACTS_PATH_X.id);
    expect(await app.files.nodes(CONTRACTS_PATH_Y.file)).not.toContain('N');
  });
});

it('SSD-330 the window is asked to close twice while X is still being read: the edit of Y is on the disk', async () => {
  const app = await open();

  await app.choose(CONTRACTS_PATH_Y.id);
  app.addServiceNode();
  const ended: string[] = [];

  void app.session.unsavedWork.flush().then(() => ended.push('one'));
  void app.session.unsavedWork.flush().then(() => ended.push('two'));
  await calm();
  expect(ended).toEqual(['one', 'two']);
  expect(await app.files.nodes(CONTRACTS_PATH_Y.file)).toContain('N');
  await app.xEnds();
  expect(app.now()).toEqual(quiet(CONTRACTS_PATH_Y.id));
  expect(app.disk.writesOf('/x.json')).toBe(0);
});

describe('SSD-805 the screen goes away while X is still being read', () => {
  it('a new screen of the same project: its edit is not touched by the late read', async () => {
    const app = await open();

    app.session.dispose();
    const again = createProjectSession({
      storage: app.disk,
      initial: ok(await openProject(app.disk, DIR)),
      isAutosaveOn: () => true,
      onLeave: () => undefined,
    });

    again.start();
    await calm();
    const opened = again.getSnapshot().session!;

    expect(opened.schemaId).toBe(CONTRACTS_PATH_X.id);
    opened.store.getState().dispatch({
      type: 'addNode',
      args: { id: 'n_N', type: 'service', name: 'N', position: { x: 900, y: 0 } },
    });
    expect(await opened.persistence.saveAll()).toBe(true);
    const writes = app.disk.writes();

    await app.xEnds();

    expect(again.getSnapshot().session).toBe(opened);
    expect(app.disk.writes()).toBe(writes);
    expect(await app.files.nodes(CONTRACTS_PATH_X.file)).toEqual(['Of s_x', 'Billing', 'N']);
    expect(app.onLeave).not.toHaveBeenCalled();
  });

  it('the edits of Y are written by the closing screen, the late read adds nothing', async () => {
    const app = await open();

    await app.choose(CONTRACTS_PATH_Y.id);
    app.addServiceNode();
    app.session.dispose();
    const project = ok(await openProject(app.disk, DIR));

    expect(project.manifest.schemas.map((entry) => entry.id)).toEqual([
      CONTRACTS_PATH_X.id,
      CONTRACTS_PATH_Y.id,
    ]);
    expect(await app.files.nodes(CONTRACTS_PATH_Y.file)).toContain('N');
    const files = await app.files.all();

    await app.xEnds();
    expect(app.now().open).toBe(CONTRACTS_PATH_Y.id);
    expect(app.session.unsavedWork.hasUnsavedChanges()).toBe(false);
    expect(await app.files.all()).toEqual(files);
  });
});

describe('StrictMode: mounted, unmounted and mounted again in one task', () => {
  it.each(['first', 'second'] as const)('the %s read ends first, X is edited', async (order) => {
    const app = await open({ shouldStart: false });
    const second = app.disk.late('/x.json');

    app.session.start();
    app.session.dispose();
    app.session.start();
    await arrive(second, 'the second read of X');
    const [one, other] = order === 'first' ? [app.heldX, second] : [second, app.heldX];

    one.release();
    await calm();
    expect(app.now()).toEqual(quiet(CONTRACTS_PATH_X.id));
    app.addServiceNode();
    other.release();
    await calm();
    expect(app.openings).toEqual([CONTRACTS_PATH_X.id]);
    expect(app.names()).toContain('N');
    expect(await app.save()).toBe(true);
    expect(await app.files.nodes(CONTRACTS_PATH_X.file)).toContain('N');
  });
});

describe('small projects', () => {
  it('no schemas: nothing is awaited or read, the created one opens and stays', async () => {
    const app = await open({ schemas: 'none' });

    expect(app.now()).toEqual(quiet(null));
    app.session.start();
    await calm();
    expect(app.now()).toEqual(quiet(null));
    expect(app.disk.log).toEqual([]);
    expect(await app.session.create('Z')).toEqual({ ok: true });
    await calm();
    expect(app.openings).toHaveLength(1);
    expect(app.schemas()).toEqual(['Z']);
  });

  it('one schema: the deletion is refused, X opens and can be edited', async () => {
    const app = await open({ schemas: 'X' });

    app.disk.failOn('writeText', '/project.json', 1);
    expect(await app.session.remove(CONTRACTS_PATH_X.id)).toMatchObject({
      ok: false,
      error: { code: 'io' },
    });
    expect(app.now()).toEqual({ open: null, isLoading: true, notice: 'delete' });
    await app.xEnds();
    expect(app.now()).toEqual({ open: CONTRACTS_PATH_X.id, isLoading: false, notice: 'delete' });
    app.addServiceNode();
    expect(await app.save()).toBe(true);
    expect(await app.files.nodes(CONTRACTS_PATH_X.file)).toContain('N');
  });

  it('one schema deleted, a new one created: X that has been read by then opens nothing', async () => {
    const app = await open({ schemas: 'X' });

    expect(await app.session.remove(CONTRACTS_PATH_X.id)).toEqual({ ok: true });
    expect(await app.session.create('Z')).toEqual({ ok: true });
    app.addServiceNode();
    await app.xEnds();
    expect(app.openings).toHaveLength(1);
    expect(app.names()).toEqual(['N']);
    expect(app.schemas()).toEqual(['Z']);
  });
});
