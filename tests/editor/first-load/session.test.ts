// @vitest-environment node
// SSD-868 (tester), S-1, S-2, S-4…S-7, S-9…S-18: the late read of the first schema against what the user did meanwhile.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DIR, X, Y, arrive, calm, expectOneWait, noteEdges, readingX } from './support';
import type { Held, World } from './support';

let world: World | null = null;
const open = async (options?: Parameters<typeof readingX>[0]) => (world = await readingX(options));

beforeEach(() => {
  world = null;
});
afterEach(() => {
  vi.restoreAllMocks();

  // FR-6 holds in every scenario, whatever it was written for
  if (world !== null) {
    expectOneWait(world.states);
  }
});

const quiet = (id: string | null) => ({ open: id, loading: false, notice: null });

describe('S-1 the user already edits another schema when X has been read', () => {
  it.each([
    ['on', 'chose Y'],
    ['off', 'chose Y'],
    ['on', 'created Z'],
  ] as const)('autosave %s, the user %s', async (autosave, action) => {
    const t = await open({ autosave: autosave === 'on', prepare: noteEdges(1) });
    const xBefore = await t.disk.inner.readText(`${DIR}/${X.file}`);

    if (action === 'chose Y') {
      await t.choose(Y.id);
    } else {
      expect(await t.session.create('Z')).toEqual({ ok: true });
    }

    const chosen = t.now().open!;

    expect(chosen).not.toBe(X.id);
    const before = t.names();

    t.addN();
    const session = t.session.getSnapshot().session;

    await t.xEnds();

    expect(t.now()).toEqual(quiet(chosen));
    expect(t.session.getSnapshot().session).toBe(session);
    expect(t.names()).toEqual([...before, 'N']);
    expect(await t.save()).toBe(true);
    expect(await t.files.nodes(t.fileOf(chosen))).toEqual([...before, 'N']);
    expect(await t.disk.inner.readText(`${DIR}/${X.file}`)).toBe(xBefore);
    expect(t.disk.writesOf('/x.json')).toBe(0);
    t.undo();
    expect(t.names()).toEqual(before);
    expect(t.openings).toEqual([chosen]);
  });
});

it('S-2 X has been read while the user is asked about the unsaved Y', async () => {
  const t = await open({ autosave: false });

  await t.choose(Y.id);
  t.addN();
  t.session.leave();
  await calm();
  expect(t.session.getSnapshot().leaveQuestion?.name).toBe('Y');

  await t.xEnds();
  expect(t.now()).toEqual(quiet(Y.id));
  expect(t.session.getSnapshot().leaveQuestion?.name).toBe('Y');
  expect(t.onLeave).not.toHaveBeenCalled();

  t.session.answerLeave('save');
  await calm();
  expect(await t.files.nodes(Y.file)).toContain('N');
  expect(await t.files.nodes(X.file)).not.toContain('N');
  expect(t.onLeave).toHaveBeenCalledTimes(1);
});

describe('S-4 X is already open by another read while the first one still runs', () => {
  it.each(['the user opened Y, then clicked X', '`start` was called again, as StrictMode does'])(
    '%s',
    async (how) => {
      const t = await open();

      if (how.startsWith('the user')) {
        await t.choose(Y.id);
        await t.choose(X.id);
      } else {
        t.session.start();
        await calm();
      }

      expect(t.now()).toEqual(quiet(X.id));
      t.addN();
      const session = t.session.getSnapshot().session;

      await t.xEnds();

      expect(t.session.getSnapshot().session).toBe(session);
      expect(t.names()).toEqual(['Of s_x', 'Billing', 'N']);
      expect(await t.save()).toBe(true);
      expect(await t.files.nodes(X.file)).toEqual(['Of s_x', 'Billing', 'N']);
      t.undo();
      expect(t.names()).toEqual(['Of s_x', 'Billing']);
    },
  );
});

describe('S-5 X has been read while Y is being read', () => {
  it.each([
    ['X, and Y later', (x: Held, y: Held) => [x, null, y]],
    ['X and Y in one tick, X first', (x: Held, y: Held) => [x, y]],
    ['X and Y in one tick, Y first', (x: Held, y: Held) => [y, x]],
  ] as const)('%s', async (_order, order) => {
    const t = await open();
    const y = t.disk.late('/y.json');

    t.session.select(Y.id);
    await arrive(y, 'the read of Y');

    for (const read of order(t.x, y)) {
      if (read !== null) {
        read.release();
      } else {
        await calm();
        expect(t.now()).toEqual({ open: null, loading: true, notice: null });
      }
    }

    await calm();

    expect(t.openings).toEqual([Y.id]);
    expect(t.now()).toEqual(quiet(Y.id));
    expect(t.states.filter((s) => s.open === null && !s.loading)).toEqual([]);
  });
});

describe('S-6 the action of the user failed, X opens after it', () => {
  /** Starts the action and gives its hold. */
  const actions: Record<string, { notice: string; begin: (t: World) => Held }> = {
    'choosing Y, its file cannot be read': {
      notice: 'load Y',
      begin: (t) => {
        const y = t.disk.hold('readText', '/y.json');

        t.session.select(Y.id);

        return y;
      },
    },
    'creating Z': {
      notice: 'create',
      begin: (t) => {
        const write = t.disk.hold('writeText', '/project.json');

        void t.session.create('Z');

        return write;
      },
    },
    'renaming Y and a click on Y': {
      notice: 'rename',
      begin: (t) => {
        const write = t.disk.hold('writeText', '/project.json');

        void t.session.rename(Y.id, 'R');
        t.session.select(Y.id);

        return write;
      },
    },
    'deleting Y': {
      notice: 'delete',
      begin: (t) => {
        const write = t.disk.hold('writeText', '/project.json');

        void t.session.remove(Y.id);

        return write;
      },
    },
    'deleting X': {
      notice: 'delete',
      begin: (t) => {
        const write = t.disk.hold('writeText', '/project.json');

        void t.session.remove(X.id);

        return write;
      },
    },
  };

  it.each(Object.keys(actions))('%s', async (what) => {
    const { begin, notice } = actions[what]!;
    const t = await open();
    const held = begin(t);

    await arrive(held, what);
    await t.xEnds();
    expect(t.now()).toEqual({ open: null, loading: true, notice: null });

    held.fail();
    await calm();

    expect(t.openings).toEqual([X.id]);
    expect(t.now()).toEqual({ open: X.id, loading: false, notice });
    // the reason of the refusal goes with it
    expect(t.session.getSnapshot().notice).toMatchObject({ error: { code: 'io' } });
    expect(t.disk.readsOf('/x.json')).toBe(1);
  });
});

describe('S-7 X has been read during a rename', () => {
  it.each([
    ['nothing', X],
    ['Y', Y],
  ] as const)('the user clicked %s', async (clicked, opened) => {
    const t = await open();
    const write = t.disk.hold('writeText', '/project.json');
    const renaming = t.session.rename(X.id, 'New');

    await arrive(write, 'project.json');

    if (clicked === 'Y') {
      t.session.select(Y.id);
    }

    await t.xEnds();
    expect(t.openings).toEqual([]);
    expect(t.now()).toEqual({ open: null, loading: true, notice: null });

    write.release();
    expect(await renaming).toEqual({ ok: true });
    await calm();

    expect(t.openings).toEqual([opened.id]);
    expect(t.now()).toEqual(quiet(opened.id));
    expect(t.schemas()).toEqual(['New', 'Y']);
    expect((await t.files.manifest()).schemas.map((e) => e.name)).toEqual(['New', 'Y']);
  });
});

describe('S-9 X was clicked last while another action ran (G-14)', () => {
  it.each([
    ['creating Z', 2],
    ['renaming Y, with a click on Y before', 1],
  ] as const)('%s', async (action, reads) => {
    const t = await open();
    const write = t.disk.hold('writeText', '/project.json');

    if (action === 'creating Z') {
      void t.session.create('Z');
    } else {
      void t.session.rename(Y.id, 'R');
      t.session.select(Y.id);
    }

    await arrive(write, 'project.json');
    t.session.select(X.id);
    write.release();
    await calm();
    await t.xEnds();

    expect(t.now()).toEqual(quiet(X.id));
    expect(t.openings.at(-1)).toBe(X.id);
    expect(t.openings).not.toContain(Y.id);
    expect(t.disk.readsOf('/x.json')).toBe(reads);
  });
});

it('S-10 X was clicked twice while it is being read', async () => {
  const t = await open();

  t.session.select(X.id);
  t.session.select(X.id);
  await calm();
  expect(t.now()).toEqual({ open: null, loading: true, notice: null });
  await t.xEnds();
  expect(t.now()).toEqual(quiet(X.id));
  t.addN();
  await calm();

  expect(t.disk.readsOf('/x.json')).toBe(1);
  expect(t.openings).toEqual([X.id]);
  expect(t.names()).toContain('N');
  expect(t.session.getSnapshot().isBusy).toBe(false);
  expect(t.now()).toEqual(quiet(X.id));
});

it('S-11 X was deleted from the list while a third schema is open (G-13)', async () => {
  const t = await open({ schemas: 'XYW' });

  await t.choose(t.w.id);
  const before = t.names();

  t.addN();
  const session = t.session.getSnapshot().session;

  expect(await t.session.remove(X.id)).toEqual({ ok: true });
  await t.xFails();

  expect(t.session.getSnapshot().session).toBe(session);
  expect(t.now()).toEqual(quiet(t.w.id));
  expect(t.names()).toEqual([...before, 'N']);
  t.undo();
  expect(t.names()).toEqual(before);
  expect(t.schemas()).toEqual(['Y', 'W']);
});

it('S-12 X could not be read, the user clicked it', async () => {
  const t = await open();

  await t.xFails();
  expect(t.now()).toEqual({ open: null, loading: false, notice: 'load X' });
  await t.choose(X.id);

  expect(t.now()).toEqual(quiet(X.id));
  expect(t.disk.readsOf('/x.json')).toBe(2);
});

describe('S-13 X was deleted while it is being read', () => {
  it.each([
    ['X, Y and W', 'XYW', 'after', quiet(Y.id), ['Y', 'W']],
    ['X and Y', 'XY', 'during', quiet(Y.id), ['Y']],
    ['X alone', 'X', 'after', quiet(null), []],
    ['X and an unreadable Y', 'XY', 'after', { ...quiet(null), notice: 'load Y' }, ['Y']],
  ] as const)('%s', async (name, schemas, when, result, left) => {
    const t = await open({ schemas });
    const neighbour = schemas === 'X' ? null : t.disk.hold('readText', '/y.json');
    const write = when === 'during' ? t.disk.hold('writeText', '/project.json') : null;
    const removing = t.session.remove(X.id);

    if (write !== null) {
      await arrive(write, 'project.json');
      await t.xEnds();
      expect(t.now()).toEqual({ open: null, loading: true, notice: null });
      write.release();
    }

    if (neighbour !== null) {
      await calm();
      expect(neighbour.reached(), 'Y is being read').toBe(true);
      expect(t.now()).toEqual({ open: null, loading: true, notice: null });

      if (name === 'X and an unreadable Y') {
        neighbour.fail();
      } else {
        neighbour.release();
      }
    }

    expect(await removing).toEqual({ ok: true });
    await calm();
    expect(t.now()).toEqual(result);

    if (when === 'after') {
      await t.xFails();
    }

    expect(t.now()).toEqual(result);
    expect(t.openings).toEqual(result.open === null ? [] : [Y.id]);
    expect(t.schemas()).toEqual(left);
    expect(t.states.filter((s) => s.notice?.startsWith('load') && s.notice !== 'load Y')).toEqual(
      [],
    );
  });
});

describe('S-14 X could not be read', () => {
  const failY = async (t: World) => {
    t.disk.failOn('readText', '/y.json', 1);
    await t.choose(Y.id);
    expect(t.now().notice).toBe('load Y');
  };

  const rows: Record<string, { open?: string; notice: string | null; go: (t: World) => unknown }> =
    {
      'the user did nothing': { notice: 'load X', go: (t) => t.xFails() },
      'the user opened Y, then X failed': {
        open: Y.id,
        notice: null,
        go: async (t) => {
          await t.choose(Y.id);
          await t.xFails();
        },
      },
      'Y failed, then X failed': {
        notice: 'load Y',
        go: async (t) => {
          await failY(t);
          await t.xFails();
        },
      },
      'X failed while Y was being read, then Y failed': {
        notice: 'load Y',
        go: async (t) => {
          const y = t.disk.hold('readText', '/y.json');

          t.session.select(Y.id);
          await arrive(y, 'the read of Y');
          await t.xFails();
          expect(t.now()).toEqual({ open: null, loading: true, notice: null });
          y.fail();
          await calm();
        },
      },
      'Y failed, the user closed the notice, then X failed': {
        notice: 'load X',
        go: async (t) => {
          await failY(t);
          t.session.report(null);
          await t.xFails();
        },
      },
      'X failed while it was being renamed to New': {
        notice: 'load New',
        go: async (t) => {
          const write = t.disk.hold('writeText', '/project.json');
          const renaming = t.session.rename(X.id, 'New');

          await arrive(write, 'project.json');
          await t.xFails();
          expect(t.now()).toEqual({ open: null, loading: true, notice: null });
          write.release();
          expect(await renaming).toEqual({ ok: true });
          await calm();
        },
      },
    };

  it.each(Object.keys(rows))('%s', async (what) => {
    const { go, notice, open: opened = null } = rows[what]!;
    const t = await open();

    await go(t);
    expect(t.now()).toEqual({ open: opened, loading: false, notice });
    const about = (n: string | null) => n === 'load X' || n === 'load New';
    const shown = t.states.map((s) => s.notice).filter(about);

    expect([...new Set(shown)]).toEqual(about(notice) ? [notice] : []);
  });
});

it('S-15 no schema is left while the first read of X still runs', async () => {
  const t = await open();

  await t.choose(Y.id);
  expect(await t.session.remove(Y.id)).toEqual({ ok: true });
  expect(await t.session.remove(X.id)).toEqual({ ok: true });
  expect(t.schemas()).toEqual([]);
  expect(t.now()).toEqual(quiet(null));
  // X was the neighbour of the deleted Y: an ordinary opening, by a read of its own
  expect(t.openings).toEqual([Y.id, X.id]);
  const before = t.session.getSnapshot();
  const count = t.states.length;

  await t.xEnds();

  expect(t.session.getSnapshot()).toBe(before);
  expect(t.states).toHaveLength(count);
  expect(t.openings).toEqual([Y.id, X.id]);
});

describe('S-16 the user does nothing', () => {
  it.each([
    ['nodes and edges', null],
    ['not a single node', null],
    ['two edges at a note', 'dropped 2'],
  ] as const)('X holds %s', async (content, notice) => {
    const t = await open({
      prepare: async (disk) => {
        if (content === 'two edges at a note') {
          await noteEdges(2)(disk);
        }

        if (content !== 'not a single node') {
          return;
        }

        const path = `${DIR}/${X.file}`;
        const schema = JSON.parse(await disk.inner.readText(path)) as object;

        Object.assign(schema, { nodes: [], edges: [], layout: { nodes: {}, edges: {} } });
        await disk.inner.writeText(path, JSON.stringify(schema));
      },
    });

    await t.xEnds();

    expect(t.now()).toEqual({ open: X.id, loading: false, notice });
    expect(t.openings).toEqual([X.id]);
    expect(t.unsaved()).toBe(false);
    // NFR-1: one read of the file of X and nothing else
    expect(t.disk.log).toEqual([{ op: 'readText', path: `${DIR}/${X.file}` }]);
    expect(t.states.filter((s) => s.open === null && !s.loading)).toEqual([]);
  });
});

it('S-17 Y failed, and X that opened then has lost edges at a note (G-15)', async () => {
  const t = await open({ prepare: noteEdges(2) });

  t.disk.failOn('readText', '/y.json', 1);
  await t.choose(Y.id);
  expect(t.now()).toEqual({ open: null, loading: true, notice: 'load Y' });
  await t.xEnds();
  // both are told: the bar of the opening does not replace the refusal (SSD-186)
  expect(t.now()).toEqual({ open: X.id, loading: false, notice: 'dropped 2 + load Y' });
});

describe('S-18 leaving does not wait for the read of X', () => {
  it('"Back to projects", and the screen is closed', async () => {
    const t = await open();

    t.session.leave();
    await calm();
    expect(t.onLeave).toHaveBeenCalledTimes(1);
    t.session.dispose();
    await t.xEnds();
    expect(t.onLeave).toHaveBeenCalledTimes(1);
    expect(t.disk.writes()).toBe(0);
  });

  it('the window is closed', async () => {
    const t = await open();
    let ended = false;

    void t.session.unsavedWork.flush().then(() => (ended = true));
    await calm();
    expect(ended).toBe(true);
    expect(t.session.unsavedWork.hasUnsavedChanges()).toBe(false);
    await t.xEnds();
    expect(t.disk.writes()).toBe(0);
    expect(t.onLeave).not.toHaveBeenCalled();
  });
});
