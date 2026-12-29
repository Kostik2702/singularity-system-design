// @vitest-environment node
// SSD-789, part 1 (tester): a window with a stale copy of the project saves, renames, creates and deletes schemas.
// Scenarios S-1 ... S-4, S-6, S-8, S-12 ... S-17, S-19, S-23, S-25, S-29, S-30, S-32, S-33, S-43 of the ticket; X, Y, Z,
// "window 1", "window 2" and "namesake" are its words.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTauriStorage } from '../../../src/storage/adapters/tauri';
import { fake } from '../../../src/storage/adapters/tauri/fake-plugin-fs';
import { openProject } from '../../../src/storage/projects';
import { createDiskBackend } from '../support';
import {
  A,
  B,
  D,
  OF_Y,
  Tap,
  X,
  Z,
  makeWorld,
  markOf,
  memoryWorld,
  namesake,
  ok,
  part,
  schemaOf,
  text,
  without,
} from './support';
import type { RawEntry, Seed, Window, World } from './support';

// the fake plugin puts the Tauri commands on window, which the node environment does not have
vi.hoisted(() => {
  const root = globalThis as { window?: unknown };

  root.window ??= globalThis;
});
vi.mock(
  '@tauri-apps/plugin-fs',
  async () => (await import('../../../src/storage/adapters/tauri/fake-plugin-fs')).fsModule,
);
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
  }
});

const KINDS = ['memory', 'memory with fileId', 'tauri adapter', 'disk'] as const;

type Kind = (typeof KINDS)[number];

async function world(kind: Kind, seeds: readonly Seed[] = [X, Z]): Promise<World> {
  if (kind === 'disk') {
    const b = await createDiskBackend();

    cleanups.push(b.cleanup);

    return makeWorld(b.adapter, b.root, seeds);
  }

  if (kind === 'tauri adapter') {
    fake.reset();

    return makeWorld(createTauriStorage(), '/work', seeds);
  }

  return memoryWorld(seeds, kind === 'memory with fileId');
}

const third = text(schemaOf('sch_third', 'third'));
const NOT_JSON = '<<<<<<< HEAD\n{ "id": "sch_x" }\n';
const entry = (id: string, file: string): RawEntry => ({ id, file, name: id });
/** The files of `after` that `before` does not have. */
const added = (before: Record<string, string>, after: Record<string, string>): string[] =>
  Object.keys(after).filter((n) => !(n in before));

/** Another writer deleted X: its entry and, unless told, its files. */
async function xGone(w: World, files = true): Promise<void> {
  await w.edit((all) => all.filter((e) => e.id !== X.id));

  if (files) {
    for (const file of OF_Y) {
      await w.remove(file);
    }
  }
}

const refused = (r: unknown, code: string) =>
  expect(r).toMatchObject({ ok: false, error: { code } });

describe.each(KINDS)('[%s]', (kind) => {
  it('S-1 the edits of the deleted schema go to a file of their own, the namesake is whole', async () => {
    const w = await world(kind);
    const one = await w.open();
    const { y } = await namesake(w);
    const before = await w.snap();

    ok(await one.save(X.id, 'edit'));

    const after = await w.snap();

    expect(part(after, OF_Y)).toEqual(part(before, OF_Y));
    expect(added(before, after)).toEqual(['schemas/x-2.json']);
    expect(JSON.parse(await w.get('schemas/x-2.json'))).toMatchObject({ id: X.id, name: 'x' });
    expect(new Map(await w.places())).toEqual(
      new Map([
        [y, 'schemas/x.json'],
        [X.id, 'schemas/x-2.json'],
        [Z.id, 'schemas/z.json'],
      ]),
    );
    const reopened = await w.healthy();

    expect(reopened.manifest.schemas.filter((e) => e.name === 'x').map((e) => e.id)).toHaveLength(
      2,
    );
    expect(await w.markIn(X.id)).toBe('edit');
    expect(await w.markIn(y)).toBe('of Y');
  });

  it.each<[string, (one: Window) => Promise<{ ok: boolean }>]>([
    ['saves Z', (one) => one.save(Z.id, 'edit')],
    ['renames Z', (one) => one.rename(Z.id, 'New')],
    ['deletes Z', (one) => one.drop(Z.id)],
    ['creates W', (one) => one.create('w')],
    ['writes the contracts of Z', (one) => one.contracts(Z.id, '/edit')],
    ['starts the contracts of Z over', (one) => one.startOver(Z.id)],
    ['deletes X', (one) => one.drop(X.id)],
  ])('S-2 window 1 %s: the project opens, the namesake is whole', async (label, act) => {
    const w = await world(kind);
    const one = await w.open();
    const { y } = await namesake(w);
    const before = await w.snap();

    expect((await act(one)).ok).toBe(true);

    expect(part(await w.snap(), OF_Y)).toEqual(part(before, OF_Y));
    const ids = (await w.places()).map(([id]) => id);

    expect(ids).toContain(y);
    expect(ids).not.toContain(X.id);
    expect(ids.includes(Z.id)).toBe(label !== 'deletes Z');
    await w.healthy();
    expect(await w.markIn(y)).toBe('of Y');
  });
});

describe('S-3 a schema that is only in the list of the window', () => {
  it('is in it with a file of its own, the contracts of the namesake open, and it is still saved', async () => {
    const w = await memoryWorld();
    const one = await w.open();
    const { y } = await namesake(w);

    ok(await one.save(Z.id, 'z edit'));

    expect(one.project.manifest.schemas.map((e) => e.id).sort()).toEqual([X.id, y, Z.id].sort());
    expect(ok(await one.loadContracts(y))).toMatchObject({ kind: 'ours', doc: { schemaId: y } });
    const before = await w.snap();

    ok(await one.save(X.id, 'edit'));

    expect(part(await w.snap(), OF_Y)).toEqual(part(before, OF_Y));
    expect(await w.fileOf(X.id)).toBe('schemas/x-2.json');
    expect((await w.healthy()).manifest.schemas).toHaveLength(3);
    expect(await w.markIn(X.id)).toBe('edit');
  });
});

describe.each<Kind>(['memory', 'disk'])('[%s] S-4 the first name that is really free', (kind) => {
  const two = 'schemas/x-2.json';

  it.each<[string, string, (w: World) => Promise<unknown>]>([
    ['no x.json either, no namesake', 'x.json', (w) => xGone(w)],
    [
      'x.json without an entry, a third schema inside',
      'x-2.json',
      async (w) => {
        await xGone(w);
        await w.put(X.file, third);
      },
    ],
    [
      'x.json without an entry, not JSON',
      'x-2.json',
      async (w) => {
        await xGone(w);
        await w.put(X.file, NOT_JSON);
      },
    ],
    [
      'the entry of Y names schemas/X.json, the file is there',
      'x-2.json',
      async (w) => {
        await xGone(w);
        await w.put('schemas/X.json', text(schemaOf('sch_y', 'y')));
        await w.edit((all) => [...all, entry('sch_y', 'schemas/X.json')]);
      },
    ],
    [
      'the namesake, x-2.json of a live schema',
      'x-3.json',
      async (w) => ok(await (await namesake(w)).two.create('x')),
    ],
    [
      'the namesake, a foreign id in x-2.json without an entry',
      'x-3.json',
      async (w) => {
        await namesake(w);
        await w.put(two, third);
      },
    ],
    [
      'the namesake, x-2.json without an entry is not JSON',
      'x-3.json',
      async (w) => {
        await namesake(w);
        await w.put(two, NOT_JSON);
      },
    ],
    [
      'the namesake, an entry without a file names x-2.json',
      'x-3.json',
      async (w) => {
        await namesake(w);
        await w.edit((all) => [...all, entry('sch_q', two)]);
      },
    ],
    [
      'the namesake, the entry of another names schemas/X-2.json',
      'x-3.json',
      async (w) => {
        await namesake(w);
        await w.edit((all) => [...all, entry('sch_q', 'schemas/X-2.json')]);
      },
    ],
  ])('%s: %s', async (_label, name, arrange) => {
    const w = await world(kind);
    const one = await w.open();

    await arrange(w);
    const before = await w.snap();

    ok(await one.save(X.id, 'edit'));

    const after = await w.snap();

    expect(await w.fileOf(X.id)).toBe(`schemas/${name}`);
    expect(markOf(JSON.parse(await w.get(`schemas/${name}`)))).toBe('edit');
    expect(without(after, `schemas/${name}`, 'project.json')).toEqual(
      without(before, 'project.json'),
    );
    expect(ok(await openProject(new Tap(w.inner), w.dir)).manifest.schemas).toHaveLength(
      (await w.entries()).length,
    );
  });
});

it('S-6 project.json refused twice: the edits stay in one file, the repeat takes the same one', async () => {
  const w = await memoryWorld();
  const one = await w.open();

  await namesake(w);
  const before = await w.snap();

  one.st.break('writeText', 'project.json');

  refused(await one.save(X.id, 'first'), 'io');
  refused(await one.save(X.id, 'second'), 'io');

  let now = await w.snap();

  expect(added(before, now)).toEqual(['schemas/x-2.json']);
  expect(without(now, 'schemas/x-2.json')).toEqual(before);
  expect(markOf(JSON.parse(await w.get('schemas/x-2.json')))).toBe('second');
  one.st.mend();
  ok(await one.save(X.id, 'third'));
  now = await w.snap();
  expect(added(before, now)).toEqual(['schemas/x-2.json']);
  expect(await w.fileOf(X.id)).toBe('schemas/x-2.json');
  await w.healthy();
  expect(await w.markIn(X.id)).toBe('third');
});

it.each<[string, (one: Window) => Promise<{ ok: boolean }>]>([
  ['saves A', (one) => one.save(A.id, 'edit')],
  ['creates W', (one) => one.create('w')],
  ['saves B with an edit', (one) => one.save(B.id, 'edit')],
  ['renames B', (one) => one.rename(B.id, 'New')],
  ['writes the contracts of B', (one) => one.contracts(B.id, '/edit')],
])(
  'S-8 one window, project.json rolled back to A alone: it %s, no schema is lost',
  async (label, act) => {
    const w = await memoryWorld([A, B, D]);
    const one = await w.open();

    await w.edit((all) => all.filter((e) => e.id === A.id));
    const before = await w.snap();

    expect((await act(one)).ok).toBe(true);

    const places = await w.places();

    expect(places.slice(0, 3)).toEqual([A, B, D].map((s) => [s.id, s.file]));
    expect(places).toHaveLength(label === 'creates W' ? 4 : 3);
    expect(added(before, await w.snap())).toEqual(label === 'creates W' ? ['schemas/w.json'] : []);
    const project = await w.healthy();
    const again = await w.open();

    for (const s of [A, B, D]) {
      expect(ok(await again.loadContracts(s.id)), s.id).toMatchObject({ kind: 'ours' });
    }

    expect(project.manifest.schemas).toHaveLength(places.length);

    if (label === 'saves B with an edit') {
      expect(await w.markIn(B.id)).toBe('edit');
    }
  },
);

describe.each<Kind>(['memory', 'tauri adapter', 'disk'])(
  '[%s] what a save does with its file',
  (kind) => {
    it('S-12 the entry is gone, the file is of a newer format: refused, nothing written', async () => {
      const w = await world(kind);
      const one = await w.open();

      await xGone(w, false);
      await w.put(X.file, text({ ...schemaOf(X.id, 'x'), formatVersion: 2 }));
      const before = await w.snap();

      refused(await one.save(X.id, 'edit'), 'newer_version');
      expect(await w.snap()).toEqual(before);
    });

    const lastId = (): string => {
      const { id, ...rest } = schemaOf(X.id, 'x');

      return `\uFEFF${JSON.stringify({ ...rest, id })}`;
    };

    it.each<[string, (w: World) => Promise<void>]>([
      ['the entry is there, no x.json', (w) => w.remove(X.file)],
      ['the entry is there, x.json is empty', (w) => w.put(X.file, '')],
      ['the entry is there, x.json has no id', (w) => w.put(X.file, '{"formatVersion":1}')],
      [
        'the entry is there, an edge to a node that is not there',
        (w) => {
          const broken = { ...schemaOf(X.id, 'x'), nodes: [] };

          return w.put(X.file, text(broken));
        },
      ],
      ['the entry is there, a BOM and id as the last key', (w) => w.put(X.file, lastId())],
      ['no project.json, X in x.json', (w) => w.remove('project.json')],
      [
        'no project.json, no x.json, the folder is there',
        async (w) => {
          await w.remove('project.json');
          await w.remove(X.file);
        },
      ],
    ])('S-13 a save heals its own file: %s', async (_label, arrange) => {
      const w = await world(kind);
      const one = await w.open();

      await arrange(w);
      ok(await one.save(X.id, 'edit'));
      expect(markOf(JSON.parse(await w.get(X.file)))).toBe('edit');
      expect(await w.places()).toEqual([
        [X.id, X.file],
        [Z.id, Z.file],
      ]);
      expect(await w.names()).toEqual(['x.contracts.json', 'x.json', 'z.contracts.json', 'z.json']);
      await w.healthy();
    });

    it('S-13 project.json is not JSON: the schema is written, the answer says so', async () => {
      const w = await world(kind);
      const one = await w.open();

      await w.put('project.json', NOT_JSON);
      const before = await w.snap();
      const r = await one.save(X.id, 'edit');

      expect(r).toMatchObject({
        ok: false,
        error: { code: 'manifest_unreadable', reason: 'corrupt', schemaWritten: true },
      });
      expect(markOf(JSON.parse(await w.get(X.file)))).toBe('edit');
      expect(without(await w.snap(), X.file)).toEqual(without(before, X.file));
    });

    it('S-14 the folder of the project was deleted: it does not come back', async () => {
      const w = await world(kind);
      const one = await w.open();

      await w.inner.remove(w.dir);
      expect((await one.save(X.id, 'edit')).ok).toBe(false);
      expect(await w.inner.exists(w.dir)).toBe(false);
    });
  },
);

it('S-15 every lost entry is judged by its own file', async () => {
  const seed = (n: string): Seed => ({ id: `sch_${n}`, name: n, file: `schemas/${n}.json` });
  const [P, Q, R, S] = ['p', 'q', 'r', 's'].map(seed) as [Seed, Seed, Seed, Seed];
  const w = await memoryWorld([P, Q, R, S, Z]);
  const one = await w.open();

  await w.remove(P.file);
  await w.put(S.file, text(schemaOf('sch_y', 'y')));
  await w.edit((all) => [...all.filter((e) => e.id === Z.id), entry('sch_y', S.file)]);
  one.st.break('readBytes', R.file);
  one.st.break('readText', R.file);
  const before = await w.snap();

  ok(await one.save(Z.id, 'edit'));

  expect(await w.places()).toEqual([
    [Z.id, Z.file],
    ['sch_y', S.file],
    [Q.id, Q.file],
    [R.id, R.file],
  ]);
  expect(one.project.manifest.schemas.map((e) => e.id).sort()).toEqual(
    [P.id, Q.id, R.id, S.id, 'sch_y', Z.id].sort(),
  );
  const files = [Q.file, R.file, S.file];

  expect(part(await w.snap(), files)).toEqual(part(before, files));
});

describe('S-16 a path corrected in project.json by hand is not taken back', () => {
  const MOVED = 'schemas/moved.json';
  const moveA = async (w: World) => {
    await w.move(A.file, MOVED);
    await w.move('schemas/a.contracts.json', 'schemas/moved.contracts.json');
    await w.edit((all) => all.map((e) => (e.id === A.id ? { ...e, file: MOVED } : e)));
  };

  const swapAB = async (w: World) => {
    await w.swap(A.file, B.file);
    await w.swap('schemas/a.contracts.json', 'schemas/b.contracts.json');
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

  it.each<[string, (w: World) => Promise<void>, (one: Window) => Promise<{ ok: boolean }>, string]>(
    [
      ['moved, A is saved', moveA, (one) => one.save(A.id, 'edit'), MOVED],
      ['moved, A is renamed', moveA, (one) => one.rename(A.id, 'New'), MOVED],
      ['moved, B is saved', moveA, (one) => one.save(B.id, 'edit'), MOVED],
      ['swapped, A is saved', swapAB, (one) => one.save(A.id, 'edit'), B.file],
    ],
  )('%s', async (label, arrange, act, fileOfA) => {
    const w = await memoryWorld([A, B, D]);
    const one = await w.open();

    await arrange(w);
    const places = await w.places();
    const before = await w.snap();

    expect((await act(one)).ok).toBe(true);

    expect(await w.places()).toEqual(places);
    const after = await w.snap();

    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    const worked = label === 'moved, B is saved' ? B.file : fileOfA;

    expect(without(after, worked, 'project.json')).toEqual(without(before, worked, 'project.json'));
    await w.healthy();

    if (label === 'moved, A is renamed') {
      expect(JSON.parse(await w.get(fileOfA))).toMatchObject({ id: A.id, name: 'New' });
      expect((await w.entries()).find((e) => e.id === A.id)?.name).toBe('New');
    } else {
      expect(await w.markIn(label === 'moved, B is saved' ? B.id : A.id)).toBe('edit');
    }
  });
});

describe.each<Kind>(['memory', 'disk'])('[%s] S-17', (kind) => {
  it.each(['schemas/../../other/a.json', 'project.json'])(
    'the path %s of project.json is refused, nothing in or outside the project changes',
    async (file) => {
      const w = await world(kind, [A, B]);
      const one = await w.open();

      await w.inner.mkdir(w.inner.join(w.root, 'other'));
      await w.inner.writeText(w.inner.join(w.root, 'other', 'a.json'), 'mine');
      await w.edit((all) => all.map((e) => (e.id === A.id ? { ...e, file } : e)));
      const before = await w.snap(w.root);

      refused(await one.save(A.id, 'edit'), 'unsafe_path');
      refused(await one.rename(A.id, 'New'), 'unsafe_path');
      refused(await one.drop(A.id), 'unsafe_path');
      refused(await one.contracts(A.id, '/edit'), 'unsafe_path');
      refused(await one.startOver(A.id), 'unsafe_path');
      expect(await w.snap(w.root)).toEqual(before);
    },
  );
});

it.each<[string, string, (w: World) => Promise<unknown>]>([
  ['the namesake', 'schema_not_found', namesake],
  [
    'a third schema in x.json without an entry',
    'schema_not_found',
    async (w) => {
      await xGone(w);
      await w.put(X.file, third);
    },
  ],
  ['no x.json', 'not_found', (w) => xGone(w)],
])('S-19 X is renamed after window 2 deleted it: %s, %s', async (_label, code, arrange) => {
  const w = await memoryWorld();
  const one = await w.open();

  await arrange(w);
  const before = await w.snap();

  refused(await one.rename(X.id, 'New'), code);
  expect(await w.snap()).toEqual(before);
});

it('S-19 the path is given to another, X is still in the file: the rename is refused, nothing changes', async () => {
  const w = await memoryWorld();
  const one = await w.open();

  await w.edit((all) => all.map((e) => (e.id === X.id ? entry('sch_y', X.file) : e)));
  const before = await w.snap();

  refused(await one.rename(X.id, 'New'), 'schema_not_found');
  expect(await w.snap()).toEqual(before);
});

it.each(['schemas/x.json', 'schemas/X.json'])(
  'S-23 a new schema takes no name that an entry of another window holds without a file (%s)',
  async (file) => {
    const w = await memoryWorld([Z]);
    const one = await w.open();

    await w.edit((all) => [...all, entry('sch_other', file)]);
    const { schema } = ok(await one.create('x'));

    expect(await w.fileOf(schema.id)).toBe('schemas/x-2.json');
    // not written there first and moved away afterwards
    expect(one.st.log.filter((c) => c.path === w.path('schemas/x.json'))).toEqual([]);
    expect((await w.entries()).find((e) => e.id === 'sch_other')).toEqual(entry('sch_other', file));
    ok(await openProject(new Tap(w.inner), w.dir));
  },
);

it.each([
  ['schemas/Order.json', 'schemas/order.json'],
  ['schemas/straße.json', 'schemas/strasse.json'],
  ['schemas/caf\u00e9.json', 'schemas/cafe\u0301.json'],
])('S-25 two live schemas %s and %s are no conflict', async (fileA, fileB) => {
  const w = await memoryWorld([{ ...A, file: fileA }, { ...B, file: fileB }, Z]);
  const one = await w.open();
  const names = await w.names();

  ok(await one.save(A.id, 'edit A'));
  ok(await one.rename(B.id, 'New B'));
  ok(await one.save(Z.id, 'edit Z'));
  expect(await w.places()).toEqual([
    [A.id, fileA],
    [B.id, fileB],
    [Z.id, Z.file],
  ]);
  expect(await w.names()).toEqual(names);
  await w.healthy();
  expect(await w.markIn(A.id)).toBe('edit A');
  expect(JSON.parse(await w.get(fileB))).toMatchObject({ id: B.id, name: 'New B' });
});

describe('S-29 the entry is gone and the file cannot be read: io, no second copy', () => {
  it.each<
    [
      string,
      string,
      (w: World, one: Window) => Promise<unknown>,
      (w: World, one: Window) => Promise<void>,
    ]
  >([
    [
      'the read of x.json fails',
      'x.json',
      async (w, one) => {
        await xGone(w, false);
        one.st.break('readBytes', X.file);
        one.st.break('readText', X.file);
      },
      async (_w, one) => one.st.mend(),
    ],
    [
      'a folder in the place of x.json',
      'x.json',
      async (w) => {
        await xGone(w);
        await w.inner.mkdir(w.path(X.file));
      },
      (w) => w.remove(X.file),
    ],
    [
      'the namesake, the read of our own x-2.json without an entry fails',
      'x-2.json',
      async (w, one) => {
        await namesake(w);
        await w.put('schemas/x-2.json', text(schemaOf(X.id, 'x', 'older')));
        one.st.break('readBytes', 'schemas/x-2.json');
        one.st.break('readText', 'schemas/x-2.json');
      },
      async (_w, one) => one.st.mend(),
    ],
  ])('%s', async (_label, name, arrange, repair) => {
    const w = await memoryWorld();
    const one = await w.open();

    await arrange(w, one);
    const before = await w.snap();

    refused(await one.save(X.id, 'edit'), 'io');
    expect(await w.snap()).toEqual(before);
    await repair(w, one);
    ok(await one.save(X.id, 'edit'));
    expect(await w.fileOf(X.id)).toBe(`schemas/${name}`);
    expect(await w.markIn(X.id)).toBe('edit');
    expect(added(before, await w.snap()).filter((n) => n !== `schemas/${name}`)).toEqual([]);
  });
});

it.each<[string, string]>([
  ['cut JSON', '{ "id": "sch_x", '],
  ['JSON without id', '{"formatVersion":1}'],
  ['an id with U+FFFD', '{"formatVersion":1,"id":"sch_\uFFFD"}'],
])(
  'S-30 the lost entry whose file does not say whose it is comes back: %s',
  async (_label, content) => {
    const w = await memoryWorld();
    const one = await w.open();

    await xGone(w, false);
    await w.put(X.file, content);
    const before = await w.snap();

    ok(await one.save(Z.id, 'edit'));
    expect(await w.fileOf(X.id)).toBe(X.file);
    expect(part(await w.snap(), OF_Y)).toEqual(part(before, OF_Y));
    const again = await w.open();

    refused(await again.load(X.id), 'corrupt');
  },
);

it.each<[string, (w: World) => Promise<void>, string]>([
  [
    'the files of A were moved',
    async (w) => {
      await w.move(A.file, 'schemas/moved.json');
      await w.move('schemas/a.contracts.json', 'schemas/moved.contracts.json');
      await w.edit((all) =>
        all.map((e) => (e.id === A.id ? { ...e, file: 'schemas/moved.json' } : e)),
      );
    },
    B.file,
  ],
  [
    'the files of A and B were swapped',
    async (w) => {
      await w.swap(A.file, B.file);
      await w.swap('schemas/a.contracts.json', 'schemas/b.contracts.json');
      await w.edit((all) => all.map((e) => ({ ...e, file: e.id === A.id ? B.file : A.file })));
    },
    A.file,
  ],
])(
  'S-32 a deletion removes the files project.json names now: %s',
  async (_label, arrange, fileOfB) => {
    const w = await memoryWorld([A, B]);
    const one = await w.open();

    await arrange(w);
    const entryB = (await w.entries()).find((e) => e.id === B.id);
    const before = await w.snap();

    ok(await one.drop(A.id));
    const after = await w.snap();

    for (const [name, content] of Object.entries(after)) {
      if (name === 'project.json') {
        continue;
      }

      const keys = JSON.parse(content) as { id?: string; schemaId?: string };

      expect([keys.id, keys.schemaId], name).not.toContain(A.id);
    }

    expect(await w.entries()).toEqual([entryB]);
    const ofB = [fileOfB, fileOfB.replace('.json', '.contracts.json')];

    expect(Object.keys(after).sort()).toEqual(['project.json', ...ofB].sort());
    expect(part(after, ofB)).toEqual(part(before, ofB));
    await w.healthy();
    expect(ok(await (await w.open()).loadContracts(B.id))).toMatchObject({ kind: 'ours' });
  },
);

it.each<[string, (one: Window) => Promise<{ ok: boolean }>]>([
  ['saves A', (one) => one.save(A.id, 'edit')],
  ['renames A', (one) => one.rename(A.id, 'New')],
  ['writes the contracts of A', (one) => one.contracts(A.id, '/edit')],
  ['creates W', (one) => one.create('w')],
])(
  'S-33 the order and the unknown fields are those of the disk: window 1 %s',
  async (label, act) => {
    const seed = (n: string): Seed => ({ id: `sch_${n}`, name: n, file: `schemas/${n}.json` });
    const [Q, C, N] = ['q', 'c', 'n'].map(seed) as [Seed, Seed, Seed];
    const w = await memoryWorld([A, B, Q, C]);
    const one = await w.open();

    await w.put(N.file, text(schemaOf(N.id, 'n')));
    const noted = (s: Seed): RawEntry => ({
      id: s.id,
      file: s.file,
      name: s.name,
      note: `note ${s.id}`,
    });

    await w.edit(() => [C, A, N, B].map(noted));

    const done = await act(one);

    expect(done.ok).toBe(true);
    const entries = await w.entries();

    expect(entries.slice(0, 5).map((e) => e.id)).toEqual([C, A, N, B, Q].map((s) => s.id));
    expect(entries).toHaveLength(label === 'creates W' ? 6 : 5);

    for (const s of [C, A, N, B]) {
      expect(entries.find((e) => e.id === s.id)?.note, s.id).toBe(`note ${s.id}`);
    }

    await w.healthy();
  },
);

describe('S-43 the previous name is taken: the next one is looked for in schemas/ from the old stem', () => {
  const SUB = 'schemas/sub/x.json';
  const taken = async (w: World, file: string) => {
    await w.put(file, text(schemaOf('sch_y', 'y')));
    await w.edit((all) => [...all.filter((e) => e.id !== X.id), entry('sch_y', file)]);
  };

  it.each<[string, string, (w: World) => Promise<void>, string]>([
    ['Y has schemas/sub/x.json', SUB, (w) => taken(w, SUB), 'schemas/x-2.json'],
    [
      'the same, x-2.json is of a live schema',
      SUB,
      async (w) => {
        await taken(w, SUB);
        await w.put('schemas/x-2.json', text(schemaOf('sch_q', 'q')));
        await w.edit((all) => [...all, entry('sch_q', 'schemas/x-2.json')]);
      },
      'schemas/x-3.json',
    ],
    [
      'a third schema in schemas/sub/x.json without an entry',
      SUB,
      async (w) => {
        await w.put(SUB, third);
        await w.edit((all) => all.filter((e) => e.id !== X.id));
      },
      'schemas/x-2.json',
    ],
    [
      'Y has schemas/x-2.json',
      'schemas/x-2.json',
      (w) => taken(w, 'schemas/x-2.json'),
      'schemas/x-2-2.json',
    ],
    [
      'the path is free, no file, the folder is there',
      SUB,
      async (w) => {
        await w.edit((all) => all.filter((e) => e.id !== X.id));
        await w.remove(SUB);
      },
      SUB,
    ],
  ])('%s', async (_label, previous, arrange, wanted) => {
    const w = await memoryWorld([
      { id: X.id, name: 'Orders', file: previous, contracts: false },
      Z,
    ]);
    const one = await w.open();

    await arrange(w);
    const before = await w.snap();

    ok(await one.save(X.id, 'edit'));
    const after = await w.snap();

    expect(await w.fileOf(X.id)).toBe(wanted);
    expect(added(before, after)).toEqual([wanted]);
    expect(without(after, wanted, 'project.json')).toEqual(without(before, 'project.json'));
    await w.healthy();
    expect(await w.markIn(X.id)).toBe('edit');
  });
});
