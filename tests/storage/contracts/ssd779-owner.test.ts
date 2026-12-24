// @vitest-environment node
// SSD-779 (tester, T-full) for SSD-769: whose a contracts file is, is said by the `schemaId` inside it. The scenarios
// S-1 ... S-34 of the ticket, on the memory storage (without `fileId`, and with an id of its own for every file, as ext4
// gives), on the Tauri adapter over the fake plugin and on a real disk. Files are written and read past the scripted
// layer; the expectations come from the scenarios, never from the code under test.
import { promises as fs } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StorageAdapter } from '../../../src/storage/adapter';
import { MemoryStorage } from '../../../src/storage/adapters/memory/memory-storage';
import { createTauriStorage } from '../../../src/storage/adapters/tauri';
import { fake } from '../../../src/storage/adapters/tauri/fake-plugin-fs';
import {
  createProject,
  createSchema,
  deleteSchema,
  openProject,
  saveContracts,
} from '../../../src/storage/projects';
import type { Project } from '../../../src/storage/projects';
import { ScriptedStorage } from '../../../src/storage/testing/scripted-storage';
import { createDiskBackend } from '../support';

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

const T0 = '2026-01-01T00:00:00.000Z';
const at = { now: () => new Date(T0) };
const BAK = '.contracts.20261218T102030Z.bak.json';

function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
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
    if (inner.fileId !== undefined)
      this.fileId = (path) => {
        this.asked.push(path);
        return inner.fileId!(path);
      };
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
  for (const cleanup of cleanups.splice(0)) await cleanup();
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
    return ok(await deleteSchema(this.st, project ?? (await this.inMemory()), id, at));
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
  const { dir } = ok(await createProject(inner, root, 'Proj', at));
  const w = new World(new Watched(inner), dir);
  await w.writeEntries(entries);
  for (const [id, file] of entries) {
    const name = file.slice('schemas/'.length);
    if (!(name in files)) await w.put(name, JSON.stringify({ id, 'schema file': name }));
  }
  for (const [name, content] of Object.entries(files)) await w.put(name, content);
  w.clearLog();
  return w;
}

/**
 * Opens with the read of `name` parked, runs `meanwhile`, lets the open end. Before that the file `earlier` must have
 * been read and still lie on disk (an open that judges by the name alone has removed it by now).
 */
async function openWhile(
  w: World,
  name: string,
  earlier: string,
  meanwhile: () => Promise<unknown>,
): Promise<Project> {
  const held = w.st.hold('readBytes', w.path(name));
  const opening = openProject(w.st, w.dir);
  const parked = await Promise.race([held.reached.then(() => true), opening.then(() => false)]);
  expect(await w.names(), `${earlier} is on disk while the open reads`).toContain(earlier);
  expect(parked, `the open is parked at the read of ${name}`).toBe(true);
  expect(w.readsOf(earlier)).toBe(1);
  expect(w.removals()).toEqual([]);
  await meanwhile();
  held.release();
  return ok(await opening);
}

describe.each(KINDS)('[%s] the cleanup at open: FR-1 ... FR-7, FR-10, FR-11', (kind) => {
  it('S-1 the contracts of a live schema under the old name live through two opens', async () => {
    const text = cText('sch_a');
    const w = await world(kind, [['sch_a', 'schemas/new.json']], { 'old.contracts.json': text });
    for (let i = 0; i < 2; i += 1) {
      await w.open();
      await w.expectWhole('old.contracts.json', text);
    }
  });

  it('S-2 two more files of a schema stay next to its own', async () => {
    const files = Object.fromEntries(
      ['a', 'x', 'y'].map((n) => [`${n}.contracts.json`, cText('sch_a', n)]),
    );
    const w = await world(kind, [A], files);
    await w.open();
    for (const [name, text] of Object.entries(files)) await w.expectWhole(name, text);
  });

  it('S-3 an orphan is removed, the rest stays', async () => {
    const w = await world(kind, [A], {
      'gone.contracts.json': ORPHAN,
      'a.contracts.json': cText('sch_a'),
      [`gone${BAK}`]: ORPHAN,
    });
    await w.open();
    expect(await w.names()).toEqual(['a.contracts.json', 'a.json', `gone${BAK}`].sort());
    await w.expectWhole('a.contracts.json', cText('sch_a'));
    await w.expectWhole(`gone${BAK}`, ORPHAN);
  });

  it.each([
    ['sch_a', 'SCH_A'],
    ['sch_a', 'sch_a '],
    ['sch_\u00e9', 'sch_e\u0301'],
    ['sch_a', 'constructor'],
    ['sch_a', 'toString'],
    ['sch_a', '__proto__'],
  ])('S-4 live id %j does not keep a file of the id %j', async (live, inFile) => {
    const w = await world(kind, [[live, 'schemas/a.json']], { 'x.contracts.json': cText(inFile) });
    await w.open();
    await w.expectGone('x.contracts.json');
  });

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
  it.each(SHELLS)('S-5 schemaId tells the owner: %s', async (_label, make) => {
    const live = make('sch_a');
    const w = await world(kind, [A], {
      'live-x.contracts.json': live,
      'dead-x.contracts.json': make('sch_gone'),
    });
    await w.open();
    await w.expectWhole('live-x.contracts.json', live);
    await w.expectGone('dead-x.contracts.json');
  });

  it.each([
    ['sch_gone', 'sch_a', false],
    ['sch_a', 'sch_gone', true],
  ])('S-6 top level %s, an earlier nested %s', async (top, nested, kept) => {
    const text = `{"edges":{"e_1":[{"id":"c_1","example":{"schemaId":"${nested}"}}]},"schemaId":"${top}"}`;
    const w = await world(kind, [A], { 'x.contracts.json': text });
    await w.open();
    if (kept) await w.expectWhole('x.contracts.json', text);
    else await w.expectGone('x.contracts.json');
  });

  it('S-7 without a candidate the open makes no call it did not make before', async () => {
    const w = await world(kind, [A], { 'a.contracts.json': cText('sch_a'), [`a${BAK}`]: ORPHAN });
    await w.open();
    expect(w.calls().sort()).toEqual([
      'list',
      'list schemas',
      'list schemas',
      'readText project.json',
    ]);
    expect(w.st.asked).toEqual([]);
  });

  it('S-8 every candidate is read once, project.json once more after them and before the first removal', async () => {
    const own = cText('sch_a', 'own');
    const w = await world(kind, [A], {
      'gone1.contracts.json': ORPHAN,
      'x.contracts.json': cText('sch_a'),
      'zz.contracts.json': ORPHAN,
      'a.contracts.json': own,
      [`a${BAK}`]: ORPHAN,
    });
    // the alias holds the id of no schema: only its fileId keeps it
    const aliased = kind === 'disk' || kind === 'memory, an id for every file';
    if (kind === 'disk') {
      await fs.writeFile(w.path('a.contracts.json'), ORPHAN);
      await fs.link(w.path('a.contracts.json'), w.path('alias.contracts.json'));
    } else if (aliased) {
      await w.put('alias.contracts.json', ORPHAN);
      (w.st.inner as MemoryWithIds).sameAs.set(
        w.path('alias.contracts.json'),
        w.path('a.contracts.json'),
      );
    }
    await w.open();
    await w.expectWhole('x.contracts.json', cText('sch_a'));
    expect(await w.names()).toEqual(
      [
        'a.contracts.json',
        `a${BAK}`,
        'a.json',
        ...(aliased ? ['alias.contracts.json'] : []),
        'x.contracts.json',
      ].sort(),
    );
    expect(w.calls().filter((c) => !c.startsWith('list'))).toEqual([
      'readText project.json',
      'readBytes schemas/gone1.contracts.json',
      'readBytes schemas/x.contracts.json',
      'readBytes schemas/zz.contracts.json',
      'readText project.json',
      'remove schemas/gone1.contracts.json',
      'remove schemas/zz.contracts.json',
    ]);
  });

  it('S-9 nothing to remove: project.json is not read again', async () => {
    const w = await world(kind, [A], {
      'x.contracts.json': cText('sch_a'),
      'y.contracts.json': 'not json',
    });
    await w.open();
    await w.expectWhole('x.contracts.json', cText('sch_a'));
    await w.expectWhole('y.contracts.json', 'not json');
    expect(w.calls().filter((c) => !c.startsWith('list'))).toEqual([
      'readText project.json',
      'readBytes schemas/x.contracts.json',
      'readBytes schemas/y.contracts.json',
    ]);
  });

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
    // S-11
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
  it.each(UNKNOWN)(
    'S-10, S-11 the owner cannot be told, the file stays: %s',
    async (_label, content) => {
      const w = await world(kind, [A], {
        'x.contracts.json': content,
        'gone.contracts.json': ORPHAN,
      });
      for (let i = 0; i < 2; i += 1) {
        await w.open();
        await w.expectWhole('x.contracts.json', content);
        await w.expectGone('gone.contracts.json');
      }
    },
  );

  it('S-12 a new schema does not take the name of a file that stayed', async () => {
    const w = await world(kind, [], { 'orders.contracts.json': 'not json' });
    const opened = await w.open();
    const made = ok(await createSchema(w.st, opened, 'Orders', at));
    const id = made.schema.id;
    expect(made.project.manifest.schemas[0]!.file).toBe('schemas/orders-2.json');
    const doc = { formatVersion: 1, schemaId: id, edges: {} } as never;
    ok(await saveContracts(w.st, made.project, id, doc, { kind: 'absent' }, at));
    expect(await w.names()).toEqual([
      'orders-2.contracts.json',
      'orders-2.json',
      'orders.contracts.json',
    ]);
    await w.expectWhole('orders.contracts.json', 'not json');
  });

  it('S-13 a candidate that is not read stays, the others are handled', async () => {
    const w = await world(kind, [A], { 'b.contracts.json': ORPHAN, 'c.contracts.json': ORPHAN });
    const expected = (await w.inMemory()).manifest;
    w.st.failOn('readBytes', w.path('b.contracts.json'));
    expect((await w.open()).manifest).toEqual(expected);
    await w.expectWhole('b.contracts.json', ORPHAN);
    await w.expectGone('c.contracts.json');
    await w.open();
    await w.expectGone('b.contracts.json');
  });

  it('S-14 no contracts file can be read: all stay, project.json is read once', async () => {
    const w = await world(kind, [A], {
      'x.contracts.json': cText('sch_a'),
      'gone.contracts.json': ORPHAN,
    });
    w.st.failOn('readBytes', (path) => path.endsWith('.contracts.json'), Infinity);
    await w.open();
    await w.expectWhole('x.contracts.json', cText('sch_a'));
    await w.expectWhole('gone.contracts.json', ORPHAN);
    expect(w.calls().filter((c) => c === 'readText project.json')).toHaveLength(1);
    w.st.clearFailures();
    await w.open();
    await w.expectWhole('x.contracts.json', cText('sch_a'));
    await w.expectGone('gone.contracts.json');
  });

  it('S-15 a removal that fails does not stop the others', async () => {
    const w = await world(kind, [A], { 'b.contracts.json': ORPHAN, 'c.contracts.json': ORPHAN });
    w.st.failOn('remove', w.path('b.contracts.json'));
    await w.open();
    await w.expectWhole('b.contracts.json', ORPHAN);
    await w.expectGone('c.contracts.json');
    await w.open();
    await w.expectGone('b.contracts.json');
  });

  it('S-16 the folder cannot be listed: the project opens, nothing is touched', async () => {
    const w = await world(kind, [A], { 'gone.contracts.json': ORPHAN });
    w.st.failOn('list', (path) => path.endsWith('/schemas'), Infinity);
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
    'S-17 project.json is refused (%s): no cleanup',
    async (_label, entries) => {
      const w = await world(kind, [A], { 'gone.contracts.json': ORPHAN });
      if (entries === null) await w.st.inner.writeText(w.manifest, 'not json');
      else await w.writeEntries(entries);
      expect((await openProject(w.st, w.dir)).ok).toBe(false);
      await w.expectWhole('gone.contracts.json', ORPHAN);
      expect(w.calls().filter((c) => /contracts/.test(c))).toEqual([]);
    },
  );

  it('S-18 no entry at all: the file of a schema file on disk stays unread, the orphan goes', async () => {
    const files = {
      'z.json': '{}',
      'z.contracts.json': cText('sch_z'),
      'gone.contracts.json': ORPHAN,
    };
    const w = await world(kind, [], files);
    await w.open();
    expect(await w.names()).toEqual(['z.contracts.json', 'z.json']);
    await w.expectWhole('z.contracts.json', cText('sch_z'));
    expect(w.readsOf('z.contracts.json')).toBe(0);
  });

  it.each([[['old.contracts.json']], [['old.contracts.json', 'old-2.contracts.json']]])(
    'S-19 files left for a schema go at the open after its deletion: %j',
    async (left) => {
      const files = Object.fromEntries(
        ['a.contracts.json', ...left].map((n) => [n, cText('sch_a', n)]),
      );
      const w = await world(kind, [A, B], files);
      await w.open();
      for (const [name, text] of Object.entries(files)) await w.expectWhole(name, text);
      await w.drop('sch_a');
      await w.expectGone('a.contracts.json');
      for (const name of left) await w.expectWhole(name, files[name]!);
      await w.open();
      expect(await w.names()).toEqual(['b.json']);
    },
  );

  it('S-20 the contracts of a gone schema under the name of a live one are not read and stay', async () => {
    const w = await world(kind, [A, B], { 'b.contracts.json': ORPHAN });
    await w.open();
    await w.expectWhole('b.contracts.json', ORPHAN);
    expect(w.readsOf('b.contracts.json')).toBe(0);
  });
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

  it.each([
    ['not json', 'not json'],
    ['0 bytes', ''],
    ['an array', `[${cText('sch_a')}]`],
    ['no schemaId', '{"formatVersion":1,"edges":{}}'],
    ['schemaId is 5', cText(5)],
    ['schemaId is empty', cText('')],
    ['schemaId with U+FFFD', cText('sch_\uFFFD')],
    ['sch_gone', ORPHAN],
    ['SCH_A', cText('SCH_A')],
  ])('S-22 an unknown or a gone owner does not keep the file: %s', async (_label, content) => {
    const w = await world(kind, [A, B], { 'b.contracts.json': content });
    await w.drop('sch_b');
    expect(await w.names()).toEqual(['a.json']);
  });

  it('S-23 the file two entries share stays with the other one, unread', async () => {
    const w = await world(kind, [B, ['sch_c', 'schemas/b']], { 'b.contracts.json': ORPHAN });
    const other = await w.st.inner.readText(w.path('b'));
    await w.drop('sch_b');
    await w.expectWhole('b.contracts.json', ORPHAN);
    await w.expectWhole('b', other);
    expect(w.readsOf('b.contracts.json')).toBe(0);
  });

  it('S-24 the only contracts of A under the name of B live as long as A', async () => {
    const text = cText('sch_a');
    const w = await world(kind, [A, B], { 'b.contracts.json': text });
    await w.drop('sch_b');
    expect(await w.ids()).toEqual(['sch_a']);
    await w.expectGone('b.json');
    await w.expectWhole('b.contracts.json', text);
    expect(w.readsOf('b.contracts.json')).toBe(1);
    for (let i = 0; i < 2; i += 1) {
      await w.open();
      await w.expectWhole('b.contracts.json', text);
    }
    await w.drop('sch_a');
    await w.open();
    expect(await w.names()).toEqual([]);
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

  it.each([
    ['sch_b', false],
    ['sch_a', true],
  ])(
    'S-27 the file is not read at the deletion: it stays until the open (%s)',
    async (id, kept) => {
      const w = await world(kind, [A, B], { 'b.contracts.json': cText(id) });
      w.st.failOn('readBytes', w.path('b.contracts.json'));
      await w.drop('sch_b');
      expect(await w.ids()).toEqual(['sch_a']);
      await w.expectGone('b.json');
      await w.expectWhole('b.contracts.json', cText(id));
      await w.open();
      if (kept) await w.expectWhole('b.contracts.json', cText(id));
      else await w.expectGone('b.contracts.json');
    },
  );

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

describe.each(KINDS)('[%s] project.json changes while the open reads: FR-13, FR-14', (kind) => {
  const TWO = { 'orders.contracts.json': ORPHAN, 'zz.contracts.json': ORPHAN };

  it('S-29 a new schema took the name of the orphan: its contracts stay byte for byte', async () => {
    const w = await world(kind, [A], TWO);
    let written: Uint8Array = new Uint8Array();
    await openWhile(w, 'zz.contracts.json', 'orders.contracts.json', async () => {
      await w.st.inner.remove(w.path('orders.contracts.json'));
      const made = ok(await createSchema(w.st, await w.inMemory(), 'Orders', at));
      const id = made.schema.id;
      expect(made.project.manifest.schemas.at(-1)!.file).toBe('schemas/orders.json');
      const doc = {
        formatVersion: 1,
        schemaId: id,
        edges: { e_1: [{ id: 'c_1', form: 'generic' }] },
      };
      ok(await saveContracts(w.st, made.project, id, doc as never, { kind: 'absent' }, at));
      written = await w.st.inner.readBytes(w.path('orders.contracts.json'));
    });
    expect(written.length).toBeGreaterThan(0);
    await w.expectWhole('orders.contracts.json', written);
    await w.expectGone('zz.contracts.json');
    // the order that makes the race: orders read, zz parked, contracts written, project.json read again, zz removed
    const calls = w.calls();
    const steps = [
      calls.indexOf('readBytes schemas/orders.contracts.json'),
      calls.indexOf('readBytes schemas/zz.contracts.json'),
      calls.indexOf('writeText schemas/orders.contracts.json'),
      calls.lastIndexOf('readText project.json'),
      calls.indexOf('remove schemas/zz.contracts.json'),
    ];
    expect(steps.every((step) => step >= 0)).toBe(true);
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
  });

  it('S-30 the schema of the file has appeared in project.json', async () => {
    const text = cText('sch_new');
    const w = await world(kind, [A], { 'old.contracts.json': text, 'zz.contracts.json': ORPHAN });
    await openWhile(w, 'zz.contracts.json', 'old.contracts.json', () =>
      w.writeEntries([A, ['sch_new', 'schemas/new.json']]),
    );
    await w.expectWhole('old.contracts.json', text);
    await w.expectGone('zz.contracts.json');
  });

  it.each(['schemas/orders', 'schemas/Orders.json', 'schemas/orders.contracts.json'])(
    'S-31 a new entry of the file %s holds the name',
    async (file) => {
      const w = await world(kind, [A], TWO);
      await openWhile(w, 'zz.contracts.json', 'orders.contracts.json', () =>
        w.writeEntries([A, ['sch_new', file]]),
      );
      await w.expectWhole('orders.contracts.json', ORPHAN);
      await w.expectGone('zz.contracts.json');
    },
  );

  it('S-32 the second read adds no file to the removal', async () => {
    const w = await world(kind, [A], {
      'x.contracts.json': cText('sch_a'),
      'zz.contracts.json': ORPHAN,
    });
    await openWhile(w, 'zz.contracts.json', 'x.contracts.json', () => w.writeEntries([]));
    await w.expectWhole('x.contracts.json', cText('sch_a'));
    await w.expectGone('zz.contracts.json');
    await w.st.inner.remove(w.path('a.json'));
    await w.open();
    await w.expectGone('x.contracts.json');
  });

  const SPOILED: [string, (w: World, text: string) => Promise<void>][] = [
    ['fails with io', async () => {}],
    ['is not JSON', (w) => w.st.inner.writeText(w.manifest, 'not json')],
    [
      'is of a newer format',
      (w, text) =>
        w.st.inner.writeText(
          w.manifest,
          JSON.stringify({ ...JSON.parse(text), formatVersion: 99 }),
        ),
    ],
    ['has two entries of one id', (w) => w.writeEntries([A, ['sch_a', 'schemas/b.json']])],
    ['is gone (S-34)', (w) => w.st.inner.remove(w.manifest)],
  ];
  it.each(SPOILED)('S-33 the second project.json %s: nothing is removed', async (label, spoil) => {
    const w = await world(kind, [A], TWO);
    const text = await w.st.inner.readText(w.manifest);
    const first = (await w.inMemory()).manifest;
    let reads = 0;
    const second = (path: string): boolean => path === w.manifest && (reads += 1) === 2;
    if (label === 'fails with io') w.st.failOn('readText', second);
    const held = label === 'fails with io' ? undefined : w.st.hold('readText', second);
    const opening = openProject(w.st, w.dir);
    if (held !== undefined) {
      await Promise.race([held.reached, opening]);
      await spoil(w, text);
      held.release();
    }
    const opened = ok(await opening);
    await w.expectWhole('orders.contracts.json', ORPHAN);
    await w.expectWhole('zz.contracts.json', ORPHAN);
    expect(opened.manifest).toEqual(first);
    expect(w.removals()).toEqual([]);
    expect(reads).toBe(2);
    expect(await w.st.inner.exists(w.manifest)).toBe(label !== 'is gone (S-34)');
    await w.st.inner.writeText(w.manifest, text);
    await w.open();
    expect(await w.names()).toEqual(['a.json']);
  });

  it('S-13, FR-11 a candidate that is gone by its read is not removed and is no error', async () => {
    const w = await world(kind, [A], TWO);
    await openWhile(w, 'zz.contracts.json', 'orders.contracts.json', () =>
      w.st.inner.remove(w.path('zz.contracts.json')),
    );
    expect(w.removals()).toEqual(['remove schemas/orders.contracts.json']);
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
  it.each(WHERE)('open: the owner is the %s of four schemas (FR-1)', async (_label, i) => {
    const text = cText(MANY[i]![0]);
    const w = await world(kind, MANY, { 'x.contracts.json': text, 'gone.contracts.json': ORPHAN });
    await w.open();
    await w.expectWhole('x.contracts.json', text);
    await w.expectGone('gone.contracts.json');
  });

  it.each(WHERE)(
    'open: the owner has become the %s of the fresh project.json (FR-13)',
    async (_label, i) => {
      const text = cText('sch_new');
      const w = await world(kind, MANY.slice(0, 3), {
        'old.contracts.json': text,
        'zz.contracts.json': ORPHAN,
      });
      const fresh = [...MANY.slice(0, 3)];
      fresh.splice(i, 0, ['sch_new', 'schemas/new.json']);
      await openWhile(w, 'zz.contracts.json', 'old.contracts.json', () => w.writeEntries(fresh));
      await w.expectWhole('old.contracts.json', text);
      await w.expectGone('zz.contracts.json');
    },
  );

  it.each(WHERE)(
    'open: the %s of the fresh project.json holds the name (FR-13)',
    async (_label, i) => {
      const files = { 'orders.contracts.json': ORPHAN, 'zz.contracts.json': ORPHAN };
      const w = await world(kind, MANY.slice(0, 3), files);
      const fresh = [...MANY.slice(0, 3)];
      fresh.splice(i, 0, ['sch_new', 'schemas/orders.json']);
      await openWhile(w, 'zz.contracts.json', 'orders.contracts.json', () => w.writeEntries(fresh));
      await w.expectWhole('orders.contracts.json', ORPHAN);
      await w.expectGone('zz.contracts.json');
    },
  );

  it('open: every file of the removal is judged again, whichever it is in the row (FR-13)', async () => {
    const names = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'];
    const files = Object.fromEntries(
      names.map((n) => [
        `${n}.contracts.json`,
        n === 'c4' ? cText('sch_new', n) : cText('sch_gone', n),
      ]),
    );
    const w = await world(kind, [A], files);
    // the names c1, c3 and c6 (the first, a middle one, the last) are taken, c4 gets a live owner
    await openWhile(w, 'c6.contracts.json', 'c1.contracts.json', () =>
      w.writeEntries([
        A,
        ['sch_1', 'schemas/c1.json'],
        ['sch_3', 'schemas/c3.json'],
        ['sch_6', 'schemas/c6.json'],
        ['sch_new', 'schemas/new.json'],
      ]),
    );
    const kept = ['c1', 'c3', 'c4', 'c6'].map((n) => `${n}.contracts.json`);
    expect(await w.names()).toEqual(['a.json', ...kept]);
    for (const name of kept) await w.expectWhole(name, files[name]!);
  });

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

  it.each(WHERE)(
    'the %s of four schemas holds the name: open and deleteSchema (FR-5, FR-8)',
    async (_label, i) => {
      const name = MANY[i]![1].slice('schemas/'.length, -'.json'.length);
      const w = await world(kind, [['sch_x', `schemas/${name}`], ...MANY], {
        [`${name}.contracts.json`]: ORPHAN,
      });
      await w.drop('sch_x');
      await w.expectWhole(`${name}.contracts.json`, ORPHAN);
      await w.open();
      await w.expectWhole(`${name}.contracts.json`, ORPHAN);
      expect(w.readsOf(`${name}.contracts.json`)).toBe(0);
    },
  );

  // the other two storages of this file have no `fileId` to ask
  const withIds = kind === 'disk' || kind === 'memory, an id for every file';
  it.each(withIds ? WHERE : [])(
    'one file with the contracts file of the %s of four schemas: open and deleteSchema',
    async (_label, i) => {
      const own = `${MANY[i]![0].slice('sch_'.length)}.contracts.json`;
      const w = await world(kind, [B, ...MANY], { [own]: ORPHAN });
      for (const alias of ['b.contracts.json', 'x.contracts.json'])
        if (kind === 'disk') await fs.link(w.path(own), w.path(alias));
        else {
          await w.put(alias, ORPHAN);
          (w.st.inner as MemoryWithIds).sameAs.set(w.path(alias), w.path(own));
        }
      await w.drop('sch_b');
      await w.open();
      for (const name of [own, 'b.contracts.json', 'x.contracts.json'])
        await w.expectWhole(name, ORPHAN);
    },
  );

  it('deleteSchema: several files of one owner stay together, those of the deleted one go together', async () => {
    const live = Object.fromEntries(
      ['b', 'old', 'old-2', 'old-3'].map((n) => [`${n}.contracts.json`, cText('sch_two', n)]),
    );
    const own = Object.fromEntries(
      ['m1', 'm2', 'm3'].map((n) => [`${n}.contracts.json`, cText('sch_b', n)]),
    );
    const w = await world(kind, [B, ...MANY], { ...live, ...own });
    await w.drop('sch_b');
    for (const [name, text] of Object.entries({ ...live, ...own })) await w.expectWhole(name, text);
    await w.open();
    for (const [name, text] of Object.entries(live)) await w.expectWhole(name, text);
    for (const name of Object.keys(own)) await w.expectGone(name);
  });

  it('open: a folder of 300 contracts files, two reads and two removals fail (FR-6)', async () => {
    const files: Record<string, string> = {};
    // by turns: an orphan, the contracts of a live schema, a file that does not say whose it is
    for (let i = 0; i < 300; i += 1) {
      const name = `f${String(i).padStart(3, '0')}.contracts.json`;
      files[name] = [ORPHAN, cText(MANY[i % 4]![0], name), 'not json'][i % 3]!;
    }
    const w = await world(kind, MANY, files);
    const failing = ['f003', 'f150', 'f006', 'f297'].map((n) => `${n}.contracts.json`);
    for (const name of failing.slice(0, 2)) w.st.failOn('readBytes', w.path(name));
    for (const name of failing.slice(2)) w.st.failOn('remove', w.path(name));
    const schemas = MANY.map(([, file]) => file.slice('schemas/'.length));
    const kept = Object.keys(files).filter((_, i) => i % 3 !== 0);
    await w.open();
    expect(await w.names()).toEqual([...schemas, ...kept, ...failing].sort());
    expect(w.calls().filter((c) => c.startsWith('readBytes'))).toHaveLength(300);
    expect(w.calls().filter((c) => c === 'readText project.json')).toHaveLength(2);
    await w.open();
    expect(await w.names()).toEqual([...schemas, ...kept].sort());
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
  it.each(LONG)(
    'a file of more than 1 MB, schemaId is %s: open and deleteSchema',
    async (_label, make) => {
      const [live, dead] = [make('sch_two'), make('sch_gone')];
      expect(utf8(live).length).toBeGreaterThan(2 ** 20);
      const w = await world(kind, [B, ...MANY], {
        'b.contracts.json': live,
        'live.contracts.json': live,
        'dead.contracts.json': dead,
      });
      await w.drop('sch_b');
      await w.expectWhole('b.contracts.json', live);
      await w.open();
      await w.expectWhole('b.contracts.json', live);
      await w.expectWhole('live.contracts.json', live);
      await w.expectGone('dead.contracts.json');
    },
  );

  it('a long id that differs in its last sign only is another id: open and deleteSchema', async () => {
    const id = `sch_${'x'.repeat(2000)}`;
    const w = await world(kind, [[`${id}1`, 'schemas/a.json'], B], {
      'b.contracts.json': cText(`${id}2`),
      'dead.contracts.json': cText(`${id}2`),
      'live.contracts.json': cText(`${id}1`),
    });
    await w.drop('sch_b');
    await w.open();
    expect(await w.names()).toEqual(['a.json', 'live.contracts.json']);
  });
});
