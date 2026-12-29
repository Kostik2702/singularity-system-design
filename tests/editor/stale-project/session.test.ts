// @vitest-environment node
// SSD-789, part 1 (tester): the screen of a project (window 1) while another window deletes, renames or moves schemas.
// Scenarios S-5, S-7, S-9, S-18, S-21, S-38 of the ticket, S-50, S-51, S-57 and S-58 through the session, and the
// half-written step; S-22, S-39 and S-47 of SSD-829 and the file "Start over" is about (G-51). Expectations come from the
// tickets. The files are read past the application.
import { describe, expect, it, vi } from 'vitest';
import { createInstance } from 'i18next';
import ru from '../../../src/i18n/locales/ru.json';
import { errorReason } from '../../../src/features/app-context';
import { createCloseGuard } from '../../../src/app/close-guard';
import { contractsFileOf } from '../../../src/storage/projects';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';
import {
  A,
  B,
  D,
  OF_Y,
  X,
  Z,
  contractsOf,
  markOf,
  memoryWorld,
  namesake,
  ok,
  part,
  schemaOf,
  text,
} from '../../storage/stale-project/support';
import type { Seed, World } from '../../storage/stale-project/support';

const until = (check: () => void | Promise<void>) =>
  vi.waitFor(check, { timeout: 5000, interval: 10 });
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

/** Window 1 as a session of the screen, its first schema open. */
async function screen(options: { autosave: boolean; seeds?: Seed[] }) {
  const w = await memoryWorld(options.seeds ?? [X, Z]);

  // the index of the schemas promises the contract that is in the file
  for (const seed of options.seeds ?? [X, Z]) {
    const schema = schemaOf(seed.id, seed.name) as unknown as { edges: object[] };

    schema.edges = schema.edges.map((e) => ({ ...e, contractCount: 1 }));
    await w.put(seed.file, text(schema));
    // a reversal turns the responsibility round, so both files change
    const contracts = contractsOf(seed.id) as unknown as { edges: Record<string, object[]> };

    contracts.edges.e_1 = contracts.edges.e_1!.map((c) => ({
      ...c,
      responsibility: { from: 'A' },
    }));
    await w.put(contractsFileOf(seed.file), text(contracts));
  }

  const { st, project } = await w.open();
  const onLeave = vi.fn();
  const session = createProjectSession({
    storage: st,
    initial: project,
    getAutosave: () => options.autosave,
    onLeave,
  });

  session.start();
  await until(() => expect(session.getSnapshot().session).not.toBeNull());
  const open = () => session.getSnapshot().session!;
  const guard = createCloseGuard({
    getWork: () => session.unsavedWork,
    getAutosave: () => options.autosave,
  });

  return {
    w,
    st,
    session,
    open,
    onLeave,
    guard,
    status: () => open().persistence.status,
    question: () => session.getSnapshot().leaveQuestion,
    dispatch: (command: unknown) =>
      open()
        .store.getState()
        .dispatch(command as never),
    /** An edit that is seen in the file: one more node. */
    mark: (name: string, id: string) =>
      expect(
        open()
          .store.getState()
          .dispatch({
            type: 'addNode',
            args: { id, type: 'service', name, position: { x: 900, y: 0 } },
          }),
      ).toMatchObject({ ok: true }),
    /** The window is asked to close; `stopped` says whether it stays. */
    close: () => {
      const preventDefault = vi.fn();
      const done = guard.onCloseRequest({ preventDefault } as never);

      return { done, stopped: () => preventDefault.mock.calls.length > 0 };
    },
  };
}

type Screen = Awaited<ReturnType<typeof screen>>;
const nodesIn = async (w: World, file: string): Promise<string[]> =>
  (JSON.parse(await w.get(file)) as { nodes: { name: string }[] }).nodes.map((n) => n.name);

it('S-5 repeated saves make no more copies, also after window 2 deletes X once more', async () => {
  const s = await screen({ autosave: true });
  const { w } = s;
  const { y } = await namesake(w);
  const before = await w.snap();
  const names = await w.names();

  for (const n of [1, 2, 3]) {
    s.mark(`edit ${n}`, `n_e${n}`);
    await until(() => expect(s.status()).toBe('saved'));
  }

  expect((await w.names()).filter((n) => !names.includes(n))).toEqual(['x-2.json']);
  expect(await nodesIn(w, 'schemas/x-2.json')).toEqual(
    expect.arrayContaining(['edit 1', 'edit 2', 'edit 3']),
  );

  const two = await w.open();

  ok(await two.drop(X.id));
  expect(await w.has('schemas/x-2.json')).toBe(false);
  s.mark('edit 4', 'n_e4');
  await until(() => expect(s.status()).toBe('saved'));
  const places = await w.places();

  expect(places.filter(([id]) => id === X.id)).toHaveLength(1);
  const holders = [];

  for (const n of (await w.names()).filter((name) => !name.includes('contracts'))) {
    if (JSON.parse(await w.get(`schemas/${n}`)).id === X.id) {
      holders.push(`schemas/${n}`);
    }
  }

  expect(holders).toEqual([await w.fileOf(X.id)]);
  expect(await nodesIn(w, holders[0]!)).toContain('edit 4');
  expect(part(await w.snap(), OF_Y)).toEqual(part(before, OF_Y));
  expect(await w.fileOf(y)).toBe(X.file);
  await w.healthy();
}, 20_000);

describe('S-7 the edit is not saved yet and X is left', () => {
  it.each<[string, (s: Screen) => Promise<void>]>([
    [
      'to Z',
      async (s) => {
        s.session.select(Z.id);
        await until(() => expect(s.open().schemaId).toBe(Z.id));
      },
    ],
    [
      'to the list of projects',
      async (s) => {
        s.session.leave();
        await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
      },
    ],
    [
      'with the window',
      async (s) => {
        const asked = vi.fn();

        s.guard.subscribe(() => s.guard.getState().open && asked());
        const closing = s.close();

        await closing.done;
        expect(closing.stopped()).toBe(false);
        expect(asked).not.toHaveBeenCalled();
      },
    ],
  ])('%s: no question, nothing is lost', async (_label, go) => {
    const s = await screen({ autosave: true });
    const { y } = await namesake(s.w);
    const before = await s.w.snap();

    s.mark('late edit', 'n_late');
    expect(s.status()).toBe('dirty');
    await go(s);
    expect(s.question()).toBeNull();
    expect(part(await s.w.snap(), OF_Y)).toEqual(part(before, OF_Y));
    const project = await s.w.healthy();

    expect(
      project.manifest.schemas
        .filter((e) => e.name === 'x')
        .map((e) => e.id)
        .sort(),
    ).toEqual([X.id, y].sort());
    expect(await nodesIn(s.w, (await s.w.fileOf(X.id))!)).toContain('late edit');
  });
});

it('S-9 X is deleted in this window and its autosave comes late: X does not come back', async () => {
  const s = await screen({ autosave: true });

  s.mark('late edit', 'n_late');
  let release = (): void => {};
  const held = new Promise<void>((resolve) => (release = resolve));

  // the deletion is under way: it waits before its write of project.json
  s.st.before('writeText', 'project.json', 1, () => held);
  const removed = s.session.remove(X.id);

  await until(() => expect(s.status()).toBe('saving')); // the timer of the autosave fired
  release();
  expect(await removed).toEqual({ ok: true });
  await settle();
  expect((await s.w.places()).map(([id]) => id)).toEqual([Z.id]);
  expect(s.session.getSnapshot().project.manifest.schemas.map((e) => e.id)).toEqual([Z.id]);
  expect(await s.w.names()).toEqual(['z.contracts.json', 'z.json']);
  await s.w.healthy();
});

it('S-18 the name another window gave to Z is not taken back', async () => {
  const s = await screen({ autosave: false });

  ok(await (await s.w.open()).rename(Z.id, 'Новое имя'));
  s.mark('edit of X', 'n_x');
  await s.open().persistence.save();
  expect(s.status()).toBe('saved');
  s.session.select(Z.id);
  await until(() => expect(s.open().schemaId).toBe(Z.id));
  s.mark('edit of Z', 'n_z');
  await s.open().persistence.save();
  expect(s.status()).toBe('saved');
  expect((await s.w.entries()).find((e) => e.id === Z.id)?.name).toBe('Новое имя');
  expect(JSON.parse(await s.w.get(Z.file)).name).toBe('Новое имя');
  expect(await nodesIn(s.w, Z.file)).toContain('edit of Z');
});

/** The contracts are open, the edge that has them is reversed. */
async function reversed(s: Screen, arrange: (s: Screen) => Promise<unknown>) {
  await s.open().contracts.enter();
  expect(s.open().store.getState().contracts.kind).toBe('ready');
  await arrange(s);
  expect(s.dispatch({ type: 'reverseEdge', id: 'e_1' })).toMatchObject({ ok: true });
  expect(s.open().persistence.contractsSettled()).toBe(false);

  return s.w.snap();
}

const out = {
  async leave(s: Screen): Promise<void> {
    s.session.leave();
    await until(() => expect(s.question()).not.toBeNull());
    expect(s.question()!.linkedHalfSaved ?? false).toBe(false);
    s.session.answerLeave('discard');
    await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
  },
  async close(s: Screen): Promise<void> {
    const closing = s.close();

    await until(() => expect(s.guard.getState().open).toBe(true));
    expect(s.guard.getState().linkedHalfSaved ?? false).toBe(false);
    s.guard.answer('discard');
    await closing.done;
    expect(closing.stopped()).toBe(false);
  },
};

/** Both files of X as they lie at `file`: the arrow is turned, and the contracts with it; the entry names the file. */
async function reversedOnDisk(s: Screen, file: string): Promise<void> {
  expect((await s.w.entries()).find((e) => e.id === X.id)).toMatchObject({ file, name: 'x' });
  const schema = JSON.parse(await s.w.get(file));

  expect(schema.id).toBe(X.id);
  expect(schema.edges[0]).toMatchObject({ from: { node: 'n_2' }, to: { node: 'n_1' } });
  const doc = JSON.parse(await s.w.get(contractsFileOf(file)));

  expect(doc.schemaId).toBe(X.id);
  expect(doc.edges.e_1[0].responsibility).toEqual({ to: 'A' });
}

/** The ways out when nothing is unsaved: no question. */
const quietly = {
  async leave(s: Screen): Promise<void> {
    s.session.leave();
    await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
    expect(s.question()).toBeNull();
  },
  async close(s: Screen): Promise<void> {
    const closing = s.close();

    await closing.done;
    expect(s.guard.getState().open).toBe(false);
    expect(closing.stopped()).toBe(false);
  },
};

// SSD-798 replaces the refusal of SSD-789 (FR-2): one save puts the schema and its contracts on the disk
describe('S-21 the reversal of an edge in a schema that window 2 deleted is saved, and the user can go', () => {
  const rows: [string, string, (s: Screen) => Promise<unknown>][] = [
    ['the namesake', 'schemas/x-2.json', (s) => namesake(s.w)],
    ['window 2 deleted X', X.file, async (s) => ok(await (await s.w.open()).drop(X.id))],
  ];

  it.each(
    rows.flatMap(([l, f, a]) =>
      (['leave', 'close'] as const).map((way) => [l, way, f, a] as const),
    ),
  )('%s, %s', async (_label, way, file, arrange) => {
    const s = await screen({ autosave: false });
    const before = await reversed(s, arrange);

    await s.open().persistence.save();
    expect(s.status()).toBe('saved');
    expect(s.open().persistence.lastError).toBeNull();
    await reversedOnDisk(s, file);
    const after = await s.w.snap();

    for (const [name, content] of Object.entries(before)) {
      if (name !== 'project.json') {
        expect(after[name], name).toBe(content);
      }
    }

    expect(await copies(s.w)).toEqual([]);
    await quietly[way](s);
    expect(await s.w.snap()).toEqual(after);
    await s.w.healthy();
  });
});

describe('S-38 the reversal of an edge is refused: "Don’t save" lets the user out', () => {
  const lost = (w: World) => w.edit((all) => all.filter((e) => e.id !== X.id));
  const newer = async (s: Screen) => {
    await lost(s.w);
    await s.w.put(X.file, text({ ...schemaOf(X.id, 'x'), formatVersion: 2 }));
  };

  const unreadable = async (s: Screen) => {
    await lost(s.w);
    s.st.break('readBytes', X.file);
    s.st.break('readText', X.file);
  };

  const rows: [string, (s: Screen) => Promise<unknown>][] = [
    ['S-38 the entry is gone, x.json is of a newer format', newer],
    ['S-38 the entry is gone, x.json cannot be read', unreadable],
  ];

  it.each(
    rows.flatMap(([l, a]) => (['leave', 'close'] as const).map((way) => [l, way, a] as const)),
  )('%s, %s', async (_label, way, arrange) => {
    const s = await screen({ autosave: false });
    const before = await reversed(s, arrange);

    await s.open().persistence.save();
    expect(s.status()).toBe('error');
    expect(await s.w.snap()).toEqual(before);
    await out[way](s);
    expect(await s.w.snap()).toEqual(before);
  });
});

const WHEN: ('before' | 'after')[] = ['before', 'after'];

it('the path is taken while the reversed contracts are being written: X is saved beside, Y is whole', async () => {
  for (const when of WHEN) {
    const s = await screen({ autosave: false });

    await reversed(s, async () => {});
    let ofY = '';
    let y = '';
    const act = async () => {
      const two = await s.w.open();

      ok(await two.drop(X.id));
      y = ok(await two.create('x')).schema.id;
      ofY = await s.w.get(X.file);
    };

    // before the write of the contracts file, or between it and the second read of project.json
    if (when === 'before') {
      s.st.before('writeText', 'schemas/x.contracts.json', 1, act);
    } else {
      s.st.before('readText', 'project.json', 2, act);
    }

    await s.open().persistence.save();
    expect(s.status(), when).toBe('saved');
    // nothing of X is left beside the schema of Y
    expect(await s.w.has('schemas/x.contracts.json'), when).toBe(false);
    expect(await s.w.get(X.file), when).toBe(ofY);
    expect(await s.w.fileOf(y), when).toBe(X.file);
    await reversedOnDisk(s, 'schemas/x-2.json');
    expect(await copies(s.w), when).toEqual([]);
    await quietly.leave(s);
    await s.w.healthy();
  }
});

const AC = 'schemas/a.contracts.json';
const BC = 'schemas/b.contracts.json';
const retitle = (s: Screen, value: string) =>
  expect(
    s.dispatch({
      type: 'setContractValue',
      edgeId: 'e_1',
      contractId: 'c_1',
      path: ['title'],
      value,
    }),
  ).toMatchObject({ ok: true });
const swapSchemas = async (w: World) => {
  await w.swap(A.file, B.file);
  await w.edit((all) =>
    all.map((e) => {
      if (e.id === A.id) {
        return { ...e, file: B.file };
      }

      if (e.id === B.id) {
        return { ...e, file: A.file };
      }

      return e;
    }),
  );
};

const copies = async (w: World) => (await w.names()).filter((n) => n.endsWith('.bak.json'));

describe('S-50 through the session: the contracts of B lie at the corrected path', () => {
  it.each<[string, (s: Screen) => Promise<unknown>]>([
    ['nothing else was done', async () => {}],
    [
      'the third schema was renamed in this window',
      async (s) => expect(await s.session.rename(D.id, 'New')).toEqual({ ok: true }),
    ],
  ])('the contracts of A are edited: %s', async (_label, earlier) => {
    const s = await screen({ autosave: false, seeds: [A, B, D] });

    await s.open().contracts.enter();
    await swapSchemas(s.w);
    await earlier(s);
    const before = part(await s.w.snap(), [AC, BC]);

    retitle(s, 'edited');
    await s.open().persistence.save();
    expect(s.status()).toBe('error');
    expect(part(await s.w.snap(), [AC, BC])).toEqual(before);
    expect(await copies(s.w)).toEqual([]);
  });

  it.each<[string, (s: Screen) => Promise<unknown>]>([
    [
      'after an earlier write',
      async (s) => {
        await s.open().contracts.enter();
        retitle(s, 'earlier');
        await s.open().persistence.save();
        expect(s.status()).toBe('saved');
      },
    ],
    [
      'after a write whose stamp failed',
      async (s) => {
        await s.open().contracts.enter();
        retitle(s, 'earlier');
        s.st.break('writeText', 'project.json');
        await s.open().persistence.save();
        expect(s.status()).toBe('error');
        s.st.mend();
      },
    ],
    [
      'after "Start over"',
      async (s) => {
        await s.w.put(AC, '{oops');
        await s.open().contracts.enter();
        expect(await s.open().contracts.startOver()).not.toBeNull();
        expect(
          s.dispatch({
            type: 'addContract',
            edgeId: 'e_1',
            contract: { id: 'c_1', form: 'http', method: 'GET', path: '/n' },
          }),
        ).toMatchObject({ ok: true });
      },
    ],
  ])('the window remembers the file %s', async (_label, earlier) => {
    const s = await screen({ autosave: false, seeds: [A, B, D] });

    await earlier(s);
    await swapSchemas(s.w);
    const before = part(await s.w.snap(), [AC, BC]);

    retitle(s, 'edited');
    await s.open().persistence.save();
    expect(s.status()).toBe('error');
    expect(part(await s.w.snap(), [AC, BC])).toEqual(before);
  });

  it('A is blocked by a broken file and is started over: refused, B keeps its contracts', async () => {
    const s = await screen({ autosave: false, seeds: [A, B, D] });

    await s.w.put(AC, '{oops');
    await s.open().contracts.enter();
    expect(s.open().store.getState().contracts.kind).toBe('blocked');
    await swapSchemas(s.w);
    const before = await s.w.snap();

    await s
      .open()
      .contracts.startOver()
      .catch(() => null);
    expect(await s.w.snap()).toEqual(before);
    expect(s.open().store.getState().contracts.kind).toBe('blocked');
  });
});

it.each<[string, string]>([
  ['not JSON', '{oops'],
  ['of a schema that is not in the project', text(contractsOf('sch_gone'))],
])(
  'S-51 through the session: the file at the corrected path is %s: one copy, told once',
  async (_l, there) => {
    const s = await screen({ autosave: false, seeds: [A, B] });

    await s.open().contracts.enter();
    const MOVED = 'schemas/moved.contracts.json';

    await s.w.move(A.file, 'schemas/moved.json');
    await s.w.edit((all) =>
      all.map((e) => (e.id === A.id ? { ...e, file: 'schemas/moved.json' } : e)),
    );
    await s.w.put(MOVED, there);
    retitle(s, 'first');
    await s.open().persistence.save();
    expect(s.status()).toBe('saved');
    expect(JSON.parse(await s.w.get(MOVED))).toMatchObject({ schemaId: A.id });
    const baks = await copies(s.w);

    expect(baks).toHaveLength(1);
    expect(await s.w.get(`schemas/${baks[0]}`)).toBe(there);
    expect(s.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: s.w.path(`schemas/${baks[0]}`),
      other: 'unknown',
    });
    s.st.log = [];
    retitle(s, 'second');
    await s.open().persistence.save();
    expect(await copies(s.w)).toEqual(baks);
    expect(s.st.log.filter((c) => c.path === s.w.path(MOVED)).map((c) => c.op)).toEqual([
      'writeText',
    ]);
    expect(JSON.stringify(JSON.parse(await s.w.get(MOVED)))).toContain('second');
  },
);

it('Р-24 is gone: the reversal goes through at once, and so do its undo with an edit and the reversal again', async () => {
  const s = await screen({ autosave: false });

  await reversed(s, async () => ok(await (await s.w.open()).drop(X.id)));
  await s.open().persistence.save();
  expect(s.status()).toBe('saved');
  await reversedOnDisk(s, X.file);
  s.open().store.getState().undo();
  s.mark('edit', 'n_edit');
  await s.open().persistence.save();
  expect(s.status()).toBe('saved');
  expect(await nodesIn(s.w, X.file)).toContain('edit');
  expect(JSON.parse(await s.w.get(X.file)).edges[0].from).toEqual({ node: 'n_1' });
  expect(JSON.parse(await s.w.get(XC)).edges.e_1[0].responsibility).toEqual({ from: 'A' });
  s.dispatch({ type: 'reverseEdge', id: 'e_1' });
  await s.open().persistence.save();
  expect(s.status()).toBe('saved');
  await reversedOnDisk(s, X.file);
});

const MX = 'schemas/moved.json';
const MXC = 'schemas/moved.contracts.json';
const XC = 'schemas/x.contracts.json';

/** Another program moves both files of X and corrects its path; nothing is there when `files` is false. */
async function moveX(w: World, file = MX, files = true): Promise<void> {
  if (files) {
    await w.move(X.file, file);
    await w.move(XC, contractsFileOf(file));
  }

  await w.edit((all) => all.map((e) => (e.id === X.id ? { ...e, file } : e)));
}

const SIDES = ['before', 'after'] as const;

type Side = (typeof SIDES)[number];
/** Right before the write of `file`, or between it and the second read of project.json. */
const inTheMiddle = (s: Screen, side: Side, file: string, act: () => Promise<unknown>): void =>
  side === 'before'
    ? s.st.before('writeText', file, 1, async () => void (await act()))
    : s.st.before('readText', 'project.json', 2, async () => void (await act()));

describe('S-52 through the session: the path of X is corrected in the middle of an operation', () => {
  it.each(SIDES)(
    'a save of the sheet, %s the write: saved, and so is the next edit',
    async (side) => {
      const s = await screen({ autosave: false });

      s.mark('first', 'n_1st');
      inTheMiddle(s, side, X.file, () => moveX(s.w));
      await s.open().persistence.save();
      expect(s.status()).toBe('saved');
      expect(await s.w.fileOf(X.id)).toBe(MX);
      expect(await nodesIn(s.w, MX)).toContain('first');
      expect(await s.w.has(X.file)).toBe(false);
      s.mark('second', 'n_2nd');
      await s.open().persistence.save();
      expect(await nodesIn(s.w, MX)).toEqual(expect.arrayContaining(['first', 'second']));
      expect(await s.w.has(X.file)).toBe(false);
      s.session.leave();
      await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
      await s.w.healthy();
    },
  );

  it.each(SIDES)(
    'an edit of the contracts, %s the write: the window remembers the new file',
    async (side) => {
      const s = await screen({ autosave: false });

      await s.open().contracts.enter();
      retitle(s, 'first');
      inTheMiddle(s, side, XC, () => moveX(s.w));
      await s.open().persistence.save();
      expect(s.status()).toBe('saved');
      expect(await s.w.get(MXC)).toContain('first');
      expect(await s.w.has(XC)).toBe(false);
      expect(await copies(s.w)).toEqual([]);
      // the next write knows its file: it is not read again, nothing is copied
      s.st.log = [];
      retitle(s, 'second');
      await s.open().persistence.save();
      expect(s.status()).toBe('saved');
      expect(s.st.log.filter((c) => c.path === s.w.path(MXC)).map((c) => c.op)).toEqual([
        'writeText',
      ]);
      expect(await s.w.get(MXC)).toContain('second');
      expect(await copies(s.w)).toEqual([]);
    },
  );

  it.each(SIDES)('the reversal of an edge, %s its contracts are written', async (side) => {
    const s = await screen({ autosave: false });

    await reversed(s, async () => {});
    inTheMiddle(s, side, XC, () => moveX(s.w));
    await s.open().persistence.save();
    expect(s.status()).toBe('saved');
    expect(s.open().persistence.contractsSettled()).toBe(true);
    // both halves are in the files the entry names
    expect(JSON.parse(await s.w.get(MX)).edges[0]).toMatchObject({
      from: { node: 'n_2' },
      to: { node: 'n_1' },
    });
    expect(JSON.parse(await s.w.get(MXC)).edges.e_1[0].responsibility).toEqual({ to: 'A' });
    expect((await s.w.names()).filter((n) => n.startsWith('x'))).toEqual([]);
    await s.w.healthy();
  });

  it.each(SIDES)('a rename, %s the write: one name in both files', async (side) => {
    const s = await screen({ autosave: false });

    inTheMiddle(s, side, X.file, () => moveX(s.w));
    expect(await s.session.rename(X.id, 'New')).toEqual({ ok: true });
    expect((await s.w.entries()).find((e) => e.id === X.id)).toMatchObject({
      file: MX,
      name: 'New',
    });
    expect(JSON.parse(await s.w.get(MX)).name).toBe('New');
    expect(await s.w.has(X.file)).toBe(false);
  });

  it.each(SIDES)(
    '"Start over", %s the write: empty contracts, the broken file in a copy',
    async (side) => {
      const s = await screen({ autosave: false });

      await s.w.put(XC, '{oops');
      await s.open().contracts.enter();
      expect(s.open().store.getState().contracts.kind).toBe('blocked');
      inTheMiddle(s, side, XC, () => moveX(s.w));
      expect(await s.open().contracts.startOver()).not.toBeNull();
      expect(s.open().store.getState().contracts.kind).toBe('ready');
      expect(JSON.parse(await s.w.get(MXC))).toMatchObject({ schemaId: X.id, edges: {} });
      const kept = await Promise.all((await copies(s.w)).map((n) => s.w.get(`schemas/${n}`)));

      expect(kept).toContain('{oops');
    },
  );
});

describe('S-53 through the session: the repeat is refused, the edit stays in the window', () => {
  it.each(SIDES)('a save, the new path leads out of schemas/ (%s the write)', async (side) => {
    const s = await screen({ autosave: false });

    s.mark('edit', 'n_edit');
    inTheMiddle(s, side, X.file, () => moveX(s.w, '../x.json', false));
    await s.open().persistence.save();
    expect(s.status()).toBe('error');
    expect(await s.w.inner.exists(s.w.inner.join(s.w.root, 'x.json'))).toBe(false);
    // the path is put right: the same edit is saved
    await moveX(s.w, X.file, false);
    await s.open().persistence.save();
    expect(s.status()).toBe('saved');
    expect(await nodesIn(s.w, X.file)).toContain('edit');
  });

  it.each(SIDES)(
    'a reversal, the new contracts path is of another schema (%s the write): "Don’t save" lets the user out',
    async (side) => {
      const s = await screen({ autosave: false });

      await reversed(s, async () => {});
      inTheMiddle(s, side, XC, async () => {
        await s.w.put('schemas/x-3.contracts.json', text(schemaOf(D.id, D.name)));
        await moveX(s.w, 'schemas/x-3.json', false);
        await s.w.edit((all) => [
          ...all,
          { id: D.id, file: 'schemas/x-3.contracts.json', name: D.name },
        ]);
      });
      await s.open().persistence.save();
      expect(s.status()).toBe('error');
      expect(JSON.parse(await s.w.get('schemas/x-3.contracts.json')).id).toBe(D.id);
      await out[side === 'before' ? 'leave' : 'close'](s);
    },
  );
});

describe('S-58 through the session: window 2 deletes X with its files when the file is already written', () => {
  const dropX = async (s: Screen) => ok(await (await s.w.open()).drop(X.id));

  it.each([true, false])('a save of the sheet (autosave %s): saved, no question', async (auto) => {
    const s = await screen({ autosave: auto });

    inTheMiddle(s, 'after', X.file, () => dropX(s));
    s.mark('hours of work', 'n_edit');

    if (!auto) {
      await s.open().persistence.save();
    }

    await until(() => expect(['saved', 'error']).toContain(s.status()));
    expect(s.status()).toBe('saved');
    s.session.leave();
    await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
    expect(s.question()).toBeNull();
    expect((await s.w.entries()).find((e) => e.id === X.id)).toMatchObject({
      file: X.file,
      name: 'x',
    });
    expect(await s.w.has(X.file)).toBe(true);
    expect(await nodesIn(s.w, X.file)).toContain('hours of work');
    await s.w.healthy();
  });

  it('a rename: refused, the window keeps the name, the next save brings X back', async () => {
    const s = await screen({ autosave: false });

    inTheMiddle(s, 'after', X.file, () => dropX(s));
    expect(await s.session.rename(X.id, 'New')).toMatchObject({ ok: false });
    expect(await s.w.places()).toEqual([[Z.id, Z.file]]);
    expect(await s.w.names()).toEqual(['z.contracts.json', 'z.json']);
    s.mark('edit', 'n_edit');
    await s.open().persistence.save();
    expect(s.status()).toBe('saved');
    expect((await s.w.entries()).find((e) => e.id === X.id)).toMatchObject({ name: 'x' });
    expect(await nodesIn(s.w, X.file)).toContain('edit');
    await s.w.healthy();
  });

  it.each(['leave', 'close'] as const)(
    'an edit of the contracts: saved at once with the schema, no question (%s)',
    async (way) => {
      const s = await screen({ autosave: false });

      await s.open().contracts.enter();
      retitle(s, 'work');
      inTheMiddle(s, 'after', XC, () => dropX(s));
      await s.open().persistence.save();
      expect(s.status()).toBe('saved');
      expect(s.open().persistence.contractsSettled()).toBe(true);
      expect((await s.w.places()).sort()).toEqual([
        [X.id, X.file],
        [Z.id, Z.file],
      ]);
      expect(JSON.parse(await s.w.get(X.file)).id).toBe(X.id);
      expect(JSON.parse(await s.w.get(XC)).edges.e_1[0].title).toBe('work');
      const after = await s.w.snap();

      await quietly[way](s);
      expect(await s.w.snap()).toEqual(after);
      await s.w.healthy();
    },
  );

  it('an edit of the contracts, X is taken out, then one of the sheet: both are on the disk', async () => {
    const s = await screen({ autosave: false });

    await s.open().contracts.enter();
    retitle(s, 'work');
    inTheMiddle(s, 'after', XC, () => dropX(s));
    await s.open().persistence.save();
    expect(s.status()).toBe('saved');
    expect(await s.w.get(XC)).toContain('work');
    s.mark('edit', 'n_edit');
    await s.open().persistence.save();
    expect(s.status()).toBe('saved');
    expect(await nodesIn(s.w, X.file)).toContain('edit');
    expect(await s.w.get(XC)).toContain('work');
    await s.w.healthy();
  });

  it.each(['leave', 'close'] as const)(
    'the reversal of an edge: both halves are on the disk after one save, no question (%s)',
    async (way) => {
      const s = await screen({ autosave: false });

      await reversed(s, async () => {});
      inTheMiddle(s, 'after', XC, () => dropX(s));
      await s.open().persistence.save();
      expect(s.status()).toBe('saved');
      expect(s.open().persistence.contractsSettled()).toBe(true);
      expect(await s.w.names()).toEqual([
        'x.contracts.json',
        'x.json',
        'z.contracts.json',
        'z.json',
      ]);
      await reversedOnDisk(s, X.file);
      await quietly[way](s);
      await s.w.healthy();
    },
  );

  it('"Start over": refused, the broken file is in a copy, the contracts stay blocked', async () => {
    const s = await screen({ autosave: false });

    await s.w.put(XC, '{oops');
    await s.open().contracts.enter();
    inTheMiddle(s, 'after', XC, () => dropX(s));
    await s
      .open()
      .contracts.startOver()
      .catch(() => null);
    expect(s.open().store.getState().contracts.kind).toBe('blocked');
    expect(await s.w.places()).toEqual([[Z.id, Z.file]]);
    const kept = await Promise.all((await copies(s.w)).map((n) => s.w.get(`schemas/${n}`)));

    expect(kept).toEqual(['{oops']);
  });
});

it('S-57 through the session: a rename, x.json is of D by the second read: D is whole, the next edit is in moved.json', async () => {
  const s = await screen({ autosave: false });
  const theirs = text(schemaOf(D.id, D.name, 'work of D'));

  inTheMiddle(s, 'after', X.file, async () => {
    await moveX(s.w);
    await s.w.put(X.file, theirs);
    await s.w.edit((all) => [...all, { id: D.id, file: X.file, name: D.name }]);
  });
  expect(await s.session.rename(X.id, 'New')).toEqual({ ok: true });
  expect(await s.w.get(X.file)).toBe(theirs);
  s.mark('edit', 'n_edit');
  await s.open().persistence.save();
  expect(s.status()).toBe('saved');
  expect(await nodesIn(s.w, MX)).toContain('edit');
  expect(JSON.parse(await s.w.get(MX)).name).toBe('New');
  expect(await s.w.get(X.file)).toBe(theirs);
  await s.w.healthy();
});

describe('SSD-829 the file of X holds another schema, X of a newer format, or cannot be read', () => {
  const swapped = (s: Screen) => s.w.swap(X.file, Z.file);
  const newer = (s: Screen) => s.w.put(X.file, text({ ...schemaOf(X.id, 'x'), formatVersion: 2 }));
  const unreadable = async (s: Screen) => {
    s.st.break('readBytes', X.file);
    s.st.break('readText', X.file);
  };

  const folder = async (s: Screen) => {
    await s.w.remove(X.file);
    await s.w.inner.mkdir(s.w.path(X.file));
  };

  /** The autosave has had its answer, whichever. */
  const ended = (s: Screen) => until(() => expect(['saved', 'error']).toContain(s.status()));
  /** The words of the red strip. */
  const strip = async (s: Screen): Promise<string> => {
    const i18n = createInstance();

    await i18n.init({ lng: 'ru', resources: { ru: { translation: ru } } });

    return errorReason(i18n.t, s.open().persistence.lastError);
  };

  it('S-22 the refusal is seen, the edit stays and is saved when the files are back', async () => {
    const s = await screen({ autosave: true, seeds: [A, B] });

    await s.w.swap(A.file, B.file);
    const before = await s.w.snap();

    s.mark('edit', 'n_edit');
    await ended(s);
    expect(s.status()).toBe('error');
    expect(await strip(s)).toContain(`Файл ${s.w.path(A.file)} записан для другой схемы`);
    const nodes = () =>
      s
        .open()
        .store.getState()
        .schema.nodes.map((n) => n.name);

    expect(nodes()).toContain('edit');
    s.session.select(B.id);
    await until(() => expect(s.question()).not.toBeNull());
    s.session.answerLeave('cancel');
    await settle();
    expect(s.question()).toBeNull();
    expect(s.open().schemaId).toBe(A.id);
    expect(nodes()).toContain('edit');
    expect(await s.w.snap()).toEqual(before);
    await s.w.swap(A.file, B.file);
    const ofB = await s.w.get(B.file);

    await s.open().persistence.save();
    expect(s.status()).toBe('saved');
    expect(await nodesIn(s.w, A.file)).toContain('edit');
    expect(JSON.parse(await s.w.get(A.file)).id).toBe(A.id);
    expect(await s.w.get(B.file)).toBe(ofB);
  });

  it.each(
    (
      [
        ['S-39 of a newer format', newer, 'newer_version'],
        ['S-39 cannot be read', unreadable, 'io'],
        ['S-39 a folder is there', folder, 'io'],
        ['S-47 the files of X and Z are swapped', swapped, 'schema_mismatch'],
      ] as [string, (s: Screen) => Promise<unknown>, string][]
    ).flatMap(([l, a, code]) =>
      (['leave', 'close'] as const).flatMap((way) =>
        [false, true].map((auto) => [l, way, auto, code, a] as const),
      ),
    ),
  )(
    '%s: the reversal is refused, "Don’t save" lets the user out (%s, autosave %s)',
    async (_l, way, auto, code, arrange) => {
      const s = await screen({ autosave: auto });
      const before = await reversed(s, arrange);

      if (auto) {
        await ended(s);
        expect(s.status()).toBe('error');
      }

      // pressed twice: the repeat is refused in the same way and leaves nothing either
      for (let i = 0; i < 2; i += 1) {
        await s.open().persistence.save();
        expect(s.status()).toBe('error');
        expect(s.open().persistence.lastError).toMatchObject({ projectError: { code } });
        expect(await s.w.snap()).toEqual(before);
      }

      await out[way](s);
      expect(await s.w.snap()).toEqual(before);
    },
  );

  it('S-47 the files are back before the user leaves: both halves are written', async () => {
    const s = await screen({ autosave: false });

    await reversed(s, swapped);
    await s.open().persistence.save();
    expect(s.status()).toBe('error');
    await swapped(s);
    await s.open().persistence.save();
    expect(s.status()).toBe('saved');
    expect(JSON.parse(await s.w.get(X.file)).edges[0]).toMatchObject({ from: { node: 'n_2' } });
    expect(JSON.parse(await s.w.get(XC)).edges.e_1[0].responsibility).toEqual({ to: 'A' });
  });

  it.each([
    ['Z', 'schema_mismatch', text(schemaOf(Z.id, 'z', 'theirs'))],
    ['X of a newer format', 'newer_version', text({ ...schemaOf(X.id, 'x'), formatVersion: 2 })],
  ])(
    'the path is corrected in the middle of the reversal, %s is there: no half under the entry, the user gets out',
    async (_l, code, there) => {
      for (const side of SIDES) {
        for (const way of ['leave', 'close'] as const) {
          const s = await screen({ autosave: false });

          await reversed(s, async () => {});
          let left: Record<string, string> = {};

          inTheMiddle(s, side, XC, async () => {
            await s.w.put(MX, there);
            await s.w.put(MXC, text(contractsOf(Z.id, '/theirs')));
            await moveX(s.w, MX, false);
            left = await s.w.snap();
          });
          await s.open().persistence.save();
          expect(s.status()).toBe('error');
          expect(s.open().persistence.lastError).toMatchObject({ projectError: { code } });
          const names = [MX, MXC, X.file, 'project.json'];

          expect(part(await s.w.snap(), names)).toEqual(part(left, names));
          await out[way](s);
          expect(part(await s.w.snap(), names)).toEqual(part(left, names));
        }
      }
    },
  );

  it('a rename from the list: refused with the reason, the window keeps the name', async () => {
    const s = await screen({ autosave: false });

    await swapped(s);
    const before = await s.w.snap();

    expect(await s.session.rename(X.id, 'New')).toMatchObject({ ok: false });
    expect(await s.w.snap()).toEqual(before);
    expect(s.session.getSnapshot().project.manifest.schemas.find((e) => e.id === X.id)?.name).toBe(
      'x',
    );
  });
});

describe('G-51 "Start over" is about the file the user was told about', () => {
  const kindOf = (s: Screen) => s.open().store.getState().contracts.kind;
  const startOver = (s: Screen) =>
    s
      .open()
      .contracts.startOver()
      .catch(() => null);
  const learns = async (s: Screen) =>
    expect(await s.session.rename(D.id, 'New')).toEqual({ ok: true });
  const blockedA = async (content = '{told') => {
    const s = await screen({ autosave: false, seeds: [A, B, D] });

    await s.w.put(AC, content);
    await s.open().contracts.enter();
    expect(kindOf(s)).toBe('blocked');

    return s;
  };

  const refusedNow = async (s: Screen) => {
    const before = await s.w.snap();

    expect(await startOver(s)).toBeNull();
    expect(await s.w.snap()).toEqual(before);
    expect(kindOf(s)).toBe('blocked');
  };

  it('the entries of A and B were swapped with their files, a third schema was renamed: B keeps its contracts', async () => {
    const s = await blockedA();

    await swapSchemas(s.w);
    await learns(s);
    await refusedNow(s);
    // and once more: the refusal does not make the new file the one that was told
    await refusedNow(s);
  });

  it('the swap comes in the middle of that rename', async () => {
    const s = await blockedA();

    s.st.before('readText', 'project.json', 2, () => swapSchemas(s.w));
    await learns(s);
    expect(s.session.getSnapshot().project.manifest.schemas.find((e) => e.id === A.id)?.file).toBe(
      B.file,
    );
    await refusedNow(s);
  });

  const MA = 'schemas/moved.json';
  const MAC = 'schemas/moved.contracts.json';
  /** A moved, its broken contracts with it; another broken file lies at the new path. */
  const moveA = async (s: Screen, there: string | null) => {
    await s.w.move(A.file, MA);

    if (there !== null) {
      await s.w.put(MAC, there);
    }

    await s.w.edit((all) => all.map((e) => (e.id === A.id ? { ...e, file: MA } : e)));
  };

  it.each<[string, (s: Screen) => Promise<unknown>]>([
    ['"Retry"', (s) => s.open().contracts.retry()],
    [
      'the way back to the sheet and in again',
      async (s) => {
        s.open().contracts.leave();
        await s.open().contracts.enter();
      },
    ],
    [
      'the export of the contracts for memory (withContracts)',
      (s) => s.open().contracts.withContracts(() => null),
    ],
    [
      'another schema and back',
      async (s) => {
        s.session.select(B.id);
        await until(() => expect(s.open().schemaId).toBe(B.id));
        s.session.select(A.id);
        await until(() => expect(s.open().schemaId).toBe(A.id));
        await s.open().contracts.enter();
      },
    ],
  ])('told anew by %s: the file of now is started over', async (_l, again) => {
    const s = await blockedA();

    await moveA(s, '{there');
    await learns(s);
    await refusedNow(s);
    await again(s);
    expect(kindOf(s)).toBe('blocked');
    const done = await startOver(s);

    expect(done).not.toBeNull();
    expect(await s.w.inner.readText(done!.copy!)).toBe('{there');
    expect(JSON.parse(await s.w.get(MAC))).toMatchObject({ schemaId: A.id, edges: {} });
    expect(await s.w.get(AC)).toBe('{told');
  });

  it('a load that did not reach the screen does not change what was told', async () => {
    const s = await blockedA();

    await moveA(s, '{there');
    await learns(s);
    // the user goes in and back before the file is read: the last word on the screen is still that of a.contracts.json
    let release = (): void => {};

    s.st.before(
      'readText',
      'moved.contracts.json',
      1,
      () => new Promise<void>((r) => (release = r)),
    );
    const loading = s.open().contracts.retry();

    await settle();
    s.open().contracts.leave();
    release();
    await loading;

    if (kindOf(s) === 'blocked') {
      await refusedNow(s);
    } else {
      expect(await startOver(s)).toBeNull();
    }

    expect(await s.w.get(MAC)).toBe('{there');
  });

  it('the export reads the file without telling about it: what was told stays', async () => {
    const s = await blockedA();

    await moveA(s, '{there');
    await learns(s);
    expect(await s.open().contracts.readForExport()).toMatchObject({ ok: false });
    await refusedNow(s);
  });

  it('nobody interferes: the file told about is started over, twice in a row', async () => {
    const s = await blockedA();

    expect((await startOver(s))?.copy).toMatch(/a\.contracts\..*\.bak\.json$/);
    expect(kindOf(s)).toBe('ready');
    s.open().contracts.leave();
    await s.w.put(AC, '{again');
    await s.open().contracts.enter();
    expect(kindOf(s)).toBe('blocked');
    expect(await startOver(s)).not.toBeNull();
    expect(await copies(s.w)).toHaveLength(2);
  });
});

it('control: `markOf` reads the node by which the storage suites know an edit', () => {
  expect(markOf(schemaOf('sch_1', 'n', 'seen') as never)).toBe('seen');
});
