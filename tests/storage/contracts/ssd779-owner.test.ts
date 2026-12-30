// @vitest-environment node
// SSD-779 (tester, T-full) for SSD-769: whose a contracts file is, is said by the `schemaId` inside it. The scenarios
// S-1 ... S-34 of the ticket, on the memory storage (without `fileId`, and with an id of its own for every file, as ext4
// gives), on the Tauri adapter over the fake plugin and on a real disk. Files are written and read past the scripted
// layer; the expectations come from the scenarios, never from the code under test.
import { promises as fs } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createTauriStorage } from '@/storage/adapters/tauri';
import { fake } from '@/storage/adapters/tauri/fake-plugin-fs';
import {
  createProject,
  createSchema,
  deleteSchema,
  openProject,
  saveContracts,
} from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createDiskBackend } from '@tests/storage/support';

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

const T0 = '2026-01-01T00:00:00.000Z';
const at = { now: () => new Date(T0) };
const BAK = '.contracts.20261218T102030Z.bak.json';

function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  }

  return r.value;
}

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
/** A contracts file written by hand; `tag` makes the contents of two files differ. */
const cText = (schemaId: unknown, tag = 'x'): string =>
  `{\n  "formatVersion": 1,\n  "schemaId": ${JSON.stringify(schemaId)},\n  "edges": {\n    "e_1": [{ "id": "c_1", "form": "http", "method": "GET", "path": "/${tag}" }]\n  }\n}\n`;
/** A real contracts file of a schema that is in no project of this file. */
const ORPHAN = cText('sch_gone');

/** The scripted storage that also hands on `fileId`, where the inner storage has one, and logs what was asked. */
class Watched extends ScriptedStorage {
  readonly asked: string[] = [];
  fileId?: (path: string) => Promise<string | null>;
  constructor(inner: StorageAdapter) {
    super(inner);

    if (inner.fileId !== undefined) {
      this.fileId = (path) => {
        this.asked.push(path);

        return inner.fileId!(path);
      };
    }
  }
}

/** Memory where every file has an id of its own, except the names of `sameAs`: they have the id of another file. */
class MemoryWithIds extends MemoryStorage {
  readonly sameAs = new Map<string, string>();
  async fileId(path: string): Promise<string | null> {
    return (await this.exists(path)) ? `mem:${this.sameAs.get(path) ?? path}` : null;
  }
}

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
  }
});

type Kind = 'memory' | 'memory, an id for every file' | 'tauri adapter' | 'disk';
const KINDS: Kind[] = ['memory', 'memory, an id for every file', 'tauri adapter', 'disk'];

type Entry = readonly [id: string, file: string];
const A: Entry = ['sch_a', 'schemas/a.json'];
const B: Entry = ['sch_b', 'schemas/b.json'];

class World {
  constructor(
    readonly st: Watched,
    readonly dir: string,
  ) {}
  path(name: string): string {
    return this.st.join(this.dir, 'schemas', name);
  }
  get manifest(): string {
    return this.st.join(this.dir, 'project.json');
  }
  put(name: string, content: string | Uint8Array): Promise<void> {
    const bytes = typeof content === 'string' ? utf8(content) : content;

    return this.st.inner.writeBytes(this.path(name), bytes);
  }
  async names(): Promise<string[]> {
    return (await this.st.inner.list(this.st.join(this.dir, 'schemas'))).map((e) => e.name).sort();
  }
  /** The file is there, byte for byte. */
  async expectWhole(name: string, content: string | Uint8Array): Promise<void> {
    expect(await this.names(), `${name} is on disk`).toContain(name);
    const bytes = typeof content === 'string' ? utf8(content) : content;

    expect(Buffer.from(await this.st.inner.readBytes(this.path(name))).toString('hex')).toBe(
      Buffer.from(bytes).toString('hex'),
    );
  }
  async expectGone(name: string): Promise<void> {
    expect(await this.names(), `${name} is removed`).not.toContain(name);
  }
  async rawManifest(): Promise<{ schemas: { id: string; file: string; name: string }[] }> {
    return JSON.parse(await this.st.inner.readText(this.manifest));
  }
  /** project.json written past the application, as another program would. */
  async writeEntries(entries: readonly Entry[]): Promise<void> {
    const m = await this.rawManifest();

    m.schemas = entries.map(([id, file]) => ({ id, file, name: `Schema ${id}` }));
    await this.st.inner.writeText(this.manifest, JSON.stringify(m, null, 2));
  }
  async ids(): Promise<string[]> {
    return (await this.rawManifest()).schemas.map((e) => e.id);
  }
  /** The project as `project.json` has it now, read without the application. */
  async inMemory(): Promise<Project> {
    return { dir: this.dir, manifest: (await this.rawManifest()) as never };
  }
  async open(): Promise<Project> {
    return ok(await openProject(this.st, this.dir));
  }
  async drop(id: string, project?: Project): Promise<Project> {
    return ok(
      await deleteSchema({ adapter: this.st, project: project ?? (await this.inMemory()) }, id, at),
    );
  }
  clearLog(): void {
    this.st.log.length = 0;
    this.st.asked.length = 0;
  }
  /** The calls since `clearLog`, as `op path`, the project folder cut off. */
  calls(): string[] {
    return this.st.log.map((c) => `${c.op} ${c.path.slice(this.dir.length + 1)}`.trim());
  }
  removals(): string[] {
    return this.calls().filter((c) => c.startsWith('remove'));
  }
  readsOf(name: string): number {
    return this.calls().filter((c) => /^read/.test(c) && c.endsWith(` schemas/${name}`)).length;
  }
}

/**
 * A project with `entries`; `files` are the files of `schemas/`; a schema file of an entry is written if not given. It
 * holds the `id` of its entry, as a real one does (SSD-777: the id inside a schema file says whose it is).
 */
async function world(
  kind: Kind,
  entries: readonly Entry[] = [A],
  files: Record<string, string | Uint8Array> = {},
): Promise<World> {
  let inner: StorageAdapter;
  let root = '/work';

  if (kind === 'disk') {
    const b = await createDiskBackend();

    cleanups.push(b.cleanup);
    inner = b.adapter;
    root = b.root;
  } else if (kind === 'tauri adapter') {
    fake.reset();
    inner = createTauriStorage();
  } else {
    inner = kind === 'memory' ? new MemoryStorage() : new MemoryWithIds();
    await inner.mkdir(root);
  }

  const { dir } = ok(await createProject(inner, { root, name: 'Proj' }, at));
  const w = new World(new Watched(inner), dir);

  await w.writeEntries(entries);

  for (const [id, file] of entries) {
    const name = file.slice('schemas/'.length);

    if (!(name in files)) {
      await w.put(name, JSON.stringify({ id, 'schema file': name }));
    }
  }

  for (const [name, content] of Object.entries(files)) {
    await w.put(name, content);
  }

  w.clearLog();

  return w;
}

/** Written as the contracts of the schema `id`, whatever stands around the `schemaId`. */
const SHELLS: [string, (id: string) => string | Uint8Array][] = [
  ['formatVersion 2', (id) => cText(id).replace('"formatVersion": 1', '"formatVersion": 2')],
  ['no formatVersion', (id) => JSON.stringify({ schemaId: id, edges: {} })],
  ['edges is a number', (id) => JSON.stringify({ formatVersion: 1, schemaId: id, edges: 5 })],
  ['schemaId is the last key', (id) => `{"edges":{"e_1":[{"id":"c_1"}]},"schemaId":"${id}"}`],
  ['a BOM', (id) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8(cText(id))])],
  [
    'bytes that are not UTF-8 outside schemaId',
    (id) =>
      Buffer.concat([
        utf8(`{"schemaId":"${id}","note":"`),
        Buffer.from([0xff, 0xc3, 0x28]),
        utf8('"}'),
      ]),
  ],
];
/** Contents that do not say whose they are. */
const UNKNOWN: [string, string | Uint8Array][] = [
  ['not json', 'not json'],
  ['JSON cut in the middle', ORPHAN.slice(0, ORPHAN.length / 2)],
  ['0 bytes', ''],
  ['an array around the object', `[${ORPHAN}]`],
  ['null', 'null'],
  ['a string', '"sch_gone"'],
  ['UTF-16', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(ORPHAN, 'utf16le')])],
  ['two BOMs', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf]), utf8(ORPHAN)])],
  ['no schemaId', '{"formatVersion":1,"edges":{}}'],
  ['schemaId only inside edges', '{"formatVersion":1,"edges":{"schemaId":"sch_gone"}}'],
  ['schemaId is 5', cText(5)],
  ['schemaId is null', cText(null)],
  ['schemaId is an array of the id', cText(['sch_gone'])],
  ['schemaId is empty', cText('')],
  ['schemaId with U+FFFD', cText('sch_\uFFFD')],
  [
    'schemaId with the lone byte 0xE9',
    Buffer.concat([
      utf8('{"formatVersion":1,"schemaId":"sch_'),
      Buffer.from([0xe9]),
      utf8('","edges":{}}'),
    ]),
  ],
];

// SSD-804: the open cleans up no contracts file. What the rows of the cleanup said about the `schemaId`, the name and the
// `fileId` is asked of the deletion below; here is what is left of them: every file whole, none read.
describe.each(KINDS)('[%s] the open leaves the contracts files alone', (kind) => {
  const OPEN = ['readText project.json', 'list', 'list schemas'];

  it('S-1 ... S-6, S-10, S-11, S-18, S-20 whatever is in them: whole after two opens, three calls each', async () => {
    const files: Record<string, string | Uint8Array> = {
      'a.contracts.json': ORPHAN,
      'old.contracts.json': cText('sch_a', 'old'),
      'gone.contracts.json': ORPHAN,
      [`gone${BAK}`]: ORPHAN,
      'z.json': '{}',
      'z.contracts.json': cText('sch_z'),
    };
    const contents = [
      ...UNKNOWN.map(([, content]) => content),
      ...SHELLS.flatMap(([, make]) => [make('sch_a'), make('sch_gone')]),
      ...['SCH_A', 'sch_a ', 'constructor', 'toString', '__proto__'].map((id) => cText(id)),
    ];

    contents.forEach((content, i) => (files[`x${i}.contracts.json`] = content));
    const w = await world(kind, [A], files);

    for (let i = 0; i < 2; i += 1) {
      w.clearLog();
      await w.open();
      expect(w.calls()).toEqual(OPEN);
      expect(w.st.asked).toEqual([]);
      expect(await w.names()).toEqual(['a.json', ...Object.keys(files)].sort());

      for (const [name, content] of Object.entries(files)) {
        await w.expectWhole(name, content);
      }
    }
  });

  it('S-12 a new schema does not take the name of a file that stayed', async () => {
    const w = await world(kind, [], { 'orders.contracts.json': 'not json' });
    const opened = await w.open();
    const made = ok(await createSchema({ adapter: w.st, project: opened }, 'Orders', at));
    const id = made.schema.id;

    expect(made.project.manifest.schemas[0]!.file).toBe('schemas/orders-2.json');
    const doc = { formatVersion: 1, schemaId: id, edges: {} } as never;

    ok(
      await saveContracts(
        { adapter: w.st, project: made.project },
        { schemaId: id, doc, base: { kind: 'absent' } },
        at,
      ),
    );
    expect(await w.names()).toEqual([
      'orders-2.contracts.json',
      'orders-2.json',
      'orders.contracts.json',
    ]);
    await w.expectWhole('orders.contracts.json', 'not json');
  });

  it('S-16 the folder cannot be listed: the project opens, nothing is touched', async () => {
    const w = await world(kind, [A], { 'gone.contracts.json': ORPHAN });

    w.st.failOn('list', { match: (path) => path.endsWith('/schemas'), times: Infinity });
    await w.open();
    expect(w.calls().filter((c) => /^(readBytes|remove)/.test(c) || /contracts/.test(c))).toEqual(
      [],
    );
    await w.expectWhole('gone.contracts.json', ORPHAN);
  });

  it.each([
    ['not JSON', null],
    ['two entries of one id', [A, ['sch_a', 'schemas/b.json']]],
    ['an entry of the id constructor', [['constructor', 'schemas/a.json']]],
  ] as [string, Entry[] | null][])(
    'S-17 project.json is refused (%s): nothing is touched',
    async (_label, entries) => {
      const w = await world(kind, [A], { 'gone.contracts.json': ORPHAN });

      if (entries === null) {
        await w.st.inner.writeText(w.manifest, 'not json');
      } else {
        await w.writeEntries(entries);
      }

      expect((await openProject(w.st, w.dir)).ok).toBe(false);
      await w.expectWhole('gone.contracts.json', ORPHAN);
      expect(w.calls().filter((c) => /contracts/.test(c))).toEqual([]);
    },
  );

  it.each([[['old.contracts.json']], [['old.contracts.json', 'old-2.contracts.json']]])(
    'S-19 the contracts of a schema under other names outlive its deletion and the open: %j',
    async (left) => {
      const files = Object.fromEntries(
        ['a.contracts.json', ...left].map((n) => [n, cText('sch_a', n)]),
      );
      const w = await world(kind, [A, B], files);

      await w.drop('sch_a');
      await w.expectGone('a.contracts.json');
      await w.open();
      expect(await w.names()).toEqual(['b.json', ...left].sort());

      for (const name of left) {
        await w.expectWhole(name, files[name]!);
      }
    },
  );
});

describe.each(KINDS)('[%s] deleteSchema: FR-8, FR-9, FR-12', (kind) => {
  it('S-21 the contracts file goes with the schema, read once', async () => {
    const w = await world(kind, [A, B], {
      'a.contracts.json': cText('sch_a'),
      'b.contracts.json': cText('sch_b'),
    });
    const schemaA = await w.st.inner.readText(w.path('a.json'));

    await w.drop('sch_b');
    expect(await w.ids()).toEqual(['sch_a']);
    expect(await w.names()).toEqual(['a.contracts.json', 'a.json']);
    await w.expectWhole('a.contracts.json', cText('sch_a'));
    await w.expectWhole('a.json', schemaA);
    expect(
      w
        .calls()
        .filter((c) => c.startsWith('read'))
        .sort(),
    ).toEqual([
      'readBytes schemas/b.contracts.json',
      'readBytes schemas/b.json',
      'readText project.json',
    ]);
  });

  it.each(UNKNOWN)(
    'S-10, S-11, S-22 the owner cannot be told, the name says it: %s goes',
    async (_label, content) => {
      const w = await world(kind, [A, B], { 'b.contracts.json': content });

      await w.drop('sch_b');
      expect(await w.names()).toEqual(['a.json']);
    },
  );

  // SSD-804: an id that is not that of the deleted schema is another schema, in the project or not
  it.each([
    ['sch_b', 'sch_gone'],
    ['sch_b', 'SCH_B'],
    ['sch_b', 'sch_b '],
    ['sch_\u00e9', 'sch_e\u0301'],
    ['sch_b', 'constructor'],
    ['sch_b', 'toString'],
    ['sch_b', '__proto__'],
  ])('S-4, S-22 the deletion of %j leaves the contracts of %j', async (id, inFile) => {
    const files = { 'b.contracts.json': cText(inFile) };
    const w = await world(kind, [A, [id, 'schemas/b.json']], files);

    await w.drop(id);
    expect(await w.names()).toEqual(['a.json', 'b.contracts.json']);
    await w.expectWhole('b.contracts.json', cText(inFile));
  });

  it.each(SHELLS)('S-5 schemaId tells the owner: %s', async (_label, make) => {
    for (const id of ['sch_b', 'sch_gone', 'sch_a']) {
      const w = await world(kind, [A, B], { 'b.contracts.json': make(id) });

      await w.drop('sch_b');

      if (id === 'sch_b') {
        await w.expectGone('b.contracts.json');
      } else {
        await w.expectWhole('b.contracts.json', make(id));
      }

      await w.expectGone('b.json');
    }
  });

  it.each([
    ['sch_b', 'sch_a', false],
    ['sch_b', 'sch_gone', false],
    ['sch_a', 'sch_b', true],
    ['sch_gone', 'sch_b', true],
  ])('S-6 top level %s, an earlier nested %s', async (top, nested, kept) => {
    const text = `{"edges":{"e_1":[{"id":"c_1","example":{"schemaId":"${nested}"}}]},"schemaId":"${top}"}`;
    const w = await world(kind, [A, B], { 'b.contracts.json': text });

    await w.drop('sch_b');

    if (kept) {
      await w.expectWhole('b.contracts.json', text);
    } else {
      await w.expectGone('b.contracts.json');
    }
  });

  it('S-23 the file two entries share stays with the other one, unread', async () => {
    const own = cText('sch_b');
    const w = await world(kind, [B, ['sch_c', 'schemas/b']], { 'b.contracts.json': own });
    const other = await w.st.inner.readText(w.path('b'));

    await w.drop('sch_b');
    await w.expectWhole('b.contracts.json', own);
    await w.expectWhole('b', other);
    expect(w.readsOf('b.contracts.json')).toBe(0);
  });

  it('S-24 the only contracts of A under the name of B outlive B, and A too', async () => {
    const text = cText('sch_a');
    const w = await world(kind, [A, B], { 'b.contracts.json': text });

    await w.drop('sch_b');
    expect(await w.ids()).toEqual(['sch_a']);
    await w.expectGone('b.json');
    await w.expectWhole('b.contracts.json', text);
    expect(w.readsOf('b.contracts.json')).toBe(1);
    await w.drop('sch_a');
    await w.open();
    expect(await w.names()).toEqual(['b.contracts.json']);
    await w.expectWhole('b.contracts.json', text);
  });

  it('S-25 A was added by another writer and is not in the project in memory', async () => {
    const w = await world(kind, [B], { 'b.contracts.json': cText('sch_a') });
    const stale = await w.inMemory();

    await w.writeEntries([B, A]);
    await w.drop('sch_b', stale);
    expect(await w.ids()).toEqual(['sch_a']);
    await w.expectWhole('b.contracts.json', cText('sch_a'));
  });

  it('S-26 U+FFFD in the id of the schema that stays', async () => {
    const id = 'sch_\uFFFD';
    const w = await world(kind, [[id, 'schemas/a.json'], B], { 'b.contracts.json': cText(id) });

    await w.drop('sch_b');
    await w.expectWhole('b.contracts.json', cText(id));
    await w.open();
    await w.expectWhole('b.contracts.json', cText(id));
  });

  it.each(['sch_b', 'sch_a', 'sch_gone'])(
    'S-13, S-14, S-27 the file is not read at the deletion: it stays, after the open too (%s)',
    async (id) => {
      const w = await world(kind, [A, B], { 'b.contracts.json': cText(id) });

      w.st.failOn('readBytes', { match: w.path('b.contracts.json') });
      await w.drop('sch_b');
      expect(await w.ids()).toEqual(['sch_a']);
      await w.expectGone('b.json');
      await w.open();
      await w.expectWhole('b.contracts.json', cText(id));
    },
  );

  it('S-15 the removal fails: the schema is deleted, its contracts stay, after the open too', async () => {
    const w = await world(kind, [A, B], { 'b.contracts.json': cText('sch_b') });

    w.st.failOn('remove', { match: w.path('b.contracts.json') });
    await w.drop('sch_b');
    await w.open();
    expect(await w.names()).toEqual(['a.json', 'b.contracts.json']);
    await w.expectWhole('b.contracts.json', cText('sch_b'));
  });

  it('S-28 a folder of that name keeps what is in it', async () => {
    const w = await world(kind, [A, B]);

    await w.st.inner.mkdir(w.path('b.contracts.json'));
    const inside = w.st.join(w.path('b.contracts.json'), 'keep.txt');

    await w.st.inner.writeText(inside, 'keep');
    await w.drop('sch_b');
    await w.open();
    expect(await w.ids()).toEqual(['sch_a']);
    expect(await w.names()).toEqual(['a.json', 'b.contracts.json']);
    expect(await w.st.inner.readText(inside)).toBe('keep');
  });

  it('no contracts file at all: the deletion is a success and removes the schema file only', async () => {
    const w = await world(kind, [A, B]);

    await w.drop('sch_b');
    expect(await w.names()).toEqual(['a.json']);
    expect(w.removals()).toEqual(['remove schemas/b.json']);
  });
});

// The scenarios above have one or two schemas, one to three candidates and files of some hundred bytes. The rule has no
// such limits: here the owner and the holder of the name stand first, in the middle and last, there are many files, and
// the files are longer than a megabyte.
const MANY: Entry[] = ['one', 'two', 'three', 'four'].map((n) => [`sch_${n}`, `schemas/${n}.json`]);
const WHERE: [string, number][] = [
  ['first', 0],
  ['middle', 1],
  ['last', 3],
];

describe.each(KINDS)('[%s] many schemas, many files, long files', (kind) => {
  it.each(WHERE)(
    'deleteSchema: the owner is the %s of the four that stay (FR-9)',
    async (_label, i) => {
      const text = cText(MANY[i]![0]);

      for (const entries of [
        [B, ...MANY],
        [...MANY.slice(0, 2), B, ...MANY.slice(2)],
        [...MANY, B],
      ]) {
        const w = await world(kind, entries, { 'b.contracts.json': text });

        await w.drop('sch_b');
        expect(await w.ids()).toEqual(MANY.map(([id]) => id));
        await w.expectGone('b.json');
        await w.expectWhole('b.contracts.json', text);
        await w.open();
        await w.expectWhole('b.contracts.json', text);
      }
    },
  );

  it.each(WHERE)('the %s of four schemas holds the name (FR-5, FR-8)', async (_label, i) => {
    const name = MANY[i]![1].slice('schemas/'.length, -'.json'.length);
    // the text names the deleted schema: only the name keeps the file
    const own = cText('sch_x');
    const w = await world(kind, [['sch_x', `schemas/${name}`], ...MANY], {
      [`${name}.contracts.json`]: own,
    });

    await w.drop('sch_x');
    await w.open();
    await w.expectWhole(`${name}.contracts.json`, own);
    expect(w.readsOf(`${name}.contracts.json`)).toBe(0);
  });

  // the other two storages of this file have no `fileId` to ask
  const withIds = kind === 'disk' || kind === 'memory, an id for every file';

  it.each(withIds ? WHERE : [])(
    'one file with the contracts file of the %s of four schemas: the deletion leaves it',
    async (_label, i) => {
      const live = `${MANY[i]![0].slice('sch_'.length)}.contracts.json`;
      // the text names the deleted schema: only the identity of the file keeps it
      const own = cText('sch_b');
      const w = await world(kind, [B, ...MANY], { [live]: own });

      if (kind === 'disk') {
        await fs.link(w.path(live), w.path('b.contracts.json'));
      } else {
        await w.put('b.contracts.json', own);
        (w.st.inner as MemoryWithIds).sameAs.set(w.path('b.contracts.json'), w.path(live));
      }

      await w.drop('sch_b');

      for (const name of [live, 'b.contracts.json']) {
        await w.expectWhole(name, own);
      }

      await w.expectGone('b.json');
    },
  );

  it('deleteSchema: only the file under its name goes, the other files of any owner stay', async () => {
    const files = Object.fromEntries([
      ...['old', 'old-2', 'old-3'].map((n) => [`${n}.contracts.json`, cText('sch_two', n)]),
      ...['m1', 'm2', 'm3'].map((n) => [`${n}.contracts.json`, cText('sch_b', n)]),
    ]) as Record<string, string>;
    const w = await world(kind, [B, ...MANY], { ...files, 'b.contracts.json': cText('sch_b') });

    await w.drop('sch_b');
    await w.open();
    await w.expectGone('b.contracts.json');

    for (const [name, text] of Object.entries(files)) {
      await w.expectWhole(name, text);
    }
  });

  it('open: a folder of 300 contracts files is left as it is, three calls (FR-6)', async () => {
    const files: Record<string, string> = {};

    // by turns: an orphan, the contracts of a live schema, a file that does not say whose it is
    for (let i = 0; i < 300; i += 1) {
      const name = `f${String(i).padStart(3, '0')}.contracts.json`;

      files[name] = [ORPHAN, cText(MANY[i % 4]![0], name), 'not json'][i % 3]!;
    }

    const w = await world(kind, MANY, files);

    await w.open();
    expect(w.calls()).toHaveLength(3);
    const schemas = MANY.map(([, file]) => file.slice('schemas/'.length));

    expect(await w.names()).toEqual([...schemas, ...Object.keys(files)].sort());
  });

  it('open: an empty folder and no folder at all', async () => {
    const w = await world(kind, []);

    await w.open();
    expect(await w.names()).toEqual([]);
    await w.st.inner.remove(w.st.join(w.dir, 'schemas'));
    await w.open();
    expect(w.removals()).toEqual([]);
    expect(w.calls().filter((c) => c.startsWith('readBytes'))).toEqual([]);
  });

  const BODY = JSON.stringify('я"x'.repeat(500_000));
  const LONG: [string, (id: string) => string][] = [
    [
      'the first key',
      (id) =>
        `{"schemaId":"${id}","formatVersion":1,"edges":{"e_1":[{"id":"c_1","body":${BODY}}]}}`,
    ],
    [
      'the last key',
      (id) =>
        `{"formatVersion":1,"edges":{"e_1":[{"id":"c_1","body":${BODY}}]},"schemaId":"${id}"}`,
    ],
  ];

  it.each(LONG)('a file of more than 1 MB, schemaId is %s: deleteSchema', async (_label, make) => {
    expect(utf8(make('sch_two')).length).toBeGreaterThan(2 ** 20);

    for (const id of ['sch_two', 'sch_gone', 'sch_b']) {
      const w = await world(kind, [B, ...MANY], { 'b.contracts.json': make(id) });

      await w.drop('sch_b');

      if (id === 'sch_b') {
        await w.expectGone('b.contracts.json');
      } else {
        await w.expectWhole('b.contracts.json', make(id));
      }
    }
  });

  it('a long id that differs in its last sign only is another id: deleteSchema', async () => {
    const id = `sch_${'x'.repeat(2000)}`;

    for (const [inFile, kept] of [
      [`${id}1`, false],
      [`${id}2`, true],
    ] as const) {
      const w = await world(kind, [A, [`${id}1`, 'schemas/b.json']], {
        'b.contracts.json': cText(inFile),
      });

      await w.drop(`${id}1`);
      expect(await w.names()).toEqual(['a.json', ...(kept ? ['b.contracts.json'] : [])]);
    }
  });
});
