// @vitest-environment node
// Deleting a schema removes only what is its own: `id` and `schemaId` inside a file say whose it is, not its name.
// Files are written and read past the scripted layer. See docs/code/storage.md, "File names and owners".
import { promises as fs } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/projects/project';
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
import { FIRST_DAY } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import type { ManifestPair } from './support';

// The fake plugin puts the Tauri commands on window, which the node environment does not have
vi.hoisted(() => {
  const root = globalThis as { window?: unknown };

  root.window ??= globalThis;
});

vi.mock(
  '@tauri-apps/plugin-fs',
  async () => (await import('@/storage/adapters/tauri/fake-plugin-fs')).fsModule,
);
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

const at = { now: () => new Date(FIRST_DAY) };

type Content = string | Uint8Array;

function bytesOf(content: Content): Uint8Array {
  return typeof content === 'string' ? new TextEncoder().encode(content) : content;
}

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

/** A whole schema of two nodes and an edge, as a file; `more` replaces or adds keys of the top level. */
function schemaDoc(id: unknown, more: object = {}) {
  return {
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
  };
}

function sheetOf(id: unknown, more: object = {}): string {
  return `${JSON.stringify(schemaDoc(id, more), null, 2)}\n`;
}

function sheetWithoutId(more: object): string {
  return `${JSON.stringify({ ...schemaDoc('', more), id: undefined }, null, 2)}\n`;
}

function contractsDoc(schemaId: unknown) {
  return {
    formatVersion: 1,
    schemaId,
    edges: {
      e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: `/of/${String(schemaId)}` }],
    },
  };
}

function contractsOf(schemaId: unknown): string {
  return `${JSON.stringify(contractsDoc(schemaId), null, 2)}\n`;
}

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
    const isPresent = await this.exists(path);

    return isPresent ? `mem:${this.sameAs.get(path) ?? path}` : null;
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

const SCHEMA_A: ManifestPair = ['sch_a', 'schemas/a.json'];
const SCHEMA_B: ManifestPair = ['sch_b', 'schemas/b.json'];
const SCHEMA_D: ManifestPair = ['sch_d', 'schemas/d.json'];
const SHEET_FILE_A = 'a.json';
const CONTRACTS_PATH_A = 'a.contracts.json';

type Files = Record<string, Content>;
/** B on its own places. */
const OWN_FILE_B: Files = { 'b.json': sheetOf('sch_b'), 'b.contracts.json': contractsOf('sch_b') };
/** The schema files of A and B are swapped, the contracts files are where they belong. */
const SWAPPED: Files = {
  [SHEET_FILE_A]: sheetOf('sch_b'),
  [CONTRACTS_PATH_A]: contractsOf('sch_a'),
  'b.json': sheetOf('sch_a'),
  'b.contracts.json': contractsOf('sch_b'),
};

class World {
  constructor(
    readonly storage: Watched,
    readonly dir: string,
  ) {}
  path(name: string): string {
    return this.storage.join(this.dir, 'schemas', name);
  }
  get manifest(): string {
    return this.storage.join(this.dir, 'project.json');
  }
  put(name: string, content: Content): Promise<void> {
    return this.storage.inner.writeBytes(this.path(name), bytesOf(content));
  }
  async names(): Promise<string[]> {
    return (await this.storage.inner.list(this.storage.join(this.dir, 'schemas')))
      .map((entry) => entry.name)
      .sort();
  }
  async expectOnly(files: Files): Promise<void> {
    expect(await this.names()).toEqual(Object.keys(files).sort());

    for (const [name, content] of Object.entries(files)) {
      expect(hex(await this.storage.inner.readBytes(this.path(name))), name).toBe(
        hex(bytesOf(content)),
      );
    }
  }
  async raw(): Promise<{ schemas: { id: string; file: string }[] }> {
    return JSON.parse(await this.storage.inner.readText(this.manifest));
  }
  async entries(): Promise<ManifestPair[]> {
    return (await this.raw()).schemas.map((schema) => [schema.id, schema.file] as const);
  }
  /** `project.json` written past the application, as another program would. */
  async writeEntries(entries: readonly ManifestPair[]): Promise<void> {
    const manifest = await this.raw();

    manifest.schemas = entries.map(([id, file]) => ({ id, file, name: `Schema ${id}` }));
    await this.storage.inner.writeText(this.manifest, JSON.stringify(manifest, null, 2));
  }
  /** The project as `project.json` has it now, read without the application. */
  async inMemory(): Promise<Project> {
    return { dir: this.dir, manifest: (await this.raw()) as never };
  }
  async open(): Promise<Project> {
    return unwrap(await openProject(this.storage, this.dir));
  }
  /** Deletes the schema and checks that it is gone from `project.json`. */
  async drop(id = 'sch_a', project?: Project): Promise<Project> {
    const done = unwrap(
      await deleteSchema(
        { adapter: this.storage, project: project ?? (await this.inMemory()) },
        id,
        at,
      ),
    );

    expect((await this.entries()).map(([entry]) => entry)).not.toContain(id);
    expect(done.manifest.schemas.map((entry) => entry.id)).not.toContain(id);

    return done;
  }
  /** The calls since the world was made, as `op path`, the project folder cut off. */
  calls(): string[] {
    return this.storage.log.map((call) =>
      `${call.op} ${call.path.slice(this.dir.length + 1)}`.trim(),
    );
  }
  readsOf(file: string): number {
    return this.calls().filter((call) => /^read/.test(call) && call.endsWith(` ${file}`)).length;
  }
  touching(name: string): string[] {
    return this.calls().filter((call) => call.endsWith(` schemas/${name}`));
  }
}

/** A project with `entries` and exactly `files` in `schemas/`. */
async function createWorld(
  kind: Kind,
  entries: readonly ManifestPair[],
  files: Files,
): Promise<World> {
  let inner: StorageAdapter;
  let root = '/work';

  if (kind === 'disk') {
    const backend = await createDiskBackend();

    cleanups.push(backend.cleanup);
    inner = backend.adapter;
    root = backend.root;
  } else if (kind === 'tauri adapter') {
    fake.reset();
    inner = createTauriStorage();
  } else {
    inner = kind === 'memory' ? new MemoryStorage() : new MemoryWithIds();
    await inner.mkdir(root);
  }

  const { dir } = unwrap(await createProject(inner, { root, name: 'Proj' }, at));
  const world = new World(new Watched(inner), dir);

  await world.writeEntries(entries);
  await inner.mkdir(world.storage.join(dir, 'schemas'));

  for (const [name, content] of Object.entries(files)) {
    await world.put(name, content);
  }

  await world.expectOnly(files);
  world.storage.log.length = 0;

  return world;
}

function pick(files: Files, names: readonly string[]): Files {
  return Object.fromEntries(names.map((name) => [name, files[name]!]));
}

describe.each(KINDS)('[%s] what is deleted and what stays', (kind) => {
  it('S-1 the files of A and B are swapped: B under the name of A lives, also after a reopen', async () => {
    const world = await createWorld(kind, [SCHEMA_A, SCHEMA_B], SWAPPED);

    await world.drop();
    expect(await world.entries()).toEqual([SCHEMA_B]);
    const left = pick(SWAPPED, [SHEET_FILE_A, 'b.json', 'b.contracts.json']);

    await world.expectOnly(left);
    await world.open();
    expect(await world.entries()).toEqual([SCHEMA_B]);
    await world.expectOnly(left);
  });

  it('S-3 an ordinary deletion removes the two files of the schema and nothing else', async () => {
    const backup = 'a.contracts.20261224T102030Z.bak.json';
    const files = {
      ...OWN_FILE_B,
      [SHEET_FILE_A]: sheetOf('sch_a'),
      [CONTRACTS_PATH_A]: contractsOf('sch_a'),
      [backup]: contractsOf('sch_a'),
    };
    const world = await createWorld(kind, [SCHEMA_A, SCHEMA_B], files);

    await world.drop();
    expect(await world.entries()).toEqual([SCHEMA_B]);
    await world.expectOnly({ ...OWN_FILE_B, [backup]: contractsOf('sch_a') });
  });

  it.each<[string, Content, boolean]>([
    ['contracts of A', contractsOf('sch_a'), false],
    ['not JSON', NOT_JSON, false],
    ['contracts of B', contractsOf('sch_b'), true],
  ])('S-10 the read of a.json fails, next to it %s', async (_label, contracts, isKept) => {
    const files = {
      ...OWN_FILE_B,
      [SHEET_FILE_A]: sheetOf('sch_a'),
      [CONTRACTS_PATH_A]: contracts,
    };
    const world = await createWorld(kind, [SCHEMA_A, SCHEMA_B], files);

    world.storage.failOn('readBytes', { match: world.path(SHEET_FILE_A), times: Infinity });
    world.storage.failOn('readText', { match: world.path(SHEET_FILE_A), times: Infinity });
    await world.drop();
    const left = isKept ? files : pick(files, [SHEET_FILE_A, ...Object.keys(OWN_FILE_B)]);

    await world.expectOnly(left);
    world.storage.clearFailures();
    await world.open();
    await world.expectOnly(left);
  });

  it.each<[string, Content, boolean]>([
    ['contracts of A', contractsOf('sch_a'), false],
    ['contracts of B', contractsOf('sch_b'), true],
  ])('S-10 a folder in the place of a.json, next to it %s', async (_label, contracts, isKept) => {
    const world = await createWorld(kind, [SCHEMA_A, SCHEMA_B], {
      ...OWN_FILE_B,
      [CONTRACTS_PATH_A]: contracts,
    });

    await world.storage.inner.mkdir(world.path(SHEET_FILE_A));
    const inside = world.storage.join(world.path(SHEET_FILE_A), 'keep.txt');

    await world.storage.inner.writeText(inside, 'keep');
    await world.drop();

    const ownFiles = isKept ? [CONTRACTS_PATH_A] : [];

    for (let i = 0; i < 2; i += 1) {
      expect(await world.names()).toEqual(
        [SHEET_FILE_A, ...ownFiles, ...Object.keys(OWN_FILE_B)].sort(),
      );
      expect(await world.storage.inner.readText(inside)).toBe('keep');

      if (isKept) {
        expect(await world.storage.inner.readText(world.path(CONTRACTS_PATH_A))).toBe(contracts);
      }

      await world.open();
    }
  });
});

describe('the pair under the name of the deleted schema', () => {
  // The third column: which of the two files stay
  type Row = [schema: Content | null, contracts: Content | null, left: string[]];
  const pair = async ([schema, contracts, left]: Row, unread: string[] = []) => {
    const files: Files = {
      ...OWN_FILE_B,
      'd.json': sheetOf('sch_d'),
      'd.contracts.json': contractsOf('sch_d'),
    };

    if (schema !== null) {
      files[SHEET_FILE_A] = schema;
    }

    if (contracts !== null) {
      files[CONTRACTS_PATH_A] = contracts;
    }

    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B, SCHEMA_D], files);

    for (const name of unread) {
      world.storage.failOn('readBytes', { match: world.path(name), times: Infinity });
    }

    await world.drop();
    expect(await world.entries()).toEqual([SCHEMA_B, SCHEMA_D]);
    const expected = pick(
      files,
      Object.keys(files).filter((name) => !name.startsWith('a.') || left.includes(name)),
    );

    await world.expectOnly(expected);

    return { world, expected };
  };

  it.each<[string, ...Row]>([
    [
      'schema B | contracts B',
      sheetOf('sch_b'),
      contractsOf('sch_b'),
      [SHEET_FILE_A, CONTRACTS_PATH_A],
    ],
    [
      'schema B | contracts D',
      sheetOf('sch_b'),
      contractsOf('sch_d'),
      [SHEET_FILE_A, CONTRACTS_PATH_A],
    ],
    ['schema B | contracts A', sheetOf('sch_b'), contractsOf('sch_a'), [SHEET_FILE_A]],
    [
      'schema B | contracts sch_gone',
      sheetOf('sch_b'),
      contractsOf('sch_gone'),
      [SHEET_FILE_A, CONTRACTS_PATH_A],
    ],
    ['schema B | not JSON', sheetOf('sch_b'), NOT_JSON, [SHEET_FILE_A, CONTRACTS_PATH_A]],
    [
      'schema B | schemaId with U+FFFD',
      sheetOf('sch_b'),
      contractsOf('sch_\uFFFD'),
      [SHEET_FILE_A, CONTRACTS_PATH_A],
    ],
    ['schema B | no file', sheetOf('sch_b'), null, [SHEET_FILE_A]],
    ['not JSON | contracts B', NOT_JSON, contractsOf('sch_b'), [SHEET_FILE_A, CONTRACTS_PATH_A]],
    [
      'JSON without id | contracts B',
      sheetOf(undefined),
      contractsOf('sch_b'),
      [SHEET_FILE_A, CONTRACTS_PATH_A],
    ],
    [
      'id with U+FFFD | contracts B',
      sheetOf('sch_\uFFFD'),
      contractsOf('sch_b'),
      [SHEET_FILE_A, CONTRACTS_PATH_A],
    ],
  ])('S-4 the schema file stays: %s', async (_label, ...row) => {
    const { world, expected } = await pair(row);

    await world.open();
    await world.expectOnly(expected);
  });

  it('S-4 the schema file stays: schema B | contracts A that cannot be read', async () => {
    const { world, expected } = await pair(
      [sheetOf('sch_b'), contractsOf('sch_a'), [SHEET_FILE_A, CONTRACTS_PATH_A]],
      [CONTRACTS_PATH_A],
    );

    world.storage.clearFailures();
    await world.open();
    await world.expectOnly(expected);
  });

  it.each<[string, ...Row]>([
    ['schema A | contracts B', sheetOf('sch_a'), contractsOf('sch_b'), [CONTRACTS_PATH_A]],
    ['schema A | not JSON', sheetOf('sch_a'), NOT_JSON, []],
    [
      'schema A | contracts sch_gone',
      sheetOf('sch_a'),
      contractsOf('sch_gone'),
      [CONTRACTS_PATH_A],
    ],
    ['schema A | no file', sheetOf('sch_a'), null, []],
    [
      'schema sch_gone | contracts B',
      sheetOf('sch_gone'),
      contractsOf('sch_b'),
      [CONTRACTS_PATH_A],
    ],
    ['schema sch_gone | contracts A', sheetOf('sch_gone'), contractsOf('sch_a'), []],
    ['schema sch_gone | not JSON', sheetOf('sch_gone'), NOT_JSON, []],
    ['not JSON | contracts A', NOT_JSON, contractsOf('sch_a'), []],
    ['not JSON | contracts sch_gone', NOT_JSON, contractsOf('sch_gone'), [CONTRACTS_PATH_A]],
    ['not JSON | not JSON', NOT_JSON, NOT_JSON, []],
    ['no file | contracts B', null, contractsOf('sch_b'), [CONTRACTS_PATH_A]],
    ['no file | not JSON', null, NOT_JSON, []],
    ['contracts A | schema A', contractsOf('sch_a'), sheetOf('sch_a'), []],
    // The owner is known by the key of the other kind
    [
      'AC-10 contracts A | contracts B',
      contractsOf('sch_a'),
      contractsOf('sch_b'),
      [CONTRACTS_PATH_A],
    ],
    ['AC-10 schema B | schema A', sheetOf('sch_b'), sheetOf('sch_a'), [SHEET_FILE_A]],
  ])(
    'S-5 only what is of a live schema and the contracts of another one stay: %s',
    async (_label, ...row) => {
      await pair(row);
    },
  );

  it.each<[string, Content]>([
    ['schema A', sheetOf('sch_a')],
    ['not JSON', NOT_JSON],
  ])('S-5 the contracts file cannot be read and stays, next to it %s', async (_label, schema) => {
    await pair([schema, contractsOf('sch_a'), [CONTRACTS_PATH_A]], [CONTRACTS_PATH_A]);
  });

  it.each<[string, Content, string[]]>([
    ['the schema of the deleted one | contracts B', sheetOf('sch_\uFFFD'), [CONTRACTS_PATH_A]],
    ['schema B | contracts of the deleted one', sheetOf('sch_b'), [SHEET_FILE_A]],
    [
      'id of the deleted one and schemaId of B | contracts of the deleted one',
      sheetOf('sch_\uFFFD', { schemaId: 'sch_b' }),
      [SHEET_FILE_A],
    ],
    // Another id with U+FFFD is still no owner: the pair rule keeps both
    ['another id with U+FFFD | contracts B', sheetOf('x_\uFFFD'), [SHEET_FILE_A, CONTRACTS_PATH_A]],
  ])('the id of the deleted schema holds U+FFFD: %s', async (label, schema, left) => {
    const contracts = label.endsWith('contracts B')
      ? contractsOf('sch_b')
      : contractsOf('sch_\uFFFD');
    const files = { ...OWN_FILE_B, [SHEET_FILE_A]: schema, [CONTRACTS_PATH_A]: contracts };
    const world = await createWorld('memory', [['sch_\uFFFD', 'schemas/a.json'], SCHEMA_B], files);

    await world.drop('sch_\uFFFD');
    await world.expectOnly(pick(files, [...left, ...Object.keys(OWN_FILE_B)]));
  });
});

function concat(...parts: (string | number[])[]): Uint8Array {
  return Buffer.concat(
    parts.map((part) => (typeof part === 'string' ? bytesOf(part) : Buffer.from(part))),
  );
}

describe.each<Kind>(['memory', 'tauri adapter', 'disk'])(
  '[%s] S-6 a live owner is seen',
  (kind) => {
    const big = (): string => {
      const doc = { note: 'x'.repeat(14 * 1024 * 1024), id: 'sch_b' };

      return JSON.stringify(doc);
    };

    it.each<[string, () => Content, string]>([
      ['formatVersion 99', () => sheetOf('sch_b', { formatVersion: 99 }), 'sch_b'],
      ['only the key id', () => '{"id":"sch_b"}', 'sch_b'],
      ['14 MB, id is the last key', big, 'sch_b'],
      ['a BOM', () => concat([0xef, 0xbb, 0xbf], sheetOf('sch_b')), 'sch_b'],
      [
        'bytes that are not UTF-8 in the name of a node',
        () => concat('{"id":"sch_b","nodes":[{"id":"n_1","name":"', [0xff, 0xc3, 0x28], '"}]}'),
        'sch_b',
      ],
      ['id twice, the last is of B', () => '{"id":"sch_a","nodes":[],"id":"sch_b"}', 'sch_b'],
      ['a node has the id sch_a', () => sheetOf('sch_b', { nodes: [{ id: 'sch_a' }] }), 'sch_b'],
      ['U+FFFD in the id of B itself', () => sheetOf('sch_\uFFFD'), 'sch_\uFFFD'],
    ])('%s', async (_label, make, liveId) => {
      const content = make();
      const files = {
        [SHEET_FILE_A]: content,
        [CONTRACTS_PATH_A]: contractsOf('sch_a'),
        'b.json': sheetOf('sch_a'),
      };
      const world = await createWorld(kind, [SCHEMA_A, [liveId, 'schemas/b.json']], files);

      await world.drop();
      await world.expectOnly(pick(files, [SHEET_FILE_A, 'b.json']));
    });
  },
);

describe('S-7 a file without a live owner goes with the schema', () => {
  it.each<[string, Content]>([
    ['schema A, formatVersion 99', sheetOf('sch_a', { formatVersion: 99 })],
    ['schema A, a node has the id sch_b', sheetOf('sch_a', { nodes: [{ id: 'sch_b' }] })],
    ['id twice, the last is of A', '{"id":"sch_b","nodes":[],"id":"sch_a"}'],
    ['not JSON', NOT_JSON],
    ['0 bytes', ''],
    ['null', 'null'],
    ['an array', '[{"id":"sch_b"}]'],
    ['no id, a node has the id sch_b', sheetWithoutId({ nodes: [{ id: 'sch_b' }] })],
    ['id is a number', sheetOf(5)],
    ['id is an array', sheetOf(['sch_b'])],
    ['id is empty', sheetOf('')],
    ['id with a byte that is not UTF-8', concat('{"id":"sch_', [0xff], '"}')],
    ['SCH_B', sheetOf('SCH_B')],
    ['sch_b and a space', sheetOf('sch_b ')],
    ['constructor', sheetOf('constructor')],
    ['__proto__', sheetOf('__proto__')],
    ['sch_gone', sheetOf('sch_gone')],
  ])('%s', async (_label, content) => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], {
      ...OWN_FILE_B,
      [SHEET_FILE_A]: content,
      [CONTRACTS_PATH_A]: contractsOf('sch_a'),
    });

    await world.drop();
    expect(await world.entries()).toEqual([SCHEMA_B]);
    await world.expectOnly(OWN_FILE_B);
  });
});

describe('S-8 a live schema is every one project.json has after the deletion', () => {
  const many = (isFirst: boolean): ManifestPair[] => {
    const rest = Array.from({ length: 198 }, (_, i): ManifestPair => [
      `sch_${i}`,
      `schemas/s${i}.json`,
    ]);

    return isFirst ? [SCHEMA_B, ...rest, SCHEMA_A] : [SCHEMA_A, ...rest, SCHEMA_B];
  };

  const FILES_OF_SCHEMA_B = [SHEET_FILE_A, 'b.json', 'b.contracts.json'];

  // `entryB`: what project.json has for B afterwards; `left`: the files that stay
  type Row = [
    string,
    ManifestPair[],
    (world: World) => Promise<void>,
    ManifestPair | null,
    string[],
  ];
  const states: Row[] = [
    [
      'only project.json on disk has B',
      [SCHEMA_A],
      (world) => world.writeEntries([SCHEMA_A, SCHEMA_B]),
      SCHEMA_B,
      FILES_OF_SCHEMA_B,
    ],
    // `b.json` holds the id of A, so the lost entry of B is not written; the window still has B
    [
      'only the project in memory has B',
      [SCHEMA_A, SCHEMA_B],
      (world) => world.writeEntries([SCHEMA_A]),
      null,
      FILES_OF_SCHEMA_B,
    ],
    [
      'project.json is gone',
      [SCHEMA_A, SCHEMA_B],
      (world) => world.storage.inner.remove(world.manifest),
      SCHEMA_B,
      FILES_OF_SCHEMA_B,
    ],
    [
      // The files to remove are those of the path on disk, where each file is with its own schema
      'the paths are swapped in project.json, not in memory',
      [SCHEMA_A, SCHEMA_B],
      (world) =>
        world.writeEntries([
          [SCHEMA_A[0], SCHEMA_B[1]],
          [SCHEMA_B[0], SCHEMA_A[1]],
        ]),
      ['sch_b', 'schemas/a.json'],
      [SHEET_FILE_A, CONTRACTS_PATH_A, 'b.contracts.json'],
    ],
    ['200 schemas, B is the first', many(true), async () => {}, SCHEMA_B, FILES_OF_SCHEMA_B],
    ['200 schemas, B is the last', many(false), async () => {}, SCHEMA_B, FILES_OF_SCHEMA_B],
  ];

  it.each(
    states.map(
      ([label, inMemory, onDisk, entryB, left]) =>
        [label, { inMemory, onDisk, entryB, left }] as const,
    ),
  )('%s', async (_label, { inMemory, onDisk, entryB, left }) => {
    const world = await createWorld('memory', inMemory, SWAPPED);
    const project = await world.inMemory();

    await onDisk(world);
    const done = await world.drop('sch_a', project);
    const entries = await world.entries();

    expect(entries.filter(([id]) => id === 'sch_b')).toEqual(entryB === null ? [] : [entryB]);
    expect(done.manifest.schemas.map((entry) => entry.id)).toContain('sch_b');
    expect(entries).toHaveLength(entryB === null ? 0 : Math.max(inMemory.length - 1, 1));
    await world.expectOnly(pick(SWAPPED, left));
  });
});

describe('S-9 the id of a live schema keeps the file, whichever key holds it', () => {
  const contractsPathX = 'x.contracts.json';

  it.each<[string, string, object]>([
    [SHEET_FILE_A, SHEET_FILE_A, { schemaId: 'sch_b' }],
    [SHEET_FILE_A, SHEET_FILE_A, { id: 'sch_a', schemaId: 'sch_b' }],
    [SHEET_FILE_A, SHEET_FILE_A, { id: 'sch_gone', schemaId: 'sch_b' }],
    [SHEET_FILE_A, SHEET_FILE_A, { id: 'sch_b', schemaId: 'sch_a' }],
    [SHEET_FILE_A, CONTRACTS_PATH_A, { id: 'sch_b' }],
    [SHEET_FILE_A, CONTRACTS_PATH_A, { schemaId: 'sch_a', id: 'sch_b' }],
    [SHEET_FILE_A, CONTRACTS_PATH_A, { schemaId: 'sch_gone', id: 'sch_b' }],
    [contractsPathX, contractsPathX, { schemaId: 'sch_b' }],
  ])('the entry has %s, in %s there is %j', async (schemaFile, where, keys) => {
    const contractsFile =
      schemaFile === contractsPathX ? 'x.contracts.contracts.json' : CONTRACTS_PATH_A;
    const text = JSON.stringify({ formatVersion: 1, ...keys });
    const files: Files = {
      ...OWN_FILE_B,
      [schemaFile]: where === schemaFile ? text : sheetOf('sch_a'),
      [contractsFile]: where === contractsFile ? text : contractsOf('sch_a'),
    };
    const world = await createWorld(
      'memory',
      [['sch_a', `schemas/${schemaFile}`], SCHEMA_B],
      files,
    );

    await world.drop();
    await world.expectOnly(pick(files, [where, ...Object.keys(OWN_FILE_B)]));
  });
});

describe('S-11 a path a live schema holds is neither read nor removed', () => {
  const gone = { [SHEET_FILE_A]: sheetOf('sch_a') };
  const untouched = async (world: World): Promise<void> => {
    expect(await world.storage.inner.readText(world.path(SHEET_FILE_A))).toBe(gone[SHEET_FILE_A]);
    expect(world.touching(SHEET_FILE_A)).toEqual([]);
  };

  it('project.json on disk has D with this file instead of A', async () => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], { ...OWN_FILE_B, ...gone });
    const project = await world.inMemory();

    await world.writeEntries([['sch_d', 'schemas/a.json'], SCHEMA_B]);
    await world.drop('sch_a', project);
    expect(await world.entries()).toContainEqual(['sch_d', 'schemas/a.json']);
    await untouched(world);
  });

  it('the file of B is schemas/A.json', async () => {
    const files = { ...gone, 'A.json': sheetOf('sch_b') };
    const world = await createWorld('memory', [SCHEMA_A, ['sch_b', 'schemas/A.json']], files);

    await world.drop();
    await untouched(world);
    await world.expectOnly(files);
  });

  it('a.json and b.json have one fileId', async () => {
    // Both are schemas of A: only the fileId keeps a.json
    const files = { ...gone, 'b.json': sheetOf('sch_a') };
    const world = await createWorld('memory, an id for every file', [SCHEMA_A, SCHEMA_B], files);

    (world.storage.inner as MemoryWithIds).sameAs.set(
      world.path(SHEET_FILE_A),
      world.path('b.json'),
    );
    await world.drop();
    await untouched(world);
  });

  it('on a disk b.json is a hard link of a.json', async () => {
    const world = await createWorld('disk', [SCHEMA_A, SCHEMA_B], gone);

    await fs.link(world.path(SHEET_FILE_A), world.path('b.json'));
    await world.drop();
    await untouched(world);
    await world.expectOnly({ ...gone, 'b.json': gone[SHEET_FILE_A]! });
  });
});

describe('project.json, failures and repeats', () => {
  it.each<[string, string, (world: World) => Promise<void>]>([
    [
      'the write fails',
      'io',
      async (world) => world.storage.failOn('writeText', { match: world.manifest }),
    ],
    [
      'not JSON',
      'manifest_unreadable',
      (world) => world.storage.inner.writeText(world.manifest, NOT_JSON),
    ],
    [
      'formatVersion 2',
      'manifest_unreadable',
      async (world) => {
        const written = JSON.stringify({ ...(await world.raw()), formatVersion: 2 });

        await world.storage.inner.writeText(world.manifest, written);
      },
    ],
    [
      'the read fails',
      'manifest_unreadable',
      async (world) => world.storage.failOn('readText', { match: world.manifest }),
    ],
  ])('S-12 %s: the answer is %s, no file of the pair is touched', async (_label, code, spoil) => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], SWAPPED);
    const project = await world.inMemory();

    await spoil(world);
    const before = await world.storage.inner.readText(world.manifest);

    expect(await deleteSchema({ adapter: world.storage, project }, 'sch_a', at)).toMatchObject({
      ok: false,
      error: { code },
    });
    expect(world.calls().filter((call) => call.includes('schemas/'))).toEqual([]);
    expect(await world.storage.inner.readText(world.manifest)).toBe(before);
    await world.expectOnly(SWAPPED);
  });

  it('S-13 a repeat after a refused project.json spares the live schema too', async () => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], SWAPPED);
    const project = await world.inMemory();

    world.storage.failOn('writeText', { match: world.manifest });
    expect((await deleteSchema({ adapter: world.storage, project }, 'sch_a', at)).ok).toBe(false);
    await world.drop('sch_a', project);
    await world.expectOnly(pick(SWAPPED, [SHEET_FILE_A, 'b.json', 'b.contracts.json']));
  });

  it.each<[string, string[], string[]]>([
    ['a.json', [SHEET_FILE_A], [SHEET_FILE_A]],
    ['a.contracts.json', [CONTRACTS_PATH_A], [CONTRACTS_PATH_A]],
    ['both files', [SHEET_FILE_A, CONTRACTS_PATH_A], [SHEET_FILE_A, CONTRACTS_PATH_A]],
  ])('S-14 the removal of %s fails: the schema is deleted all the same', async (_, now, later) => {
    const files = {
      ...OWN_FILE_B,
      [SHEET_FILE_A]: sheetOf('sch_a'),
      [CONTRACTS_PATH_A]: contractsOf('sch_a'),
    };
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], files);

    for (const name of now) {
      world.storage.failOn('remove', { match: world.path(name), times: Infinity });
    }

    await world.drop();
    await world.expectOnly(pick(files, [...now, ...Object.keys(OWN_FILE_B)]));
    world.storage.clearFailures();
    const opened = await world.open();

    expect(opened.manifest.schemas.map((entry) => entry.id)).toEqual(['sch_b']);
    await world.expectOnly(pick(files, [...later, ...Object.keys(OWN_FILE_B)]));
  });

  it.each<[string, Files, string[]]>([
    ['a.json with the schema of B', SWAPPED, [SHEET_FILE_A]],
    [
      'a.json that is not JSON, contracts of B',
      { ...OWN_FILE_B, [SHEET_FILE_A]: NOT_JSON, [CONTRACTS_PATH_A]: contractsOf('sch_b') },
      [SHEET_FILE_A, CONTRACTS_PATH_A],
    ],
  ])('S-15 a new schema «A» does not touch what is left: %s', async (_label, files, kept) => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], files);
    const project = await world.drop();
    const left = pick(files, [...kept, 'b.json', 'b.contracts.json']);

    await world.expectOnly(left);
    const made = unwrap(await createSchema({ adapter: world.storage, project }, 'A', at));

    expect(made.project.manifest.schemas.at(-1)!.file).toBe('schemas/a-2.json');
    const text = await world.storage.inner.readText(world.path('a-2.json'));

    expect(JSON.parse(text)).toMatchObject({ id: made.schema.id, name: 'A' });
    await world.expectOnly({ ...left, 'a-2.json': text });
    await world.drop(made.schema.id, made.project);
    await world.expectOnly(left);
  });

  it.each<[string, string, string]>([
    ['sch_a', 'sch_b', SHEET_FILE_A],
    ['sch_b', 'sch_a', 'b.json'],
  ])('S-16 %s, then %s are deleted: one whole file is left, %s', async (first, second, stays) => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], SWAPPED);
    const project = await world.drop(first);

    await world.drop(second, project);
    await world.expectOnly(pick(SWAPPED, [stays]));
    expect((await world.open()).manifest.schemas).toEqual([]);
    await world.expectOnly(pick(SWAPPED, [stays]));
  });

  it('S-17 A is deleted once more, from the old project and from the new one', async () => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], SWAPPED);
    const old = await world.inMemory();
    const project = await world.drop('sch_a', old);
    const left = pick(SWAPPED, [SHEET_FILE_A, 'b.json', 'b.contracts.json']);

    await world.drop('sch_a', old);
    expect(await world.entries()).toEqual([SCHEMA_B]);
    await world.expectOnly(left);
    expect(await deleteSchema({ adapter: world.storage, project }, 'sch_a', at)).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found' },
    });
    expect(await world.entries()).toEqual([SCHEMA_B]);
    await world.expectOnly(left);
  });

  it('the last schema of a project goes with both files; nobody is live, so a file of B goes too', async () => {
    for (const files of [
      { [SHEET_FILE_A]: sheetOf('sch_a'), [CONTRACTS_PATH_A]: contractsOf('sch_a') },
      { [SHEET_FILE_A]: sheetOf('sch_b'), [CONTRACTS_PATH_A]: NOT_JSON },
    ]) {
      const world = await createWorld('memory', [SCHEMA_A], files);

      await world.drop();
      await world.expectOnly({});
      expect((await world.open()).manifest.schemas).toEqual([]);
    }
  });

  it('two deletions in a row, the second does not wait for the first: B keeps its content', async () => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B, SCHEMA_D], {
      ...SWAPPED,
      'd.json': sheetOf('sch_d'),
    });
    const project = await world.inMemory();
    const both = [
      deleteSchema({ adapter: world.storage, project }, 'sch_a', at),
      deleteSchema({ adapter: world.storage, project }, 'sch_d', at),
    ];

    for (const done of await Promise.all(both)) {
      unwrap(done);
    }

    expect((await world.entries()).map(([id]) => id)).toContain('sch_b');
    await world.expectOnly(pick(SWAPPED, [SHEET_FILE_A, 'b.json', 'b.contracts.json']));
  });

  it('a deletion right behind a save of the same schema leaves none of its files', async () => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], {
      ...OWN_FILE_B,
      [SHEET_FILE_A]: sheetOf('sch_a'),
      [CONTRACTS_PATH_A]: contractsOf('sch_a'),
    });
    const project = await world.inMemory();
    const save = saveSchema({ adapter: world.storage, project }, schemaDoc('sch_a') as never, at);
    const drop = deleteSchema({ adapter: world.storage, project }, 'sch_a', at);

    unwrap(await save);
    unwrap(await drop);
    expect(await world.entries()).toEqual([SCHEMA_B]);
    await world.expectOnly(OWN_FILE_B);
  });
});

describe('S-18, S-19 the journal of one deletion', () => {
  const PAIR = [`schemas/${SHEET_FILE_A}`, `schemas/${CONTRACTS_PATH_A}`];

  const journals: [string, Content, Content, string[]][] = [
    ['schema A, contracts A', sheetOf('sch_a'), contractsOf('sch_a'), PAIR],
    ['schema B, contracts A', sheetOf('sch_b'), contractsOf('sch_a'), [PAIR[1]!]],
    ['not JSON, contracts B', NOT_JSON, contractsOf('sch_b'), []],
  ];

  it.each(
    journals.map(
      ([label, schema, contracts, removed]) => [label, { schema, contracts, removed }] as const,
    ),
  )(
    'S-18 project.json, both reads, then the removals: %s',
    async (_label, { schema, contracts, removed }) => {
      const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], {
        ...OWN_FILE_B,
        [SHEET_FILE_A]: schema,
        [CONTRACTS_PATH_A]: contracts,
      });
      const project = await world.inMemory();

      unwrap(await deleteSchema({ adapter: world.storage, project }, 'sch_a', at));
      const calls = world.calls();
      const written = calls.indexOf('writeText project.json');
      const reads = PAIR.map((file) =>
        calls.findIndex((call) => /^read/.test(call) && call.endsWith(file)),
      );

      expect(written).toBeGreaterThanOrEqual(0);

      for (const read of reads) {
        expect(read).toBeGreaterThan(written);
      }

      const removals = calls.filter((call) => call.startsWith('remove'));

      expect(removals).toEqual(removed.map((file) => `remove ${file}`));

      if (removals.length > 0) {
        expect(calls.indexOf(removals[0]!)).toBeGreaterThan(Math.max(...reads));
      }
    },
  );

  const stateReads: [string, ManifestPair, Files, string[], number, number][] = [
    [
      'the files of A in place',
      SCHEMA_B,
      { [SHEET_FILE_A]: sheetOf('sch_a'), [CONTRACTS_PATH_A]: contractsOf('sch_a') },
      [],
      1,
      1,
    ],
    [
      'schema B, contracts A',
      SCHEMA_B,
      { [SHEET_FILE_A]: sheetOf('sch_b'), [CONTRACTS_PATH_A]: contractsOf('sch_a') },
      [],
      1,
      1,
    ],
    [
      'not JSON, contracts B',
      SCHEMA_B,
      { [SHEET_FILE_A]: NOT_JSON, [CONTRACTS_PATH_A]: contractsOf('sch_b') },
      [],
      1,
      1,
    ],
    [
      'both reads fail',
      SCHEMA_B,
      { [SHEET_FILE_A]: sheetOf('sch_a'), [CONTRACTS_PATH_A]: contractsOf('sch_a') },
      [SHEET_FILE_A, CONTRACTS_PATH_A],
      1,
      1,
    ],
    [
      'the file of B is schemas/a: the contracts path is shared',
      ['sch_b', 'schemas/a'],
      {
        [SHEET_FILE_A]: sheetOf('sch_a'),
        [CONTRACTS_PATH_A]: contractsOf('sch_a'),
        a: sheetOf('sch_b'),
      },
      [],
      1,
      0,
    ],
    [
      'the file of B is schemas/A.json',
      ['sch_b', 'schemas/A.json'],
      {
        [SHEET_FILE_A]: sheetOf('sch_a'),
        [CONTRACTS_PATH_A]: contractsOf('sch_a'),
        'A.json': sheetOf('sch_b'),
      },
      [],
      0,
      0,
    ],
  ];

  it.each(
    stateReads.map(
      ([label, entryB, own, unread, schemaReads, contractsReads]) =>
        [label, { entryB, own, unread, schemaReads, contractsReads }] as const,
    ),
  )('S-19 %s', async (_label, { entryB, own, unread, schemaReads, contractsReads }) => {
    const others = entryB === SCHEMA_B ? OWN_FILE_B : {};
    const files = {
      ...others,
      'd.json': sheetOf('sch_d'),
      ...own,
    };
    const world = await createWorld('memory', [SCHEMA_A, entryB, SCHEMA_D], files);
    const project = await world.inMemory();

    for (const name of unread) {
      world.storage.failOn('readBytes', { match: world.path(name), times: Infinity });
    }

    unwrap(await deleteSchema({ adapter: world.storage, project }, 'sch_a', at));
    expect(world.readsOf('project.json')).toBe(1);
    // "not more than": the exact number is what these states give
    expect(world.readsOf(`schemas/${SHEET_FILE_A}`)).toBe(schemaReads);
    expect(world.readsOf(`schemas/${CONTRACTS_PATH_A}`)).toBe(contractsReads);
    const otherReads = world
      .calls()
      .filter((call) => /^read/.test(call) && call.includes('schemas/'))
      .filter((call) => !PAIR.some((file) => call.endsWith(` ${file}`)));

    expect(otherReads).toEqual([]);
  });
});

it('S-2 the live schema comes back from the file that was left', async () => {
  const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], SWAPPED);

  await world.drop();
  await world.expectOnly(pick(SWAPPED, [SHEET_FILE_A, 'b.json', 'b.contracts.json']));
  // While its file lies under the name of A, B does not open: the control of the return below
  expect((await loadSchema(world.storage, await world.open(), 'sch_b')).ok).toBe(false);
  await world.storage.inner.remove(world.path('b.json'));
  const left = await world.storage.inner.readBytes(world.path(SHEET_FILE_A));

  await world.storage.inner.remove(world.path(SHEET_FILE_A));
  await world.put('b.json', left);
  const project = await world.open();

  expect(unwrap(await loadSchema(world.storage, project, 'sch_b'))).toEqual(schemaDoc('sch_b'));
  expect(unwrap(await loadContracts({ adapter: world.storage, project }, 'sch_b'))).toEqual({
    kind: 'ours',
    doc: contractsDoc('sch_b'),
  });
});
