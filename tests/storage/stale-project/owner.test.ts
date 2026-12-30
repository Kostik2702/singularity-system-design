// @vitest-environment node
// SSD-829 (tester): the id inside the schema file is asked before a write. Scenarios S-10, S-11, S-27, S-37, S-44, S-45,
// S-46, S-49, S-56 of the ticket on every storage, the start over of a file the user was not told about (G-51), and what
// a deletion removes when project.json has lost the entry (FR-20). "Whole" is byte for byte, read past the application.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTauriStorage } from '@/storage/adapters/tauri';
import { fake } from '@/storage/adapters/tauri/fake-plugin-fs';
import { createDiskBackend } from '@tests/storage/support';
import {
  A,
  B,
  D,
  Q,
  X,
  Z,
  contractsOf,
  makeWorld,
  memoryWorld,
  ok,
  part,
  schemaOf,
  text,
  without,
} from './support';
import type { Seed, Window, World } from './support';

// the fake plugin puts the Tauri commands on window, which the node environment does not have
vi.hoisted(() => {
  const root = globalThis as { window?: unknown };

  root.window ??= globalThis;
});
vi.mock(
  '@tauri-apps/plugin-fs',
  async () => (await import('@/storage/adapters/tauri/fake-plugin-fs')).fsModule,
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

const C: Seed = { id: 'sch_c', name: 'c', file: 'schemas/c.json' };
const XC = 'schemas/x.contracts.json';
const AC = 'schemas/a.contracts.json';
const third = text(schemaOf('sch_third', 'third', 'work of the third'));
const newerX = text({ ...schemaOf(X.id, X.name), formatVersion: 2 });

/** Refused with the code, and every file of the project folder is as it was: no new one, no folder. */
async function refused(w: World, code: string, act: () => Promise<unknown>, more: object = {}) {
  const [before, folders] = [await w.snap(), await w.inner.list(w.dir)];
  const r = await act();

  expect(r).toMatchObject({ ok: false, error: { code }, ...more });
  expect(await w.snap()).toEqual(before);
  expect(await w.inner.list(w.dir)).toEqual(folders);

  return r as { ok: false; error: Record<string, unknown> };
}

const NOTHING = { isWritten: false, aside: null };
const unreadable = (one: Window, file: string) => {
  one.st.break('readBytes', file);
  one.st.break('readText', file);
};

const swapEntries = (w: World) =>
  w.edit((all) =>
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
const lose = (w: World, id = X.id) => w.edit((all) => all.filter((e) => e.id !== id));

describe.each(KINDS)('[%s]', (kind) => {
  it.each<[string, (w: World) => Promise<unknown>]>([
    ['the files of A and B are swapped', (w) => w.swap(A.file, B.file)],
    [
      'the files of A, B and C are moved round',
      async (w) => {
        await w.swap(A.file, B.file);
        await w.swap(B.file, C.file);
      },
    ],
    ['a schema that is not in the project', (w) => w.put(A.file, third)],
    [
      'an id that differs only in case',
      (w) => w.put(A.file, text(schemaOf(A.id.toUpperCase(), A.name))),
    ],
    [
      'the files of A and B are swapped, no project.json',
      async (w) => {
        await w.swap(A.file, B.file);
        await w.remove('project.json');
      },
    ],
  ])('S-10 what is of another under the own name is not written over: %s', async (_l, arrange) => {
    const w = await world(kind, [A, B, C]);
    const one = await w.open();
    const own = await w.get(A.file);

    await arrange(w);
    const there = JSON.parse(await w.get(A.file)) as { id: string };

    expect(there.id).not.toBe(A.id);
    const r = await refused(w, 'schema_mismatch', () => one.save(A.id, 'edit'));

    expect(r.error).toMatchObject({ path: w.path(A.file), schemaId: there.id });
    // the file is back: the same edit is saved
    await w.put(A.file, own);
    ok(await one.save(A.id, 'edit'));
    expect(await w.markIn(A.id)).toBe('edit');
  });

  it.each<[string, (w: World, one: Window, y: Seed) => Promise<unknown>]>([
    [
      // SSD-796: with a file of X or of Y the entries are put right, see below
      'has entries of X and Y with one file, and that file is of neither',
      async (w) => {
        await w.put(X.file, third);
        await w.edit((all) => [{ id: X.id, file: X.file, name: 'x' }, ...all]);
      },
    ],
    ['is not JSON', (w) => w.put('project.json', '<<<<<<< HEAD\n')],
    ['cannot be read', async (_w, one) => one.st.break('readText', 'project.json')],
  ])('S-11 project.json %s, the file is of another', async (_l, breakIt) => {
    const Y: Seed = { id: 'sch_y', name: 'x', file: X.file };
    const w = await world(kind, [Y, Z]);
    const one = await w.open();

    await w.put(X.file, text(schemaOf(X.id, 'x', 'work of X')));
    await breakIt(w, one, Y);
    const r = await refused(w, 'manifest_unreadable', () => one.save(Y.id, 'edit'));

    expect(r.error).not.toHaveProperty('isSchemaWritten');
    expect(r.error.path).toBe(w.path('project.json'));
  });

  it('S-11 project.json has entries of X and Y with one file, the file is of X: Y goes beside (SSD-796)', async () => {
    const Y: Seed = { id: 'sch_y', name: 'x', file: X.file };
    const w = await world(kind, [Y, Z]);
    const one = await w.open();
    const theirs = text(schemaOf(X.id, 'x', 'work of X'));

    await w.put(X.file, theirs);
    await w.edit((all) => [{ id: X.id, file: X.file, name: 'x' }, ...all]);
    const before = await w.snap();

    expect(await one.save(Y.id, 'edit')).toMatchObject({ ok: true, isLost: true });
    expect(await w.places()).toEqual([
      [X.id, X.file],
      [Z.id, Z.file],
      [Y.id, 'schemas/x-2.json'],
    ]);
    expect(await w.markIn(Y.id)).toBe('edit');
    expect(await w.get(X.file)).toBe(theirs);
    const after = await w.snap();

    expect(without(after, 'project.json', 'schemas/x-2.json')).toEqual(
      without(before, 'project.json'),
    );
    await w.healthy();
  });

  it.each<[string, number, number, (one: Window) => Promise<{ ok: boolean }>]>([
    ['a save of the schema', 1, 1, (one) => one.save(X.id, 'edit')],
    ['a rename of the schema', 1, 1, (one) => one.rename(X.id, 'New')],
    ['a write of the own contracts', 1, 0, (one) => one.contracts(X.id, '/edit')],
  ])('S-27 the calls of ordinary work: %s', async (_l, reads, writes, act) => {
    const w = await world(kind);
    const one = await w.open();

    ok((await act(one)) as never);
    const count = (ops: string[], end: string) =>
      one.st.log.filter((c) => ops.includes(c.op) && c.path.endsWith(end)).length;
    const read = ['readText', 'readBytes'];
    const write = ['writeText', 'writeBytes'];

    expect(count(read, 'project.json')).toBe(2);
    expect(count(write, 'project.json')).toBe(1);
    expect(count(read, X.file)).toBe(reads);
    expect(count(write, X.file)).toBe(writes);
    expect(count(['list'], '')).toBe(0);
    // and nothing else but the contracts themselves
    expect(one.st.log).toHaveLength(3 + reads + Math.max(writes, 1));
  });

  const CONTRACTS = [
    ['writes the contracts of X', (one: Window) => one.contracts(X.id, '/edit')],
    ['starts them over', (one: Window) => one.startOver(X.id)],
  ] as const;
  const FILES: [string, string, (w: World, one: Window) => Promise<unknown>][] = [
    ['x.json is of X and of a newer format', 'newer_version', (w) => w.put(X.file, newerX)],
    ['x.json cannot be read', 'io', async (_w, one) => unreadable(one, X.file)],
    [
      'a folder has the name x.json',
      'io',
      async (w) => {
        await w.remove(X.file);
        await w.inner.mkdir(w.path(X.file));
      },
    ],
  ];

  it.each(
    FILES.flatMap(([l, code, a]) => CONTRACTS.map(([op, act]) => [l, op, code, a, act] as const)),
  )('S-37 the entry is whole, %s: window 1 %s, %s', async (_l, _op, code, arrange, act) => {
    const w = await world(kind);
    const one = await w.open();

    expect(ok(await one.loadContracts(X.id)).kind).toBe('ours');
    await arrange(w, one);
    const r = await refused(w, code, () => act(one), NOTHING);

    expect(r.error.path).toBe(w.path(X.file));
  });

  it.each(FILES)('S-44 the entry is whole, %s: the save is refused, %s', async (_l, code, a) => {
    const w = await world(kind);
    const one = await w.open();

    await a(w, one);
    const r = await refused(w, code, () => one.save(X.id, 'edit'));

    expect(r.error.path).toBe(w.path(X.file));
  });

  it('S-45 a rename does not write into the file of another', async () => {
    const w = await world(kind);
    const one = await w.open();

    await w.swap(X.file, Z.file);
    const r = await refused(w, 'schema_mismatch', () => one.rename(X.id, 'New'));

    expect(r.error).toMatchObject({ path: w.path(X.file), schemaId: Z.id });
    // FR-3: the same without project.json
    await w.remove('project.json');
    await refused(w, 'schema_mismatch', () => one.rename(X.id, 'New'));
  });

  it.each([true, false])(
    'S-46 the schema files of X and Z are swapped, project.json is there: %s',
    async (there) => {
      for (const [label, act] of CONTRACTS) {
        const w = await world(kind);
        const one = await w.open();

        expect(ok(await one.loadContracts(X.id)).kind).toBe('ours');
        await w.swap(X.file, Z.file);

        if (!there) {
          await w.remove('project.json');
        }

        const r = await refused(w, 'schema_mismatch', () => act(one), NOTHING);

        expect(r.error, label).toMatchObject({ path: w.path(X.file), schemaId: Z.id });
      }
    },
  );

  const OPS: [string, (one: Window) => Promise<unknown>, object][] = [
    ['saves A', (one) => one.save(A.id, 'edit'), {}],
    ['renames A', (one) => one.rename(A.id, 'New'), {}],
    ['writes the contracts of A', (one) => one.contracts(A.id, '/edit'), NOTHING],
    ['starts the contracts of A over', (one) => one.startOver(A.id), NOTHING],
    ['starts over the contracts of A it was told about', (one) => one.startOver(A.id, AC), NOTHING],
  ];

  it.each(OPS.flatMap(([l, act, more]) => [false, true].map((t) => [l, t, act, more] as const)))(
    'S-49 the entries of A and B are swapped, the files are not: window 1 %s (the third renamed before: %s)',
    async (_l, renamed, act, more) => {
      const w = await world(kind, [A, B, D]);
      const one = await w.open();
      const base = one.ours(A.id);

      await swapEntries(w);

      if (renamed) {
        ok(await one.rename(D.id, 'New'));
        // the copy of the window has the path of the disk by now: a check "only when the paths differ" would pass
        expect(one.fileOf(A.id)).toBe(B.file);
      }

      const r = await refused(w, 'schema_mismatch', () => act(one), more);

      expect(r.error).toMatchObject({ path: w.path(B.file), schemaId: B.id });
      // the base of the earlier read changes nothing
      await refused(w, 'schema_mismatch', () => one.contracts(A.id, '/edit', base), NOTHING);
    },
  );

  it.each<[string, string, string, boolean, boolean]>([
    [
      'schema Y without an entry, the contracts of Y',
      text(schemaOf('sch_y', 'x')),
      text(contractsOf('sch_y')),
      true,
      true,
    ],
    ['JSON without `id`, contracts without `schemaId`', '{"nodes":[]}', '{"edges":{}}', true, true],
    [
      'schema X, the contracts of X',
      text(schemaOf(X.id, 'x')),
      text(contractsOf(X.id)),
      false,
      false,
    ],
    [
      'schema Y without an entry, the contracts of X',
      text(schemaOf('sch_y', 'x')),
      text(contractsOf(X.id)),
      true,
      false,
    ],
    // the rest of the pairs and of the owners FR-20 names
    [
      'schema X, the contracts of Y',
      text(schemaOf(X.id, 'x')),
      text(contractsOf('sch_y')),
      false,
      true,
    ],
    ['not JSON, not JSON', '{oops', '{oops', true, true],
    ['not JSON, the contracts of X', '{oops', text(contractsOf(X.id)), true, false],
    ['schema X, not JSON', text(schemaOf(X.id, 'x')), '{oops', false, true],
    [
      'the ids of X in another case',
      text(schemaOf('SCH_X', 'x')),
      text(contractsOf('SCH_X')),
      true,
      true,
    ],
    [
      'the ids that could not be decoded',
      text(schemaOf('sch_\uFFFD', 'x')),
      text(contractsOf('sch_\uFFFD')),
      true,
      true,
    ],
    [
      'the id of X under the key of the other file',
      '{"schemaId":"sch_x"}',
      '{"id":"sch_x"}',
      true,
      true,
    ],
    [
      'schema X and its contracts of a newer format',
      newerX,
      text({ ...contractsOf(X.id), formatVersion: 2 }),
      false,
      false,
    ],
    [
      'schema Z once more, its contracts',
      text(schemaOf(Z.id, 'z')),
      text(contractsOf(Z.id)),
      true,
      true,
    ],
  ])('S-56 the entry of X is gone, x.json is %s', async (_l, schema, contracts, stays, staysC) => {
    const w = await world(kind);
    const one = await w.open();

    await lose(w);
    await w.put(X.file, schema);
    await w.put(XC, contracts);
    const before = await w.snap();

    ok(await one.drop(X.id));
    expect((await w.places()).map(([id]) => id)).toEqual([Z.id]);
    const gone = [...(stays ? [] : [X.file]), ...(staysC ? [] : [XC])];

    expect(without(await w.snap(), 'project.json')).toEqual(
      without(before, 'project.json', ...gone),
    );
    expect(one.fileOf(X.id)).toBeUndefined();
  });

  it('FR-20 a file that is not there or cannot be read, a folder in its place', async () => {
    for (const file of [X.file, XC]) {
      for (const what of ['gone', 'unreadable', 'folder'] as const) {
        const w = await world(kind);
        const one = await w.open();

        await lose(w);

        if (what === 'unreadable') {
          one.st.break('readBytes', file);
        } else {
          await w.remove(file);
        }

        if (what === 'folder') {
          await w.inner.mkdir(w.path(file));
          await w.put(`${file}/inside.txt`, 'kept');
        }

        const before = await w.snap();

        ok(await one.drop(X.id));
        const other = file === X.file ? XC : X.file;

        expect(without(await w.snap(), 'project.json'), `${file} ${what}`).toEqual(
          without(before, 'project.json', other),
        );
      }
    }
  });

  it('FR-20 the entry goes during the deletion, right before its only read of project.json', async () => {
    const w = await world(kind);
    const one = await w.open();

    one.st.before('readText', 'project.json', 1, async () => {
      await lose(w);
      await w.put(X.file, third);
    });
    ok(await one.drop(X.id));
    const after = await w.snap();

    expect(after[X.file]).toBe(third);
    expect(after).not.toHaveProperty([XC]);
    expect(one.st.log.filter((c) => c.path.endsWith('project.json')).map((c) => c.op)).toEqual([
      'readText',
      'writeText',
    ]);
  });

  it('FR-20 its files are held by another entry: nothing under them is touched', async () => {
    const w = await world(kind);
    const one = await w.open();

    await w.edit((all) => all.map((e) => (e.id === X.id ? { ...e, id: Q.id, name: 'q' } : e)));
    await w.put(X.file, text(schemaOf(Q.id, 'q')));
    const before = await w.snap();

    ok(await one.drop(X.id));
    expect(part(await w.snap(), [X.file, XC, Z.file])).toEqual(part(before, [X.file, XC, Z.file]));
  });

  // SSD-777 stays for what the user sees as X: the entry is there, or there is no project.json to say otherwise
  it.each<[string, (w: World) => Promise<unknown>]>([
    ['the entry is there', async () => {}],
    ['no project.json', (w) => w.remove('project.json')],
  ])('SSD-777 is as it was but for the contracts of others (SSD-804), %s', async (_l, arrange) => {
    const rows: [string, string, boolean, boolean][] = [
      // SSD-804: the contracts of a schema that is not in the project stay
      [third, text(contractsOf('sch_third')), false, true],
      ['{oops', '{oops', false, false],
      [text(schemaOf(X.id, 'x')), text(contractsOf(X.id)), false, false],
      [text(schemaOf(Z.id, 'z')), text(contractsOf(X.id)), true, false],
      ['{oops', text(contractsOf(Z.id)), true, true],
    ];

    for (const [schema, contracts, stays, staysC] of rows) {
      const w = await world(kind);
      const one = await w.open();

      await w.put(X.file, schema);
      await w.put(XC, contracts);
      await arrange(w);
      ok(await one.drop(X.id));
      expect([await w.has(X.file), await w.has(XC)], schema).toEqual([stays, staysC]);
    }
  });

  it('FR-20 project.json cannot be read: the deletion is refused, nothing goes', async () => {
    const w = await world(kind);
    const one = await w.open();

    await w.put('project.json', '{oops');
    await refused(w, 'manifest_unreadable', () => one.drop(X.id));
    const two = await (async () => {
      const again = await world(kind);

      return { w: again, one: await again.open() };
    })();

    two.one.st.break('readText', 'project.json');
    await refused(two.w, 'manifest_unreadable', () => two.one.drop(X.id));
  });

  describe('G-51 the contracts the user was told about lie elsewhere by now', () => {
    const MOVED = 'schemas/moved.json';
    const MC = 'schemas/moved.contracts.json';

    it.each<[string, string, string | null, 'before' | 'after']>([
      ['the own contracts', 'contracts_path_conflict', text(contractsOf(X.id, '/moved')), 'before'],
      ['nothing', 'contracts_path_conflict', null, 'before'],
      ['not JSON', 'contracts_path_conflict', '{oops', 'before'],
      [
        'the contracts of a schema not in the project',
        'contracts_path_conflict',
        text(contractsOf('sch_gone')),
        'before',
      ],
      ['the contracts of Z', 'schema_mismatch', text(contractsOf(Z.id)), 'before'],
      ['the own contracts', 'contracts_path_conflict', text(contractsOf(X.id, '/moved')), 'after'],
      ['nothing', 'contracts_path_conflict', null, 'after'],
      ['not JSON', 'contracts_path_conflict', '{oops', 'after'],
      ['the contracts of Z', 'schema_mismatch', text(contractsOf(Z.id)), 'after'],
    ])('%s there: %s (%#)', async (_l, code, there, when) => {
      const w = await world(kind);
      const one = await w.open();

      await w.put(XC, '{told');
      await w.move(X.file, MOVED);

      if (there !== null) {
        await w.put(MC, there);
      }

      await w.edit((all) => all.map((e) => (e.id === X.id ? { ...e, file: MOVED } : e)));

      // `after`: another operation has brought the path of the disk into the window
      if (when === 'after') {
        ok(await one.rename(Z.id, 'New'));
        expect(one.fileOf(X.id)).toBe(MOVED);
      }

      const r = await refused(w, code, () => one.startOver(X.id, XC), NOTHING);

      expect(r.error.path).toBe(w.path(MC));
      // the window learns the path, the user is told about the file of now: it goes through, with a copy
      ok(await one.rename(Z.id, 'New'));
      const done = ok(await one.startOver(X.id, MC));

      expect(JSON.parse(await w.get(MC))).toMatchObject({ schemaId: X.id, edges: {} });

      if (there === null) {
        expect(done.aside).toBeNull();
      } else {
        expect(await w.inner.readText(done.aside!)).toBe(there);
      }

      expect(await w.get(XC)).toBe('{told');
    });
  });

  it('FR-14 (1) a document of another schema is refused before any reading', async () => {
    const w = await world(kind);
    const one = await w.open();
    const { saveContracts } = await import('@/storage/projects');
    const r = await saveContracts(
      { adapter: one.st, project: one.project },
      { schemaId: X.id, doc: contractsOf(Z.id), base: one.ours(X.id) },
    );

    expect(r).toMatchObject({ ok: false, error: { code: 'schema_mismatch' }, ...NOTHING });
    expect(one.st.log).toEqual([]);
  });
});

it('control: `refused` sees a changed byte, a new file and a new empty folder', async () => {
  const no = { ok: false, error: { code: 'io' } };

  for (const act of [
    (w: World) => w.put(X.file, `${text(schemaOf(X.id, 'x'))} `),
    (w: World) => w.put('schemas/x-2.json', '{}'),
    (w: World) => w.inner.mkdir(w.path('new')),
  ]) {
    const w = await memoryWorld();

    await expect(refused(w, 'io', async () => (await act(w), no))).rejects.toThrow();
  }
});
