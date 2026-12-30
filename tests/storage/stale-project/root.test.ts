// @vitest-environment node
// SSD-860 (tester): the root of project.json (the name of the project, the dates, the keys the application does not know)
// is changed by another program while the project is open. Scenarios S-1, S-5 … S-10, S-12, S-13 and S-15 of the ticket
// and two windows in turn; S-2, S-4, S-11 and S-16 are in tests/editor/stale-project/root.test.ts. The files are put and
// read past the application; the whole text of project.json that must come out is written here by hand (`file`).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTauriStorage } from '@/storage/adapters/tauri';
import { fake } from '@/storage/adapters/tauri/fake-plugin-fs';
import { createProject, listProjects } from '@/storage/projects';
import { createDiskBackend } from '@tests/storage/support';
import {
  T0,
  T9,
  Tap,
  SCHEMA_X,
  SCHEMA_Z,
  at,
  makeWorld,
  memoryWorld,
  ok,
  toJsonText,
} from './support';
import type { RawEntry, Window, World } from './support';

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

interface Root {
  id?: string;
  name?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
  /** The keys the application does not know, in the order the file has them. */
  more?: Record<string, unknown>;
}

/** A number is put into the text by its digits: `JSON.stringify` would round it. */
function digits(name: string) {
  return `<digits ${name}>`;
}

function raw(value: unknown): string {
  return toJsonText(value).replace(/"<digits ([^>]*)>"/g, '$1');
}

const BIG = digits('12345678901234567890');

/** project.json as the application writes it: its own keys first, then the others as `more` lists them. */
function file(root: Root, schemas: readonly object[]): string {
  return raw({
    formatVersion: 1,
    id: root.id ?? 'prj_1',
    name: root.name,
    createdAt: root.createdAt,
    updatedAt: root.updatedAt,
    schemas,
    ...root.more,
  });
}

const ENTRY_X: RawEntry = { id: 'sch_x', file: 'schemas/x.json', name: 'x' };
const ENTRY_Z: RawEntry = { id: 'sch_z', file: 'schemas/z.json', name: 'z' };
const BOTH = [ENTRY_X, ENTRY_Z];
const LATE = '2030-01-01T00:00:00.000Z';
const MAY = '2025-05-05T00:00:00.000Z';

const OPENED: Root = {
  name: 'Chat',
  createdAt: T0,
  updatedAt: T0,
  more: { gone: 1, kind: 'text', team: 'old' },
};
/** The change of the root by another program: the unknown keys in the order the application writes them. */
const FOREIGN: Root = {
  name: 'Chat 2',
  createdAt: MAY,
  updatedAt: LATE,
  more: { added: 'yes', big: BIG, kind: { deep: [1] }, team: 'new' },
};

/** What the window holds in place of a number a double cannot keep (SSD-844). */
function mark(name: string) {
  return { ['\u0000n']: name };
}

function inWindow(root: Root) {
  return {
    formatVersion: 1,
    id: root.id ?? 'prj_1',
    name: root.name,
    createdAt: root.createdAt,
    updatedAt: root.updatedAt,
    ...Object.fromEntries(
      Object.entries(root.more ?? {}).map(([key, value]) => [
        key,
        typeof value === 'string' && value.startsWith('<digits ')
          ? mark(value.slice(8, -1))
          : value,
      ]),
    ),
  };
}

function rootOf(one: Window): object {
  const { schemas, ...root } = one.project.manifest;

  expect(Array.isArray(schemas)).toBe(true);

  return root;
}

function now(root: Root): Root {
  return { ...root, updatedAt: T9 };
}

/** The project of the scenarios, open in one window; nothing is changed on the disk yet. */
async function opened(kind: Kind = 'memory'): Promise<{ world: World; one: Window }> {
  let world: World;

  if (kind === 'disk') {
    const backend = await createDiskBackend();

    cleanups.push(backend.cleanup);
    world = await makeWorld(backend.adapter, backend.root, [SCHEMA_X, SCHEMA_Z]);
  } else if (kind === 'tauri adapter') {
    fake.reset();
    world = await makeWorld(createTauriStorage(), '/work', [SCHEMA_X, SCHEMA_Z]);
  } else {
    world = await memoryWorld([SCHEMA_X, SCHEMA_Z], { hasFileIds: kind === 'memory with fileId' });
  }

  await world.put('project.json', file(OPENED, BOTH));

  return { world, one: await world.open() };
}

function manifest(world: World) {
  return world.get('project.json');
}

function calls(world: World, one: Window): string[] {
  return one.storage.log.map((call) => `${call.op} ${call.path.slice(world.dir.length + 1)}`);
}

function counts(list: string[]) {
  return [
    list.filter((call) => call === 'readText project.json').length,
    list.filter((call) => call === 'writeText project.json').length,
  ];
}

const MADE = 'made by the action';
const X9 = { ...ENTRY_X, updatedAt: T9 };

type Act = (one: Window) => Promise<{ ok: boolean }>;
/** The six actions of the ticket and the entries they leave. */
const SIX: [string, Act, object[]][] = [
  [
    'creates a schema',
    (one) => one.create('v'),
    [...BOTH, { id: MADE, file: 'schemas/v.json', name: 'v', updatedAt: T9 }],
  ],
  ['saves X', (one) => one.save(SCHEMA_X.id, 'edit'), [X9, ENTRY_Z]],
  ['renames X', (one) => one.rename(SCHEMA_X.id, 'New'), [{ ...X9, name: 'New' }, ENTRY_Z]],
  ['deletes Z', (one) => one.drop(SCHEMA_Z.id), [ENTRY_X]],
  ['writes the contracts of X', (one) => one.contracts(SCHEMA_X.id, '/edit'), [X9, ENTRY_Z]],
  ['starts the contracts of X over', (one) => one.startOver(SCHEMA_X.id), [X9, ENTRY_Z]],
];

/** The text of project.json, the id the action made put as `MADE`. */
async function settled(world: World): Promise<string> {
  const content = await manifest(world);
  const made = (JSON.parse(content) as { schemas: RawEntry[] }).schemas.find(
    (entry) => entry.name === 'v',
  );

  return made === undefined ? content : content.replace(`"${made.id}"`, `"${MADE}"`);
}

describe('S-1 the action keeps the root of the other program and puts its own date', () => {
  describe.each(KINDS)('%s', (kind) => {
    it.each(SIX)('%s', async (_label, act, entries) => {
      const { world, one } = await opened(kind);

      await world.put('project.json', file(FOREIGN, BOTH));
      expect(await act(one)).toMatchObject({ ok: true });
      expect(await settled(world)).toBe(file(now(FOREIGN), entries));
      expect(rootOf(one)).toStrictEqual(inWindow(now(FOREIGN)));
      await world.healthy();
    });

    it('saves X, whose entry the other program took away and whose file it left', async () => {
      const { world, one } = await opened(kind);

      await world.put('project.json', file(FOREIGN, [ENTRY_Z]));
      ok(await one.save(SCHEMA_X.id, 'edit'));
      expect(await manifest(world)).toBe(file(now(FOREIGN), [ENTRY_Z, X9]));
      expect(rootOf(one)).toStrictEqual(inWindow(now(FOREIGN)));
    });
  });

  it('an entry that stays only in the window does not keep the root of the window either', async () => {
    const { world, one } = await opened();

    await world.remove(SCHEMA_X.file);
    await world.put('project.json', file(FOREIGN, [ENTRY_Z]));
    ok(await one.save(SCHEMA_Z.id, 'edit'));
    expect(await manifest(world)).toBe(file(now(FOREIGN), [{ ...ENTRY_Z, updatedAt: T9 }]));
    expect(rootOf(one)).toStrictEqual(inWindow(now(FOREIGN)));
    expect(one.project.manifest.schemas.map((entry) => entry.id)).toEqual([
      SCHEMA_Z.id,
      SCHEMA_X.id,
    ]);
  });
});

// SSD-799 (FR-1, FR-3, FR-4): a file of another project is not written over any more, the action is refused. That its
// root is not taken is seen where it still can be: in the window after the refusal, and in the first file the window
// writes after that, when its own file is back and when there is none.
describe('S-5 the file of another project does not become the one that is open', () => {
  const other: Root = { ...FOREIGN, id: 'prj_2' };
  const refused = (world: World, label: string) => ({
    ok: false,
    error: { code: 'project_mismatch', path: world.path('project.json') },
    ...(label.includes('contracts') ? { isWritten: false, aside: null } : {}),
  });

  it.each(SIX)('another id: %s', async (label, act, entries) => {
    const { world, one } = await opened();

    await world.put('project.json', file(other, BOTH));
    const before = await world.snap();

    expect(await act(one)).toStrictEqual(refused(world, label));
    expect(await world.snap()).toEqual(before);
    expect(rootOf(one)).toStrictEqual(inWindow(OPENED));
    await world.put('project.json', file(OPENED, BOTH));
    expect(await act(one)).toMatchObject({ ok: true });
    expect(await settled(world)).toBe(file(now(OPENED), entries));
    expect(rootOf(one)).toStrictEqual(inWindow(now(OPENED)));
  });

  it('the same id in another case: saves X', async () => {
    const { world, one } = await opened();

    await world.put('project.json', file({ ...FOREIGN, id: 'PRJ_1' }, BOTH));
    const before = await world.snap();

    expect(await one.save(SCHEMA_X.id, 'edit')).toStrictEqual(refused(world, ''));
    expect(await world.snap()).toEqual(before);
    expect(rootOf(one)).toStrictEqual(inWindow(OPENED));
    // no file at all: the one written is made of what the window holds, and that is its own root
    await world.remove('project.json');
    ok(await one.save(SCHEMA_X.id, 'edit'));
    expect(await manifest(world)).toBe(file(now(OPENED), [X9, ENTRY_Z]));
    expect(rootOf(one)).toStrictEqual(inWindow(now(OPENED)));
  });

  it('the file came after the folder was made: creates the project Chat', async () => {
    const world = await memoryWorld();
    const storage = new Tap(world.inner);
    const path = '/work/chat/project.json';

    storage.before({ op: 'readText', ends: 'chat/project.json', nth: 1 }, () =>
      world.inner.writeText(path, file(other, BOTH)),
    );
    expect(await createProject(storage, { root: '/work', name: 'Chat' }, at)).toStrictEqual({
      ok: false,
      error: { code: 'project_mismatch', path },
    });
    expect(await world.inner.readText(path)).toBe(file(other, BOTH));
    const project = ok(await createProject(storage, { root: '/work', name: 'Chat' }, at));
    const { id } = project.manifest;

    expect(id).not.toBe('prj_2');
    const mine: Root = { id, name: 'Chat', createdAt: T9, updatedAt: T9 };

    expect(await world.inner.readText('/work/chat-2/project.json')).toBe(file(mine, []));
    expect(project).toStrictEqual({
      dir: '/work/chat-2',
      manifest: { ...inWindow(mine), schemas: [] },
    });
    expect(await world.inner.readText(path)).toBe(file(other, BOTH));
  });
});

describe('S-6 a root that cannot be taken is neither written nor put right', () => {
  const good = JSON.parse(file({ ...FOREIGN, more: { team: 'new' } }, BOTH)) as object;

  it.each<[string, string]>([
    ['name is a number', toJsonText({ ...good, name: 7 })],
    ['createdAt is null', toJsonText({ ...good, createdAt: null })],
    ['no updatedAt', toJsonText({ ...good, updatedAt: undefined })],
    ['schemas is an object', toJsonText({ ...good, schemas: {} })],
    [
      'a key __proto__',
      toJsonText(good).replace('"team": "new"', '"__proto__": { "team": "new" }'),
    ],
  ])('%s', async (label, content) => {
    if (label.includes('__proto__')) {
      expect(content).toContain('"__proto__"');
    }

    const { world, one } = await opened();

    await world.put('project.json', content);
    const before = await world.snap();

    expect(await one.rename(SCHEMA_X.id, 'New')).toMatchObject({
      ok: false,
      error: { code: 'manifest_unreadable', reason: 'corrupt' },
    });
    expect(await world.snap()).toEqual(before);
    expect(rootOf(one)).toStrictEqual(inWindow(OPENED));
  });
});

describe('S-7 the name and the value of an unknown key do not matter', () => {
  const deep = { list: [{ n: digits('1e400') }] };

  it.each<[string, Record<string, unknown>, Record<string, unknown>?]>([
    [
      'names of the prototype are added',
      {
        constructor: 'c',
        gone: 1,
        hasOwnProperty: 'h',
        kind: 'text',
        team: 'old',
        toString: 't',
      },
    ],
    [
      'names that differ from those of the application by case are added',
      { ID: 'i', Name: 'n', Schemas: 's', gone: 1, kind: 'text', team: 'old' },
    ],
    [
      'an empty key, a key with a space and two spellings of one letter are added',
      { '': 'empty', 'a b': 'space', 'e\u0301': 'two', gone: 1, kind: 'text', '\u00e9': 'one' },
    ],
    ['empty values', { a: null, b: false, gone: 0, kind: '', list: [], team: {} }],
    ['no unknown key is left', {}],
    [
      'a number out of range inside a list',
      { deep, team: 'old' },
      { deep: { list: [{ n: mark('1e400') }] }, team: 'old' },
    ],
  ])('%s', async (_label, more, held = more) => {
    for (const kind of ['memory', 'disk'] as const) {
      const { world, one } = await opened(kind);
      const theirs: Root = { ...OPENED, more };

      await world.put('project.json', file(theirs, BOTH));
      ok(await one.save(SCHEMA_X.id, 'edit'));
      expect(await manifest(world)).toBe(file(now(theirs), [X9, ENTRY_Z]));
      expect(rootOf(one)).toStrictEqual({ ...inWindow({ ...now(OPENED), more: {} }), ...held });
    }
  });
});

describe('S-8 the name and the date of creation are taken as they are', () => {
  it.each<[string, Root]>([
    ['an empty name', { name: '' }],
    ['a name of three spaces', { name: '   ' }],
    ['a name of 10 000 characters', { name: 'я'.repeat(10_000) }],
    ['a name of two lines', { name: 'Chat\nserver' }],
    ['a date of creation that is no date', { createdAt: 'вчера' }],
    ['a date of creation in 2099', { createdAt: '2099-01-01T00:00:00.000Z' }],
  ])('%s', async (_label, change) => {
    const { world, one } = await opened('disk');
    const theirs: Root = { ...OPENED, ...change };

    await world.put('project.json', file(theirs, BOTH));
    ok(await one.save(SCHEMA_X.id, 'edit'));
    expect(await manifest(world)).toBe(file(now(theirs), [X9, ENTRY_Z]));
    expect(rootOf(one)).toStrictEqual(inWindow(now(theirs)));
  });
});

it.each([LATE, 'не дата', ''])(
  'S-9 the date of the change is that of the action: "%s" on the disk',
  async (updatedAt) => {
    const { world, one } = await opened();
    const near: Root = {
      id: 'prj_n',
      name: 'Near',
      createdAt: T0,
      updatedAt: `2027${T0.slice(4)}`,
    };

    await world.inner.mkdir('/work/near');
    await world.inner.writeText('/work/near/project.json', file(near, []));
    await world.put('project.json', file({ ...FOREIGN, updatedAt }, BOTH));
    ok(await one.save(SCHEMA_X.id, 'edit'));
    expect(await manifest(world)).toBe(file(now(FOREIGN), [X9, ENTRY_Z]));
    const list = ok(await listProjects(new Tap(world.inner), '/work'));

    expect(
      list.map((project) => ('error' in project ? project.dir : project.manifest.name)),
    ).toEqual(['Near', 'Chat 2']);
  },
);

describe('S-10 the root is changed in the middle of the action: the last one is written', () => {
  const { added, ...rest } = FOREIGN.more!;
  const last: Root = { ...FOREIGN, name: 'Chat 3', more: rest };
  const MOVED = 'schemas/moved.json';
  const byLabel = (label: string) => SIX.find(([title]) => title === label)!;

  it('control: the key taken away is one the first change had', () => expect(added).toBe('yes'));

  it.each(['saves X', 'writes the contracts of X', 'creates a schema'])('%s', async (label) => {
    const { world, one } = await opened();
    const [, act, entries] = byLabel(label);

    await world.put('project.json', file(FOREIGN, BOTH));
    let mid = false;

    one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
      mid = one.storage.log.some((call) => call.op === 'writeText');
      await world.put('project.json', file(last, BOTH));
    });
    expect(await act(one)).toMatchObject({ ok: true });
    expect(mid).toBe(true);
    expect(await settled(world)).toBe(file(now(last), entries));
    expect(rootOf(one)).toStrictEqual(inWindow(now(last)));
  });

  it.each(['saves X', 'renames X'])(
    '%s, and its file is moved: the action is done once more',
    async (label) => {
      const { world, one } = await opened();
      const [, act, entries] = byLabel(label);

      await world.put('project.json', file(FOREIGN, BOTH));
      one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
        await world.move(SCHEMA_X.file, MOVED);
        await world.put('project.json', file(last, [{ ...ENTRY_X, file: MOVED }, ENTRY_Z]));
      });
      expect(await act(one)).toMatchObject({ ok: true });
      expect(counts(calls(world, one))).toEqual([4, 1]);
      expect(await manifest(world)).toBe(
        file(now(last), [{ ...entries[0], file: MOVED }, ENTRY_Z]),
      );
      expect(rootOf(one)).toStrictEqual(inWindow(now(last)));
      expect(await world.has(SCHEMA_X.file)).toBe(false);
    },
  );
});

describe('S-12 project.json is gone: the root is that of the window', () => {
  it.each(['memory', 'disk'] as const)(
    '%s: the window has written the other root',
    async (kind) => {
      const { world, one } = await opened(kind);

      await world.put('project.json', file(FOREIGN, BOTH));
      ok(await one.save(SCHEMA_X.id, 'first'));
      await world.remove('project.json');
      ok(await one.save(SCHEMA_X.id, 'second'));
      expect(await manifest(world)).toBe(file(now(FOREIGN), [X9, ENTRY_Z]));
      expect(rootOf(one)).toStrictEqual(inWindow(now(FOREIGN)));
    },
  );

  it.each(['before the action', 'before the second reading'])(
    'the window has not written yet, the file goes %s: the root of the opening',
    async (when) => {
      const { world, one } = await opened();

      await world.put('project.json', file(FOREIGN, BOTH));

      if (when === 'before the action') {
        await world.remove('project.json');
      } else {
        one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, () =>
          world.remove('project.json'),
        );
      }

      ok(await one.save(SCHEMA_X.id, 'edit'));
      expect(await manifest(world)).toBe(file(now(OPENED), [X9, ENTRY_Z]));
      expect(rootOf(one)).toStrictEqual(inWindow(now(OPENED)));
    },
  );
});

describe('S-13 the calls to the storage are those of a root nobody changed', () => {
  // the lists themselves are typed in journal.test.ts, for a root nobody changed
  it.each(SIX)('%s', async (label, act) => {
    const lists: string[][] = [];

    for (const root of [OPENED, FOREIGN]) {
      const { world, one } = await opened();

      await world.put('project.json', file(root, BOTH));
      expect(await act(one)).toMatchObject({ ok: true });
      lists.push(calls(world, one));
    }

    expect(lists[1]).toEqual(lists[0]);

    for (const list of lists) {
      expect(counts(list)).toEqual(label === 'deletes Z' ? [1, 1] : [2, 1]);
    }
  });

  it('the creation of a project reads project.json once and writes it once', async () => {
    const world = await memoryWorld();
    const storage = new Tap(world.inner);

    ok(await createProject(storage, { root: '/work', name: 'Chat' }, at));
    expect(storage.log.map((call) => `${call.op} ${call.path}`)).toEqual([
      'mkdir /work',
      'list /work',
      'exists /work/chat',
      'mkdir /work/chat/schemas',
      'readText /work/chat/project.json',
      'writeText /work/chat/project.json',
    ]);
  });
});

it('S-15 one write keeps the change of the root and that of the entries, the keys in their order', async () => {
  const { world, one } = await opened();
  const entry = { ...ENTRY_Z, name: 'z2' };
  const other = { id: 'sch_w', file: 'schemas/w.json', name: 'w', note: 'keep' };

  await world.put(other.file, (await world.get(SCHEMA_Z.file)).replaceAll('sch_z', 'sch_w'));
  const theirs = JSON.parse(
    file({ ...FOREIGN, more: { ...FOREIGN.more, big: 1 } }, [entry, other]),
  );
  const reversed = Object.fromEntries(Object.entries(theirs as object).reverse());

  await world.put('project.json', raw({ ...reversed, big: BIG }));
  expect(Object.keys(await world.raw())[0]).toBe('team');
  ok(await one.create('v'));
  expect(await settled(world)).toBe(
    file(now(FOREIGN), [
      entry,
      other,
      ENTRY_X,
      { id: MADE, file: 'schemas/v.json', name: 'v', updatedAt: T9 },
    ]),
  );
  // the order by hand, not by the helper that also wrote the file
  expect(Object.keys(await world.raw())).toEqual([
    ...['formatVersion', 'id', 'name', 'createdAt', 'updatedAt', 'schemas'],
    ...['added', 'big', 'kind', 'team'],
  ]);
});

describe('two windows of one project: neither brings back the root the other has replaced', () => {
  const third: Root = { ...FOREIGN, name: 'Chat 3', more: { only: 'this' } };

  it('they save in turn, the root is changed between the saves', async () => {
    const { world, one } = await opened();

    await world.put('project.json', file(FOREIGN, BOTH));
    const two = await world.open();

    // the first window still holds the root of its opening
    expect(rootOf(one)).toStrictEqual(inWindow(OPENED));

    for (const root of [FOREIGN, third, OPENED, FOREIGN]) {
      await world.put('project.json', file(root, await world.entries()));

      for (const [who, id] of [
        [two, SCHEMA_Z.id],
        [one, SCHEMA_X.id],
        [two, SCHEMA_X.id],
        [one, SCHEMA_Z.id],
      ] as const) {
        ok(await who.save(id, 'edit'));
        expect(await manifest(world)).toBe(file(now(root), await world.entries()));
        expect(rootOf(who)).toStrictEqual(inWindow(now(root)));
      }
    }

    await world.healthy();
  });

  it('they save at the same time', async () => {
    const { world, one } = await opened();

    await world.put('project.json', file(FOREIGN, BOTH));
    const two = await world.open();

    for (const result of await Promise.all([
      one.save(SCHEMA_X.id, 'of one'),
      two.save(SCHEMA_Z.id, 'of two'),
    ])) {
      ok(result);
    }

    expect(await manifest(world)).toBe(file(now(FOREIGN), await world.entries()));

    for (const who of [one, two]) {
      expect(rootOf(who)).toStrictEqual(inWindow(now(FOREIGN)));
    }
  });
});
