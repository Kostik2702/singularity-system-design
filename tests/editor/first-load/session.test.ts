// @vitest-environment node
// The late read of the first schema against what the user did meanwhile.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DIR,
  CONTRACTS_PATH_X,
  CONTRACTS_PATH_Y,
  arrive,
  calm,
  expectOneWait,
  noteEdges,
  readingX,
} from './support';
import type { Held, World } from './support';

let world: World | null = null;

async function open(options?: Parameters<typeof readingX>[0]) {
  world = await readingX(options);

  return world;
}

beforeEach(() => {
  world = null;
});

afterEach(() => {
  vi.restoreAllMocks();

  // the wait ends once and never comes back, whatever the scenario was written for
  if (world !== null) {
    expectOneWait(world.states);
  }
});

function quiet(id: string | null) {
  return { open: id, isLoading: false, notice: null };
}

type App = Awaited<ReturnType<typeof open>>;

interface Chosen {
  chosen: string;
  session: unknown;
  names: string[];
}

function expectStillChosen(app: App, { chosen, session, names }: Chosen) {
  expect(app.now()).toEqual(quiet(chosen));
  expect(app.session.getSnapshot().session).toBe(session);
  expect(app.names()).toEqual([...names, 'N']);
}

describe('S-1 the user already edits another schema when X has been read', () => {
  it.each([
    ['on', 'chose Y'],
    ['off', 'chose Y'],
    ['on', 'created Z'],
  ] as const)('autosave %s, the user %s', async (autosave, action) => {
    const app = await open({ autosave: autosave === 'on', prepare: noteEdges(1) });
    const xBefore = await app.disk.inner.readText(`${DIR}/${CONTRACTS_PATH_X.file}`);

    if (action === 'chose Y') {
      await app.choose(CONTRACTS_PATH_Y.id);
    } else {
      expect(await app.session.create('Z')).toEqual({ ok: true });
    }

    const chosen = app.now().open!;

    expect(chosen).not.toBe(CONTRACTS_PATH_X.id);
    const before = app.names();

    app.addServiceNode();
    const session = app.session.getSnapshot().session;

    await app.xEnds();

    expectStillChosen(app, { chosen, session, names: before });
    expect(await app.save()).toBe(true);
    expect(await app.files.nodes(app.fileOf(chosen))).toEqual([...before, 'N']);
    expect(await app.disk.inner.readText(`${DIR}/${CONTRACTS_PATH_X.file}`)).toBe(xBefore);
    expect(app.disk.writesOf('/x.json')).toBe(0);
    app.undo();
    expect(app.names()).toEqual(before);
    expect(app.openings).toEqual([chosen]);
  });
});

it('S-2 X has been read while the user is asked about the unsaved Y', async () => {
  const app = await open({ autosave: false });

  await app.choose(CONTRACTS_PATH_Y.id);
  app.addServiceNode();
  app.session.leave();
  await calm();
  expect(app.session.getSnapshot().leaveQuestion?.name).toBe('Y');

  await app.xEnds();
  expect(app.now()).toEqual(quiet(CONTRACTS_PATH_Y.id));
  expect(app.session.getSnapshot().leaveQuestion?.name).toBe('Y');
  expect(app.onLeave).not.toHaveBeenCalled();

  app.session.answerLeave('save');
  await calm();
  expect(await app.files.nodes(CONTRACTS_PATH_Y.file)).toContain('N');
  expect(await app.files.nodes(CONTRACTS_PATH_X.file)).not.toContain('N');
  expect(app.onLeave).toHaveBeenCalledTimes(1);
});

describe('S-4 X is already open by another read while the first one still runs', () => {
  it.each(['the user opened Y, then clicked X', '`start` was called again, as StrictMode does'])(
    '%s',
    async (how) => {
      const app = await open();

      if (how.startsWith('the user')) {
        await app.choose(CONTRACTS_PATH_Y.id);
        await app.choose(CONTRACTS_PATH_X.id);
      } else {
        app.session.start();
        await calm();
      }

      expect(app.now()).toEqual(quiet(CONTRACTS_PATH_X.id));
      app.addServiceNode();
      const session = app.session.getSnapshot().session;

      await app.xEnds();

      expect(app.session.getSnapshot().session).toBe(session);
      expect(app.names()).toEqual(['Of s_x', 'Billing', 'N']);
      expect(await app.save()).toBe(true);
      expect(await app.files.nodes(CONTRACTS_PATH_X.file)).toEqual(['Of s_x', 'Billing', 'N']);
      app.undo();
      expect(app.names()).toEqual(['Of s_x', 'Billing']);
    },
  );
});

describe('S-5 X has been read while Y is being read', () => {
  it.each([
    ['X, and Y later', (heldX: Held, heldY: Held) => [heldX, null, heldY]],
    ['X and Y in one tick, X first', (heldX: Held, heldY: Held) => [heldX, heldY]],
    ['X and Y in one tick, Y first', (heldX: Held, heldY: Held) => [heldY, heldX]],
  ] as const)('%s', async (_order, order) => {
    const app = await open();
    const heldY = app.disk.late('/y.json');

    app.session.select(CONTRACTS_PATH_Y.id);
    await arrive(heldY, 'the read of Y');

    for (const read of order(app.heldX, heldY)) {
      if (read === null) {
        await calm();
        expect(app.now()).toEqual({ open: null, isLoading: true, notice: null });
      } else {
        read.release();
      }
    }

    await calm();

    expect(app.openings).toEqual([CONTRACTS_PATH_Y.id]);
    expect(app.now()).toEqual(quiet(CONTRACTS_PATH_Y.id));
    expect(app.states.filter((seen) => seen.open === null && !seen.isLoading)).toEqual([]);
  });
});

describe('S-6 the action of the user failed, X opens after it', () => {
  /** Starts the action and gives its hold. */
  const actions: Record<string, { notice: string; begin: (app: World) => Held }> = {
    'choosing Y, its file cannot be read': {
      notice: 'load Y',
      begin: (app) => {
        const heldY = app.disk.hold('readText', '/y.json');

        app.session.select(CONTRACTS_PATH_Y.id);

        return heldY;
      },
    },
    'creating Z': {
      notice: 'create',
      begin: (app) => {
        const write = app.disk.hold('writeText', '/project.json');

        void app.session.create('Z');

        return write;
      },
    },
    'renaming Y and a click on Y': {
      notice: 'rename',
      begin: (app) => {
        const write = app.disk.hold('writeText', '/project.json');

        void app.session.rename(CONTRACTS_PATH_Y.id, 'R');
        app.session.select(CONTRACTS_PATH_Y.id);

        return write;
      },
    },
    'deleting Y': {
      notice: 'delete',
      begin: (app) => {
        const write = app.disk.hold('writeText', '/project.json');

        void app.session.remove(CONTRACTS_PATH_Y.id);

        return write;
      },
    },
    'deleting X': {
      notice: 'delete',
      begin: (app) => {
        const write = app.disk.hold('writeText', '/project.json');

        void app.session.remove(CONTRACTS_PATH_X.id);

        return write;
      },
    },
  };

  it.each(Object.keys(actions))('%s', async (what) => {
    const { begin, notice } = actions[what]!;
    const app = await open();
    const held = begin(app);

    await arrive(held, what);
    await app.xEnds();
    expect(app.now()).toEqual({ open: null, isLoading: true, notice: null });

    held.fail();
    await calm();

    expect(app.openings).toEqual([CONTRACTS_PATH_X.id]);
    expect(app.now()).toEqual({ open: CONTRACTS_PATH_X.id, isLoading: false, notice });
    // the reason of the refusal goes with it
    expect(app.session.getSnapshot().notice).toMatchObject({ error: { code: 'io' } });
    expect(app.disk.readsOf('/x.json')).toBe(1);
  });
});

describe('S-7 X has been read during a rename', () => {
  it.each([
    ['nothing', CONTRACTS_PATH_X],
    ['Y', CONTRACTS_PATH_Y],
  ] as const)('the user clicked %s', async (clicked, opened) => {
    const app = await open();
    const write = app.disk.hold('writeText', '/project.json');
    const renaming = app.session.rename(CONTRACTS_PATH_X.id, 'New');

    await arrive(write, 'project.json');

    if (clicked === 'Y') {
      app.session.select(CONTRACTS_PATH_Y.id);
    }

    await app.xEnds();
    expect(app.openings).toEqual([]);
    expect(app.now()).toEqual({ open: null, isLoading: true, notice: null });

    write.release();
    expect(await renaming).toEqual({ ok: true });
    await calm();

    expect(app.openings).toEqual([opened.id]);
    expect(app.now()).toEqual(quiet(opened.id));
    expect(app.schemas()).toEqual(['New', 'Y']);
    expect((await app.files.manifest()).schemas.map((entry) => entry.name)).toEqual(['New', 'Y']);
  });
});

describe('S-9 X was clicked last while another action ran (G-14)', () => {
  it.each([
    ['creating Z', 2],
    ['renaming Y, with a click on Y before', 1],
  ] as const)('%s', async (action, reads) => {
    const app = await open();
    const write = app.disk.hold('writeText', '/project.json');

    if (action === 'creating Z') {
      void app.session.create('Z');
    } else {
      void app.session.rename(CONTRACTS_PATH_Y.id, 'R');
      app.session.select(CONTRACTS_PATH_Y.id);
    }

    await arrive(write, 'project.json');
    app.session.select(CONTRACTS_PATH_X.id);
    write.release();
    await calm();
    await app.xEnds();

    expect(app.now()).toEqual(quiet(CONTRACTS_PATH_X.id));
    expect(app.openings.at(-1)).toBe(CONTRACTS_PATH_X.id);
    expect(app.openings).not.toContain(CONTRACTS_PATH_Y.id);
    expect(app.disk.readsOf('/x.json')).toBe(reads);
  });
});

it('S-10 X was clicked twice while it is being read', async () => {
  const app = await open();

  app.session.select(CONTRACTS_PATH_X.id);
  app.session.select(CONTRACTS_PATH_X.id);
  await calm();
  expect(app.now()).toEqual({ open: null, isLoading: true, notice: null });
  await app.xEnds();
  expect(app.now()).toEqual(quiet(CONTRACTS_PATH_X.id));
  app.addServiceNode();
  await calm();

  expect(app.disk.readsOf('/x.json')).toBe(1);
  expect(app.openings).toEqual([CONTRACTS_PATH_X.id]);
  expect(app.names()).toContain('N');
  expect(app.session.getSnapshot().isBusy).toBe(false);
  expect(app.now()).toEqual(quiet(CONTRACTS_PATH_X.id));
});

it('S-11 X was deleted from the list while a third schema is open (G-13)', async () => {
  const app = await open({ schemas: 'XYW' });

  await app.choose(app.world.id);
  const before = app.names();

  app.addServiceNode();
  const session = app.session.getSnapshot().session;

  expect(await app.session.remove(CONTRACTS_PATH_X.id)).toEqual({ ok: true });
  await app.xFails();

  expect(app.session.getSnapshot().session).toBe(session);
  expect(app.now()).toEqual(quiet(app.world.id));
  expect(app.names()).toEqual([...before, 'N']);
  app.undo();
  expect(app.names()).toEqual(before);
  expect(app.schemas()).toEqual(['Y', 'W']);
});

it('S-12 X could not be read, the user clicked it', async () => {
  const app = await open();

  await app.xFails();
  expect(app.now()).toEqual({ open: null, isLoading: false, notice: 'load X' });
  await app.choose(CONTRACTS_PATH_X.id);

  expect(app.now()).toEqual(quiet(CONTRACTS_PATH_X.id));
  expect(app.disk.readsOf('/x.json')).toBe(2);
});

describe('S-13 X was deleted while it is being read', () => {
  it.each([
    [
      'X, Y and W',
      {
        name: 'X, Y and W',
        schemas: 'XYW',
        when: 'after',
        result: quiet(CONTRACTS_PATH_Y.id),
        left: ['Y', 'W'],
      },
    ],
    [
      'X and Y',
      {
        name: 'X and Y',
        schemas: 'XY',
        when: 'during',
        result: quiet(CONTRACTS_PATH_Y.id),
        left: ['Y'],
      },
    ],
    ['X alone', { name: 'X alone', schemas: 'X', when: 'after', result: quiet(null), left: [] }],
    [
      'X and an unreadable Y',
      {
        name: 'X and an unreadable Y',
        schemas: 'XY',
        when: 'after',
        result: { ...quiet(null), notice: 'load Y' },
        left: ['Y'],
      },
    ],
  ] as const)('%s', async (_title, { name, schemas, when, result, left }) => {
    const app = await open({ schemas });
    const neighbour = schemas === 'X' ? null : app.disk.hold('readText', '/y.json');
    const write = when === 'during' ? app.disk.hold('writeText', '/project.json') : null;
    const removing = app.session.remove(CONTRACTS_PATH_X.id);

    if (write !== null) {
      await arrive(write, 'project.json');
      await app.xEnds();
      expect(app.now()).toEqual({ open: null, isLoading: true, notice: null });
      write.release();
    }

    if (neighbour !== null) {
      await calm();
      expect(neighbour.reached(), 'Y is being read').toBe(true);
      expect(app.now()).toEqual({ open: null, isLoading: true, notice: null });

      if (name === 'X and an unreadable Y') {
        neighbour.fail();
      } else {
        neighbour.release();
      }
    }

    expect(await removing).toEqual({ ok: true });
    await calm();
    expect(app.now()).toEqual(result);

    if (when === 'after') {
      await app.xFails();
    }

    expect(app.now()).toEqual(result);
    expect(app.openings).toEqual(result.open === null ? [] : [CONTRACTS_PATH_Y.id]);
    expect(app.schemas()).toEqual(left);
    expect(
      app.states.filter((seen) => seen.notice?.startsWith('load') && seen.notice !== 'load Y'),
    ).toEqual([]);
  });
});

describe('S-14 X could not be read', () => {
  const failY = async (app: World) => {
    app.disk.failOn('readText', '/y.json', 1);
    await app.choose(CONTRACTS_PATH_Y.id);
    expect(app.now().notice).toBe('load Y');
  };

  const rows: Record<
    string,
    { open?: string; notice: string | null; go: (app: World) => unknown }
  > = {
    'the user did nothing': { notice: 'load X', go: (app) => app.xFails() },
    'the user opened Y, then X failed': {
      open: CONTRACTS_PATH_Y.id,
      notice: null,
      go: async (app) => {
        await app.choose(CONTRACTS_PATH_Y.id);
        await app.xFails();
      },
    },
    'Y failed, then X failed': {
      notice: 'load Y',
      go: async (app) => {
        await failY(app);
        await app.xFails();
      },
    },
    'X failed while Y was being read, then Y failed': {
      notice: 'load Y',
      go: async (app) => {
        const heldY = app.disk.hold('readText', '/y.json');

        app.session.select(CONTRACTS_PATH_Y.id);
        await arrive(heldY, 'the read of Y');
        await app.xFails();
        expect(app.now()).toEqual({ open: null, isLoading: true, notice: null });
        heldY.fail();
        await calm();
      },
    },
    'Y failed, the user closed the notice, then X failed': {
      notice: 'load X',
      go: async (app) => {
        await failY(app);
        app.session.report(null);
        await app.xFails();
      },
    },
    'X failed while it was being renamed to New': {
      notice: 'load New',
      go: async (app) => {
        const write = app.disk.hold('writeText', '/project.json');
        const renaming = app.session.rename(CONTRACTS_PATH_X.id, 'New');

        await arrive(write, 'project.json');
        await app.xFails();
        expect(app.now()).toEqual({ open: null, isLoading: true, notice: null });
        write.release();
        expect(await renaming).toEqual({ ok: true });
        await calm();
      },
    },
  };

  it.each(Object.keys(rows))('%s', async (what) => {
    const { go, notice, open: opened = null } = rows[what]!;
    const app = await open();

    await go(app);
    expect(app.now()).toEqual({ open: opened, isLoading: false, notice });
    const about = (name: string | null) => name === 'load X' || name === 'load New';
    const shown = app.states.map((seen) => seen.notice).filter(about);

    expect([...new Set(shown)]).toEqual(about(notice) ? [notice] : []);
  });
});

it('S-15 no schema is left while the first read of X still runs', async () => {
  const app = await open();

  await app.choose(CONTRACTS_PATH_Y.id);
  expect(await app.session.remove(CONTRACTS_PATH_Y.id)).toEqual({ ok: true });
  expect(await app.session.remove(CONTRACTS_PATH_X.id)).toEqual({ ok: true });
  expect(app.schemas()).toEqual([]);
  expect(app.now()).toEqual(quiet(null));
  // X was the neighbour of the deleted Y: an ordinary opening, by a read of its own
  expect(app.openings).toEqual([CONTRACTS_PATH_Y.id, CONTRACTS_PATH_X.id]);
  const before = app.session.getSnapshot();
  const count = app.states.length;

  await app.xEnds();

  expect(app.session.getSnapshot()).toBe(before);
  expect(app.states).toHaveLength(count);
  expect(app.openings).toEqual([CONTRACTS_PATH_Y.id, CONTRACTS_PATH_X.id]);
});

describe('S-16 the user does nothing', () => {
  it.each([
    ['nodes and edges', null],
    ['not a single node', null],
    ['two edges at a note', 'dropped 2'],
  ] as const)('X holds %s', async (content, notice) => {
    const app = await open({
      prepare: async (disk) => {
        if (content === 'two edges at a note') {
          await noteEdges(2)(disk);
        }

        if (content !== 'not a single node') {
          return;
        }

        const path = `${DIR}/${CONTRACTS_PATH_X.file}`;
        const schema = JSON.parse(await disk.inner.readText(path)) as object;

        Object.assign(schema, { nodes: [], edges: [], layout: { nodes: {}, edges: {} } });
        await disk.inner.writeText(path, JSON.stringify(schema));
      },
    });

    await app.xEnds();

    expect(app.now()).toEqual({ open: CONTRACTS_PATH_X.id, isLoading: false, notice });
    expect(app.openings).toEqual([CONTRACTS_PATH_X.id]);
    expect(app.unsaved()).toBe(false);
    // the late read costs one read of the file of X and nothing else
    expect(app.disk.log).toEqual([{ op: 'readText', path: `${DIR}/${CONTRACTS_PATH_X.file}` }]);
    expect(app.states.filter((seen) => seen.open === null && !seen.isLoading)).toEqual([]);
  });
});

it('S-17 Y failed, and X that opened then has lost edges at a note (G-15)', async () => {
  const app = await open({ prepare: noteEdges(2) });

  app.disk.failOn('readText', '/y.json', 1);
  await app.choose(CONTRACTS_PATH_Y.id);
  expect(app.now()).toEqual({ open: null, isLoading: true, notice: 'load Y' });
  await app.xEnds();
  // both are told: the bar of the opening does not replace the refusal
  expect(app.now()).toEqual({
    open: CONTRACTS_PATH_X.id,
    isLoading: false,
    notice: 'dropped 2 + load Y',
  });
});

describe('S-18 leaving does not wait for the read of X', () => {
  it('"Back to projects", and the screen is closed', async () => {
    const app = await open();

    app.session.leave();
    await calm();
    expect(app.onLeave).toHaveBeenCalledTimes(1);
    app.session.dispose();
    await app.xEnds();
    expect(app.onLeave).toHaveBeenCalledTimes(1);
    expect(app.disk.writes()).toBe(0);
  });

  it('the window is closed', async () => {
    const app = await open();
    let isEnded = false;

    void app.session.unsavedWork.flush().then(() => {
      isEnded = true;
    });

    await calm();
    expect(isEnded).toBe(true);
    expect(app.session.unsavedWork.hasUnsavedChanges()).toBe(false);
    await app.xEnds();
    expect(app.disk.writes()).toBe(0);
    expect(app.onLeave).not.toHaveBeenCalled();
  });
});
