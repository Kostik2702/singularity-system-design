// @vitest-environment node
// SSD-777 (tester, T-full): deleting a schema removes only what is its own. Whose a file is, is said by `id` and
// `schemaId` inside it, not by its name. The scenarios S-1 ... S-19 of the ticket, plus the cases of AC-10, a deleted
// schema whose id holds U+FFFD, the last schema of a project and calls that follow each other without waiting. Files are
// written and read past the scripted layer; the expectations come from the ticket, never from the code under test.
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
  loadContracts,
  loadSchema,
  openProject,
  saveSchema,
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

function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  }

  return r.value;
}

type Content = string | Uint8Array;
const bytesOf = (content: Content): Uint8Array =>
  typeof content === 'string' ? new TextEncoder().encode(content) : content;
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/** A whole schema of two nodes and an edge, as a file; `more` replaces or adds keys of the top level. */
const schemaDoc = (id: unknown, more: object = {}) => ({
  formatVersion: 1,
  id,
  kind: 'architecture',
  name: `Schema ${String(id)}`,
  nodes: [
    { id: 'n_1', type: 'service', name: `Orders of ${String(id)}` },
    { id: 'n_2', type: 'service', name: 'Billing' },
  ],
  edges: [{ id: 'e_1', type: 'sync', from: { node: 'n_1' }, to: { node: 'n_2' } }],
  layout: {
    nodes: { n_1: { x: 40, y: 80 }, n_2: { x: 400, y: 120 } },
    edges: { e_1: { waypoints: [{ x: 220, y: 80 }] } },
  },
  ...more,
});
const S = (id: unknown, more: object = {}): string =>
  `${JSON.stringify(schemaDoc(id, more), null, 2)}\n`;
const contractsDoc = (schemaId: unknown) => ({
  formatVersion: 1,
  schemaId,
  edges: {
    e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: `/of/${String(schemaId)}` }],
  },
});
/** The contracts of a schema, as a file. */
const C = (schemaId: unknown): string => `${JSON.stringify(contractsDoc(schemaId), null, 2)}\n`;
const NOT_JSON =
  '<<<<<<< HEAD\n{ "id": "sch_b", "schemaId": "sch_b" }\n=======\n{ "id": "sch_b" }\n>>>>>>> main\n';

/** The scripted storage that also hands on `fileId`, where the inner storage has one. */
class Watched extends ScriptedStorage {
  fileId?: (path: string) => Promise<string | null>;
  constructor(inner: StorageAdapter) {
    super(inner);

    if (inner.fileId !== undefined) {
      this.fileId = (path) => inner.fileId!(path);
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
const D: Entry = ['sch_d', 'schemas/d.json'];
const AJ = 'a.json';
const AC = 'a.contracts.json';

type Files = Record<string, Content>;
/** B on its own places. */
const OWN_B: Files = { 'b.json': S('sch_b'), 'b.contracts.json': C('sch_b') };
/** The schema files of A and B are swapped, the contracts files are where they belong. */
const SWAPPED: Files = {
  [AJ]: S('sch_b'),
  [AC]: C('sch_a'),
  'b.json': S('sch_a'),
  'b.contracts.json': C('sch_b'),
};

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
  put(name: string, content: Content): Promise<void> {
    return this.st.inner.writeBytes(this.path(name), bytesOf(content));
  }
  async names(): Promise<string[]> {
    return (await this.st.inner.list(this.st.join(this.dir, 'schemas'))).map((e) => e.name).sort();
  }
  /** `schemas/` holds exactly these files, byte for byte. */
  async expectOnly(files: Files): Promise<void> {
    expect(await this.names()).toEqual(Object.keys(files).sort());

    for (const [name, content] of Object.entries(files)) {
      expect(hex(await this.st.inner.readBytes(this.path(name))), name).toBe(hex(bytesOf(content)));
    }
  }
  async raw(): Promise<{ schemas: { id: string; file: string }[] }> {
    return JSON.parse(await this.st.inner.readText(this.manifest));
  }
  async entries(): Promise<Entry[]> {
    return (await this.raw()).schemas.map((e) => [e.id, e.file] as const);
  }
  /** project.json written past the application, as another program would. */
  async writeEntries(entries: readonly Entry[]): Promise<void> {
    const m = await this.raw();

    m.schemas = entries.map(([id, file]) => ({ id, file, name: `Schema ${id}` }));
    await this.st.inner.writeText(this.manifest, JSON.stringify(m, null, 2));
  }
  /** The project as `project.json` has it now, read without the application. */
  async inMemory(): Promise<Project> {
    return { dir: this.dir, manifest: (await this.raw()) as never };
  }
  async open(): Promise<Project> {
    return ok(await openProject(this.st, this.dir));
  }
  /** Deletes the schema and checks that it is gone from `project.json`. */
  async drop(id = 'sch_a', project?: Project): Promise<Project> {
    const done = ok(
      await deleteSchema({ adapter: this.st, project: project ?? (await this.inMemory()) }, id, at),
    );

    expect((await this.entries()).map(([entry]) => entry)).not.toContain(id);
    expect(done.manifest.schemas.map((e) => e.id)).not.toContain(id);

    return done;
  }
  /** The calls since the world was made, as `op path`, the project folder cut off. */
  calls(): string[] {
    return this.st.log.map((c) => `${c.op} ${c.path.slice(this.dir.length + 1)}`.trim());
  }
  readsOf(file: string): number {
    return this.calls().filter((c) => /^read/.test(c) && c.endsWith(` ${file}`)).length;
  }
  touching(name: string): string[] {
    return this.calls().filter((c) => c.endsWith(` schemas/${name}`));
  }
}

/** A project with `entries` and exactly `files` in `schemas/`. */
async function world(kind: Kind, entries: readonly Entry[], files: Files): Promise<World> {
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
  await inner.mkdir(w.st.join(dir, 'schemas'));

  for (const [name, content] of Object.entries(files)) {
    await w.put(name, content);
  }

  await w.expectOnly(files);
  w.st.log.length = 0;

  return w;
}

const pick = (files: Files, names: readonly string[]): Files =>
  Object.fromEntries(names.map((name) => [name, files[name]!]));

describe.each(KINDS)('[%s] what is deleted and what stays', (kind) => {
  it('S-1 the files of A and B are swapped: B under the name of A lives, also after a reopen', async () => {
    const w = await world(kind, [A, B], SWAPPED);

    await w.drop();
    expect(await w.entries()).toEqual([B]);
    const left = pick(SWAPPED, [AJ, 'b.json', 'b.contracts.json']);

    await w.expectOnly(left);
    await w.open();
    expect(await w.entries()).toEqual([B]);
    await w.expectOnly(left);
  });

  it('S-3 an ordinary deletion removes the two files of the schema and nothing else', async () => {
    const bak = 'a.contracts.20261224T102030Z.bak.json';
    const files = { ...OWN_B, [AJ]: S('sch_a'), [AC]: C('sch_a'), [bak]: C('sch_a') };
    const w = await world(kind, [A, B], files);

    await w.drop();
    expect(await w.entries()).toEqual([B]);
    await w.expectOnly({ ...OWN_B, [bak]: C('sch_a') });
  });

  it.each<[string, Content, boolean]>([
    ['contracts of A', C('sch_a'), false],
    ['not JSON', NOT_JSON, false],
    ['contracts of B', C('sch_b'), true],
  ])('S-10 the read of a.json fails, next to it %s', async (_label, contracts, kept) => {
    const files = { ...OWN_B, [AJ]: S('sch_a'), [AC]: contracts };
    const w = await world(kind, [A, B], files);

    w.st.failOn('readBytes', { match: w.path(AJ), times: Infinity });
    w.st.failOn('readText', { match: w.path(AJ), times: Infinity });
    await w.drop();
    const left = kept ? files : pick(files, [AJ, ...Object.keys(OWN_B)]);

    await w.expectOnly(left);
    w.st.clearFailures();
    await w.open();
    await w.expectOnly(left);
  });

  it.each<[string, Content, boolean]>([
    ['contracts of A', C('sch_a'), false],
    ['contracts of B', C('sch_b'), true],
  ])('S-10 a folder in the place of a.json, next to it %s', async (_label, contracts, kept) => {
    const w = await world(kind, [A, B], { ...OWN_B, [AC]: contracts });

    await w.st.inner.mkdir(w.path(AJ));
    const inside = w.st.join(w.path(AJ), 'keep.txt');

    await w.st.inner.writeText(inside, 'keep');
    await w.drop();

    for (let i = 0; i < 2; i += 1) {
      expect(await w.names()).toEqual([AJ, ...(kept ? [AC] : []), ...Object.keys(OWN_B)].sort());
      expect(await w.st.inner.readText(inside)).toBe('keep');

      if (kept) {
        expect(await w.st.inner.readText(w.path(AC))).toBe(contracts);
      }

      await w.open();
    }
  });
});

describe('the pair under the name of the deleted schema', () => {
  // the third column: which of the two files stay
  type Row = [schema: Content | null, contracts: Content | null, left: string[]];
  const pair = async ([schema, contracts, left]: Row, unread: string[] = []) => {
    const files: Files = { ...OWN_B, 'd.json': S('sch_d'), 'd.contracts.json': C('sch_d') };

    if (schema !== null) {
      files[AJ] = schema;
    }

    if (contracts !== null) {
      files[AC] = contracts;
    }

    const w = await world('memory', [A, B, D], files);

    for (const name of unread) {
      w.st.failOn('readBytes', { match: w.path(name), times: Infinity });
    }

    await w.drop();
    expect(await w.entries()).toEqual([B, D]);
    const expected = pick(
      files,
      Object.keys(files).filter((name) => !name.startsWith('a.') || left.includes(name)),
    );

    await w.expectOnly(expected);

    return { w, expected };
  };

  it.each<[string, ...Row]>([
    ['schema B | contracts B', S('sch_b'), C('sch_b'), [AJ, AC]],
    ['schema B | contracts D', S('sch_b'), C('sch_d'), [AJ, AC]],
    ['schema B | contracts A', S('sch_b'), C('sch_a'), [AJ]],
    ['schema B | contracts sch_gone', S('sch_b'), C('sch_gone'), [AJ, AC]],
    ['schema B | not JSON', S('sch_b'), NOT_JSON, [AJ, AC]],
    ['schema B | schemaId with U+FFFD', S('sch_b'), C('sch_\uFFFD'), [AJ, AC]],
    ['schema B | no file', S('sch_b'), null, [AJ]],
    ['not JSON | contracts B', NOT_JSON, C('sch_b'), [AJ, AC]],
    ['JSON without id | contracts B', S(undefined), C('sch_b'), [AJ, AC]],
    ['id with U+FFFD | contracts B', S('sch_\uFFFD'), C('sch_b'), [AJ, AC]],
  ])('S-4 the schema file stays: %s', async (_label, ...row) => {
    const { w, expected } = await pair(row);

    await w.open();
    await w.expectOnly(expected);
  });

  it('S-4 the schema file stays: schema B | contracts A that cannot be read', async () => {
    const { w, expected } = await pair([S('sch_b'), C('sch_a'), [AJ, AC]], [AC]);

    w.st.clearFailures();
    await w.open();
    await w.expectOnly(expected);
  });

  it.each<[string, ...Row]>([
    ['schema A | contracts B', S('sch_a'), C('sch_b'), [AC]],
    ['schema A | not JSON', S('sch_a'), NOT_JSON, []],
    ['schema A | contracts sch_gone', S('sch_a'), C('sch_gone'), [AC]],
    ['schema A | no file', S('sch_a'), null, []],
    ['schema sch_gone | contracts B', S('sch_gone'), C('sch_b'), [AC]],
    ['schema sch_gone | contracts A', S('sch_gone'), C('sch_a'), []],
    ['schema sch_gone | not JSON', S('sch_gone'), NOT_JSON, []],
    ['not JSON | contracts A', NOT_JSON, C('sch_a'), []],
    ['not JSON | contracts sch_gone', NOT_JSON, C('sch_gone'), [AC]],
    ['not JSON | not JSON', NOT_JSON, NOT_JSON, []],
    ['no file | contracts B', null, C('sch_b'), [AC]],
    ['no file | not JSON', null, NOT_JSON, []],
    ['contracts A | schema A', C('sch_a'), S('sch_a'), []],
    // AC-10: the owner is known by the key of the other kind
    ['AC-10 contracts A | contracts B', C('sch_a'), C('sch_b'), [AC]],
    ['AC-10 schema B | schema A', S('sch_b'), S('sch_a'), [AJ]],
  ])(
    'S-5 only what is of a live schema and the contracts of another one stay: %s',
    async (_label, ...row) => {
      await pair(row);
    },
  );

  it.each<[string, Content]>([
    ['schema A', S('sch_a')],
    ['not JSON', NOT_JSON],
  ])('S-5 the contracts file cannot be read and stays, next to it %s', async (_label, schema) => {
    await pair([schema, C('sch_a'), [AC]], [AC]);
  });

  it.each<[string, Content, string[]]>([
    ['the schema of the deleted one | contracts B', S('sch_\uFFFD'), [AC]],
    ['schema B | contracts of the deleted one', S('sch_b'), [AJ]],
    [
      'id of the deleted one and schemaId of B | contracts of the deleted one',
      S('sch_\uFFFD', { schemaId: 'sch_b' }),
      [AJ],
    ],
    // another id with U+FFFD is still no owner: the pair rule keeps both
    ['another id with U+FFFD | contracts B', S('x_\uFFFD'), [AJ, AC]],
  ])('the id of the deleted schema holds U+FFFD: %s', async (label, schema, left) => {
    const contracts = label.endsWith('contracts B') ? C('sch_b') : C('sch_\uFFFD');
    const files = { ...OWN_B, [AJ]: schema, [AC]: contracts };
    const w = await world('memory', [['sch_\uFFFD', 'schemas/a.json'], B], files);

    await w.drop('sch_\uFFFD');
    await w.expectOnly(pick(files, [...left, ...Object.keys(OWN_B)]));
  });
});

const concat = (...parts: (string | number[])[]): Uint8Array =>
  Buffer.concat(parts.map((p) => (typeof p === 'string' ? bytesOf(p) : Buffer.from(p))));

describe.each<Kind>(['memory', 'tauri adapter', 'disk'])(
  '[%s] S-6 a live owner is seen',
  (kind) => {
    const big = (): string => {
      const doc = { note: 'x'.repeat(14 * 1024 * 1024), id: 'sch_b' };

      return JSON.stringify(doc);
    };

    it.each<[string, () => Content, string]>([
      ['formatVersion 99', () => S('sch_b', { formatVersion: 99 }), 'sch_b'],
      ['only the key id', () => '{"id":"sch_b"}', 'sch_b'],
      ['14 MB, id is the last key', big, 'sch_b'],
      ['a BOM', () => concat([0xef, 0xbb, 0xbf], S('sch_b')), 'sch_b'],
      [
        'bytes that are not UTF-8 in the name of a node',
        () => concat('{"id":"sch_b","nodes":[{"id":"n_1","name":"', [0xff, 0xc3, 0x28], '"}]}'),
        'sch_b',
      ],
      ['id twice, the last is of B', () => '{"id":"sch_a","nodes":[],"id":"sch_b"}', 'sch_b'],
      ['a node has the id sch_a', () => S('sch_b', { nodes: [{ id: 'sch_a' }] }), 'sch_b'],
      ['U+FFFD in the id of B itself', () => S('sch_\uFFFD'), 'sch_\uFFFD'],
    ])('%s', async (_label, make, liveId) => {
      const content = make();
      const files = { [AJ]: content, [AC]: C('sch_a'), 'b.json': S('sch_a') };
      const w = await world(kind, [A, [liveId, 'schemas/b.json']], files);

      await w.drop();
      await w.expectOnly(pick(files, [AJ, 'b.json']));
    });
  },
);

describe('S-7 a file without a live owner goes with the schema', () => {
  it.each<[string, Content]>([
    ['schema A, formatVersion 99', S('sch_a', { formatVersion: 99 })],
    ['schema A, a node has the id sch_b', S('sch_a', { nodes: [{ id: 'sch_b' }] })],
    ['id twice, the last is of A', '{"id":"sch_b","nodes":[],"id":"sch_a"}'],
    ['not JSON', NOT_JSON],
    ['0 bytes', ''],
    ['null', 'null'],
    ['an array', '[{"id":"sch_b"}]'],
    ['no id, a node has the id sch_b', S(undefined, { nodes: [{ id: 'sch_b' }] })],
    ['id is a number', S(5)],
    ['id is an array', S(['sch_b'])],
    ['id is empty', S('')],
    ['id with a byte that is not UTF-8', concat('{"id":"sch_', [0xff], '"}')],
    ['SCH_B', S('SCH_B')],
    ['sch_b and a space', S('sch_b ')],
    ['constructor', S('constructor')],
    ['__proto__', S('__proto__')],
    ['sch_gone', S('sch_gone')],
  ])('%s', async (_label, content) => {
    const w = await world('memory', [A, B], { ...OWN_B, [AJ]: content, [AC]: C('sch_a') });

    await w.drop();
    expect(await w.entries()).toEqual([B]);
    await w.expectOnly(OWN_B);
  });
});

describe('S-8 a live schema is every one project.json has after the deletion', () => {
  const many = (first: boolean): Entry[] => {
    const rest = Array.from({ length: 198 }, (_, i): Entry => [`sch_${i}`, `schemas/s${i}.json`]);

    return first ? [B, ...rest, A] : [A, ...rest, B];
  };

  const B_FILES = [AJ, 'b.json', 'b.contracts.json'];

  // `entryB`: what project.json has for B afterwards; `left`: the files that stay
  type Row = [string, Entry[], (w: World) => Promise<void>, Entry | null, string[]];
  it.each<Row>([
    ['only project.json on disk has B', [A], (w) => w.writeEntries([A, B]), B, B_FILES],
    // SSD-789 (FR-8): in b.json there is the id of A, so the lost entry of B is not written; the window still has B
    ['only the project in memory has B', [A, B], (w) => w.writeEntries([A]), null, B_FILES],
    ['project.json is gone', [A, B], (w) => w.st.inner.remove(w.manifest), B, B_FILES],
    [
      // SSD-789 (FR-9): the files to remove are those of the path on disk, where each file is with its own schema
      'the paths are swapped in project.json, not in memory',
      [A, B],
      (w) =>
        w.writeEntries([
          [A[0], B[1]],
          [B[0], A[1]],
        ]),
      ['sch_b', 'schemas/a.json'],
      [AJ, AC, 'b.contracts.json'],
    ],
    ['200 schemas, B is the first', many(true), async () => {}, B, B_FILES],
    ['200 schemas, B is the last', many(false), async () => {}, B, B_FILES],
  ])('%s', async (_label, inMemory, onDisk, entryB, left) => {
    const w = await world('memory', inMemory, SWAPPED);
    const project = await w.inMemory();

    await onDisk(w);
    const done = await w.drop('sch_a', project);
    const entries = await w.entries();

    expect(entries.filter(([id]) => id === 'sch_b')).toEqual(entryB === null ? [] : [entryB]);
    expect(done.manifest.schemas.map((e) => e.id)).toContain('sch_b');
    expect(entries).toHaveLength(entryB === null ? 0 : Math.max(inMemory.length - 1, 1));
    await w.expectOnly(pick(SWAPPED, left));
  });
});

describe('S-9 the id of a live schema keeps the file, whichever key holds it', () => {
  const X = 'x.contracts.json';

  it.each<[string, string, object]>([
    [AJ, AJ, { schemaId: 'sch_b' }],
    [AJ, AJ, { id: 'sch_a', schemaId: 'sch_b' }],
    [AJ, AJ, { id: 'sch_gone', schemaId: 'sch_b' }],
    [AJ, AJ, { id: 'sch_b', schemaId: 'sch_a' }],
    [AJ, AC, { id: 'sch_b' }],
    [AJ, AC, { schemaId: 'sch_a', id: 'sch_b' }],
    [AJ, AC, { schemaId: 'sch_gone', id: 'sch_b' }],
    [X, X, { schemaId: 'sch_b' }],
  ])('the entry has %s, in %s there is %j', async (schemaFile, where, keys) => {
    const contractsFile = schemaFile === X ? 'x.contracts.contracts.json' : AC;
    const text = JSON.stringify({ formatVersion: 1, ...keys });
    const files: Files = {
      ...OWN_B,
      [schemaFile]: where === schemaFile ? text : S('sch_a'),
      [contractsFile]: where === contractsFile ? text : C('sch_a'),
    };
    const w = await world('memory', [['sch_a', `schemas/${schemaFile}`], B], files);

    await w.drop();
    await w.expectOnly(pick(files, [where, ...Object.keys(OWN_B)]));
  });
});

describe('S-11 a path a live schema holds is neither read nor removed', () => {
  const gone = { [AJ]: S('sch_a') };
  const untouched = async (w: World): Promise<void> => {
    expect(await w.st.inner.readText(w.path(AJ))).toBe(gone[AJ]);
    expect(w.touching(AJ)).toEqual([]);
  };

  it('project.json on disk has D with this file instead of A', async () => {
    const w = await world('memory', [A, B], { ...OWN_B, ...gone });
    const project = await w.inMemory();

    await w.writeEntries([['sch_d', 'schemas/a.json'], B]);
    await w.drop('sch_a', project);
    expect(await w.entries()).toContainEqual(['sch_d', 'schemas/a.json']);
    await untouched(w);
  });

  it('the file of B is schemas/A.json', async () => {
    const files = { ...gone, 'A.json': S('sch_b') };
    const w = await world('memory', [A, ['sch_b', 'schemas/A.json']], files);

    await w.drop();
    await untouched(w);
    await w.expectOnly(files);
  });

  it('a.json and b.json have one fileId', async () => {
    // both are schemas of A: only the fileId keeps a.json
    const files = { ...gone, 'b.json': S('sch_a') };
    const w = await world('memory, an id for every file', [A, B], files);

    (w.st.inner as MemoryWithIds).sameAs.set(w.path(AJ), w.path('b.json'));
    await w.drop();
    await untouched(w);
  });

  it('on a disk b.json is a hard link of a.json', async () => {
    const w = await world('disk', [A, B], gone);

    await fs.link(w.path(AJ), w.path('b.json'));
    await w.drop();
    await untouched(w);
    await w.expectOnly({ ...gone, 'b.json': gone[AJ]! });
  });
});

describe('project.json, failures and repeats', () => {
  it.each<[string, string, (w: World) => Promise<void>]>([
    ['the write fails', 'io', async (w) => w.st.failOn('writeText', { match: w.manifest })],
    ['not JSON', 'manifest_unreadable', (w) => w.st.inner.writeText(w.manifest, NOT_JSON)],
    [
      'formatVersion 2',
      'manifest_unreadable',
      async (w) => {
        const m = JSON.stringify({ ...(await w.raw()), formatVersion: 2 });

        await w.st.inner.writeText(w.manifest, m);
      },
    ],
    [
      'the read fails',
      'manifest_unreadable',
      async (w) => w.st.failOn('readText', { match: w.manifest }),
    ],
  ])('S-12 %s: the answer is %s, no file of the pair is touched', async (_label, code, spoil) => {
    const w = await world('memory', [A, B], SWAPPED);
    const project = await w.inMemory();

    await spoil(w);
    const before = await w.st.inner.readText(w.manifest);

    expect(await deleteSchema({ adapter: w.st, project }, 'sch_a', at)).toMatchObject({
      ok: false,
      error: { code },
    });
    expect(w.calls().filter((c) => c.includes('schemas/'))).toEqual([]);
    expect(await w.st.inner.readText(w.manifest)).toBe(before);
    await w.expectOnly(SWAPPED);
  });

  it('S-13 a repeat after a refused project.json spares the live schema too', async () => {
    const w = await world('memory', [A, B], SWAPPED);
    const project = await w.inMemory();

    w.st.failOn('writeText', { match: w.manifest });
    expect((await deleteSchema({ adapter: w.st, project }, 'sch_a', at)).ok).toBe(false);
    await w.drop('sch_a', project);
    await w.expectOnly(pick(SWAPPED, [AJ, 'b.json', 'b.contracts.json']));
  });

  it.each<[string, string[], string[]]>([
    ['a.json', [AJ], [AJ]],
    ['a.contracts.json', [AC], [AC]],
    ['both files', [AJ, AC], [AJ, AC]],
  ])('S-14 the removal of %s fails: the schema is deleted all the same', async (_l, now, later) => {
    const files = { ...OWN_B, [AJ]: S('sch_a'), [AC]: C('sch_a') };
    const w = await world('memory', [A, B], files);

    for (const name of now) {
      w.st.failOn('remove', { match: w.path(name), times: Infinity });
    }

    await w.drop();
    await w.expectOnly(pick(files, [...now, ...Object.keys(OWN_B)]));
    w.st.clearFailures();
    const opened = await w.open();

    expect(opened.manifest.schemas.map((e) => e.id)).toEqual(['sch_b']);
    await w.expectOnly(pick(files, [...later, ...Object.keys(OWN_B)]));
  });

  it.each<[string, Files, string[]]>([
    ['a.json with the schema of B', SWAPPED, [AJ]],
    [
      'a.json that is not JSON, contracts of B',
      { ...OWN_B, [AJ]: NOT_JSON, [AC]: C('sch_b') },
      [AJ, AC],
    ],
  ])('S-15 a new schema «A» does not touch what is left: %s', async (_label, files, kept) => {
    const w = await world('memory', [A, B], files);
    const project = await w.drop();
    const left = pick(files, [...kept, 'b.json', 'b.contracts.json']);

    await w.expectOnly(left);
    const made = ok(await createSchema({ adapter: w.st, project }, 'A', at));

    expect(made.project.manifest.schemas.at(-1)!.file).toBe('schemas/a-2.json');
    const text = await w.st.inner.readText(w.path('a-2.json'));

    expect(JSON.parse(text)).toMatchObject({ id: made.schema.id, name: 'A' });
    await w.expectOnly({ ...left, 'a-2.json': text });
    await w.drop(made.schema.id, made.project);
    await w.expectOnly(left);
  });

  it.each<[string, string, string]>([
    ['sch_a', 'sch_b', AJ],
    ['sch_b', 'sch_a', 'b.json'],
  ])('S-16 %s, then %s are deleted: one whole file is left, %s', async (first, second, stays) => {
    const w = await world('memory', [A, B], SWAPPED);
    const project = await w.drop(first);

    await w.drop(second, project);
    await w.expectOnly(pick(SWAPPED, [stays]));
    expect((await w.open()).manifest.schemas).toEqual([]);
    await w.expectOnly(pick(SWAPPED, [stays]));
  });

  it('S-17 A is deleted once more, from the old project and from the new one', async () => {
    const w = await world('memory', [A, B], SWAPPED);
    const old = await w.inMemory();
    const project = await w.drop('sch_a', old);
    const left = pick(SWAPPED, [AJ, 'b.json', 'b.contracts.json']);

    await w.drop('sch_a', old);
    expect(await w.entries()).toEqual([B]);
    await w.expectOnly(left);
    expect(await deleteSchema({ adapter: w.st, project }, 'sch_a', at)).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found' },
    });
    expect(await w.entries()).toEqual([B]);
    await w.expectOnly(left);
  });

  it('the last schema of a project goes with both files; nobody is live, so a file of B goes too', async () => {
    for (const files of [
      { [AJ]: S('sch_a'), [AC]: C('sch_a') },
      { [AJ]: S('sch_b'), [AC]: NOT_JSON },
    ]) {
      const w = await world('memory', [A], files);

      await w.drop();
      await w.expectOnly({});
      expect((await w.open()).manifest.schemas).toEqual([]);
    }
  });

  it('two deletions in a row, the second does not wait for the first: B keeps its content', async () => {
    const w = await world('memory', [A, B, D], { ...SWAPPED, 'd.json': S('sch_d') });
    const project = await w.inMemory();
    const both = [
      deleteSchema({ adapter: w.st, project }, 'sch_a', at),
      deleteSchema({ adapter: w.st, project }, 'sch_d', at),
    ];

    for (const done of await Promise.all(both)) {
      ok(done);
    }

    expect((await w.entries()).map(([id]) => id)).toContain('sch_b');
    await w.expectOnly(pick(SWAPPED, [AJ, 'b.json', 'b.contracts.json']));
  });

  it('a deletion right behind a save of the same schema leaves none of its files', async () => {
    const w = await world('memory', [A, B], { ...OWN_B, [AJ]: S('sch_a'), [AC]: C('sch_a') });
    const project = await w.inMemory();
    const save = saveSchema({ adapter: w.st, project }, schemaDoc('sch_a') as never, at);
    const drop = deleteSchema({ adapter: w.st, project }, 'sch_a', at);

    ok(await save);
    ok(await drop);
    expect(await w.entries()).toEqual([B]);
    await w.expectOnly(OWN_B);
  });
});

describe('S-18, S-19 the journal of one deletion', () => {
  const PAIR = [`schemas/${AJ}`, `schemas/${AC}`];

  it.each<[string, Content, Content, string[]]>([
    ['schema A, contracts A', S('sch_a'), C('sch_a'), PAIR],
    ['schema B, contracts A', S('sch_b'), C('sch_a'), [PAIR[1]!]],
    ['not JSON, contracts B', NOT_JSON, C('sch_b'), []],
  ])(
    'S-18 project.json, both reads, then the removals: %s',
    async (_label, schema, contracts, removed) => {
      const w = await world('memory', [A, B], { ...OWN_B, [AJ]: schema, [AC]: contracts });
      const project = await w.inMemory();

      ok(await deleteSchema({ adapter: w.st, project }, 'sch_a', at));
      const calls = w.calls();
      const written = calls.indexOf('writeText project.json');
      const reads = PAIR.map((file) => calls.findIndex((c) => /^read/.test(c) && c.endsWith(file)));

      expect(written).toBeGreaterThanOrEqual(0);

      for (const read of reads) {
        expect(read).toBeGreaterThan(written);
      }

      const removals = calls.filter((c) => c.startsWith('remove'));

      expect(removals).toEqual(removed.map((file) => `remove ${file}`));

      if (removals.length > 0) {
        expect(calls.indexOf(removals[0]!)).toBeGreaterThan(Math.max(...reads));
      }
    },
  );

  it.each<[string, Entry, Files, string[], number, number]>([
    ['the files of A in place', B, { [AJ]: S('sch_a'), [AC]: C('sch_a') }, [], 1, 1],
    ['schema B, contracts A', B, { [AJ]: S('sch_b'), [AC]: C('sch_a') }, [], 1, 1],
    ['not JSON, contracts B', B, { [AJ]: NOT_JSON, [AC]: C('sch_b') }, [], 1, 1],
    ['both reads fail', B, { [AJ]: S('sch_a'), [AC]: C('sch_a') }, [AJ, AC], 1, 1],
    [
      'the file of B is schemas/a: the contracts path is shared',
      ['sch_b', 'schemas/a'],
      { [AJ]: S('sch_a'), [AC]: C('sch_a'), a: S('sch_b') },
      [],
      1,
      0,
    ],
    [
      'the file of B is schemas/A.json',
      ['sch_b', 'schemas/A.json'],
      { [AJ]: S('sch_a'), [AC]: C('sch_a'), 'A.json': S('sch_b') },
      [],
      0,
      0,
    ],
  ])('S-19 %s', async (_label, entryB, own, unread, schemaReads, contractsReads) => {
    const files = { ...(entryB === B ? OWN_B : {}), 'd.json': S('sch_d'), ...own };
    const w = await world('memory', [A, entryB, D], files);
    const project = await w.inMemory();

    for (const name of unread) {
      w.st.failOn('readBytes', { match: w.path(name), times: Infinity });
    }

    ok(await deleteSchema({ adapter: w.st, project }, 'sch_a', at));
    expect(w.readsOf('project.json')).toBe(1);
    // "not more than": the exact number is what these states give
    expect(w.readsOf(`schemas/${AJ}`)).toBe(schemaReads);
    expect(w.readsOf(`schemas/${AC}`)).toBe(contractsReads);
    const others = w
      .calls()
      .filter((c) => /^read/.test(c) && c.includes('schemas/'))
      .filter((c) => !PAIR.some((file) => c.endsWith(` ${file}`)));

    expect(others).toEqual([]);
  });
});

it('S-2 the live schema comes back from the file that was left', async () => {
  const w = await world('memory', [A, B], SWAPPED);

  await w.drop();
  await w.expectOnly(pick(SWAPPED, [AJ, 'b.json', 'b.contracts.json']));
  // while its file lies under the name of A, B does not open: the control of the return below
  expect((await loadSchema(w.st, await w.open(), 'sch_b')).ok).toBe(false);
  await w.st.inner.remove(w.path('b.json'));
  const left = await w.st.inner.readBytes(w.path(AJ));

  await w.st.inner.remove(w.path(AJ));
  await w.put('b.json', left);
  const project = await w.open();

  expect(ok(await loadSchema(w.st, project, 'sch_b'))).toEqual(schemaDoc('sch_b'));
  expect(ok(await loadContracts({ adapter: w.st, project }, 'sch_b'))).toEqual({
    kind: 'ours',
    doc: contractsDoc('sch_b'),
  });
});
