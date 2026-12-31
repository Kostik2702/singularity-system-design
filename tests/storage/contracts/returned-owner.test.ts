// @vitest-environment node
// The first write of the contracts of B over the remnant of A, when A is back by then: the file of A is copied first.
// Files are changed past the scripted layer, as another program does.
// See docs/code/storage.md, "Contracts files".
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createTauriStorage } from '@/storage/adapters/tauri';
import { fake } from '@/storage/adapters/tauri/fake-plugin-fs';
import { createProject, loadContracts, openProject, saveContracts } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createDiskBackend } from '@tests/storage/support';
import type { FileTexts } from '@/storage/testing/file-texts';
import { FIRST_DAY, clockAt } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import { utf8Bytes } from '@/storage/testing/bytes';
import { readBase } from '@/storage/testing/contracts-base';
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

const firstDayClock = clockAt(FIRST_DAY);
const saveClock = clockAt('2026-12-24T10:20:30.000Z');
const retryClock = clockAt('2026-12-24T10:21:00.000Z');
const CONTRACTS_PATH = 'b.contracts.json';
const COPY = 'b.contracts.20261224T102030Z.bak.json';

function join(...parts: (string | number[])[]): Uint8Array {
  return Uint8Array.from(
    parts.flatMap((part) => (typeof part === 'string' ? [...utf8Bytes(part)] : part)),
  );
}

/** A contracts file written by hand; `tag` makes the contents of two files differ. */
function contractsText(schemaId: unknown, tag = 'old'): string {
  return `{\n  "formatVersion": 1,\n  "schemaId": ${JSON.stringify(schemaId)},\n  "edges": {\n    "e_1": [{ "id": "c_1", "form": "http", "method": "GET", "path": "/${tag}" }]\n  }\n}\n`;
}

const REMNANT = contractsText('sch_a');
/** The contracts of B in the application. */
const OURS = {
  formatVersion: 1,
  schemaId: 'sch_b',
  edges: { e_9: [{ id: 'c_9', form: 'http', method: 'POST', path: '/ours' }] },
};

class MemoryWithIds extends MemoryStorage {
  async fileId(path: string): Promise<string | null> {
    const isPresent = await this.exists(path);

    return isPresent ? `mem:${path}` : null;
  }
}

/** The scripted storage that also hands on `fileId`, where the inner storage has one. */
class Scripted extends ScriptedStorage {
  fileId?: (path: string) => Promise<string | null>;
  constructor(inner: StorageAdapter) {
    super(inner);

    if (inner.fileId !== undefined) {
      this.fileId = (path) => inner.fileId!(path);
    }
  }
}

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
  }
});

type Kind = 'memory' | 'memory with fileId' | 'tauri adapter' | 'disk';
const ALL: Kind[] = ['memory', 'memory with fileId', 'tauri adapter', 'disk'];
const THREE: Kind[] = ['memory', 'tauri adapter', 'disk'];

const SCHEMA_A: ManifestPair = ['sch_a', 'schemas/a2.json'];
const SCHEMA_B: ManifestPair = ['sch_b', 'schemas/b.json'];

class World {
  project!: Project;
  constructor(
    readonly storage: Scripted,
    readonly dir: string,
  ) {}
  path(name: string): string {
    return this.storage.join(this.dir, 'schemas', name);
  }
  get manifest(): string {
    return this.storage.join(this.dir, 'project.json');
  }
  put(name: string, content: string | Uint8Array): Promise<void> {
    return this.storage.inner.writeBytes(
      this.path(name),
      typeof content === 'string' ? utf8Bytes(content) : content,
    );
  }
  /** `project.json` written past the application, as `git pull` would. */
  async entries(entries: readonly ManifestPair[]): Promise<void> {
    const manifest = JSON.parse(await this.storage.inner.readText(this.manifest)) as Record<
      string,
      unknown
    >;

    manifest['schemas'] = entries.map(([id, file]) => ({ id, file, name: `Schema ${id}` }));
    await this.storage.inner.writeText(this.manifest, JSON.stringify(manifest, null, 2));
  }
  async ids(): Promise<string[]> {
    const manifest = JSON.parse(await this.storage.inner.readText(this.manifest)) as {
      schemas: { id: string }[];
    };

    return manifest.schemas.map((schema) => schema.id);
  }
  /** Every file of the project folder, its bytes as latin1 text: equal texts are equal bytes. */
  async tree(): Promise<FileTexts> {
    const out: FileTexts = {};
    const walk = async (dir: string, prefix: string): Promise<void> => {
      for (const entry of await this.storage.inner.list(dir)) {
        const full = this.storage.join(dir, entry.name);

        if (entry.kind === 'dir') {
          await walk(full, `${prefix}${entry.name}/`);
        } else {
          out[`${prefix}${entry.name}`] = raw(await this.storage.inner.readBytes(full));
        }
      }
    };

    await walk(this.dir, '');

    return out;
  }
  async copies(): Promise<string[]> {
    return (await this.storage.inner.list(this.storage.join(this.dir, 'schemas')))
      .map((entry) => entry.name)
      .filter((name) => /\.bak\.json$/i.test(name))
      .sort();
  }
  async raw(name: string): Promise<string> {
    return raw(await this.storage.inner.readBytes(this.path(name)));
  }
  async expectOurs(): Promise<void> {
    expect(JSON.parse(await this.storage.inner.readText(this.path(CONTRACTS_PATH)))).toEqual(OURS);
  }
  count(op: string, path?: string): number {
    return this.storage.log.filter(
      (call) => call.op === op && (path === undefined || call.path === path),
    ).length;
  }
}

function raw(content: string | Uint8Array): string {
  return Buffer.from(typeof content === 'string' ? utf8Bytes(content) : content).toString('latin1');
}

/** A project with B alone, opened by the application. */
async function createWorld(kind: Kind): Promise<World> {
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

  const { dir } = unwrap(await createProject(inner, { root, name: 'Proj' }, firstDayClock));
  const world = new World(new Scripted(inner), dir);

  await world.entries([SCHEMA_B]);
  await world.put('b.json', '{"schema file":"b"}');
  world.project = unwrap(await openProject(world.storage, dir));

  return world;
}

interface Read {
  world: World;
  /** The first write of the contracts of B with the base that the read gave. */
  save(
    options?: Parameters<typeof saveContracts>[2],
    doc?: unknown,
  ): ReturnType<typeof saveContracts>;
}

/** `bytes` lie at the place of the contracts of B and were read as a remnant; the log starts after that. */
async function read(world: World, bytes: string | Uint8Array = REMNANT): Promise<Read> {
  await world.put(CONTRACTS_PATH, bytes);
  const base = unwrap(
    await loadContracts({ adapter: world.storage, project: world.project }, 'sch_b'),
  );

  if (base.kind !== 'leftover') {
    throw new Error(`the read gave ${base.kind}, not a remnant`);
  }

  world.storage.log.length = 0;

  return {
    world,
    save: (options = saveClock, doc = OURS) =>
      saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: 'sch_b', doc: doc as ContractsFile, base },
        options,
      ),
  };
}

async function remnantRead(kind: Kind, bytes?: string | Uint8Array): Promise<Read> {
  return read(await createWorld(kind), bytes);
}

/** A is back: its entry with a schema file of another name, and that file. */
async function bringBack(world: World): Promise<void> {
  await world.put('a2.json', '{"schema file":"a2"}');
  await world.entries([SCHEMA_B, SCHEMA_A]);
}

/** One copy, byte for byte `content`, named in the answer; the contracts of B in their place. */
async function expectCopied(
  world: World,
  saved: { aside: string | null },
  { content, name = COPY }: { content: string | Uint8Array; name?: string },
): Promise<void> {
  expect(saved.aside).toBe(world.path(name));
  expect(await world.copies()).toEqual([name]);
  expect((await world.raw(name)) === raw(content), 'the copy is the file that lay there').toBe(
    true,
  );
  await world.expectOurs();
}

describe.each(ALL)('the owner is back, its contracts go to a copy (%s)', (kind) => {
  it('one copy byte for byte, both schemas in project.json, the copy outlives the next open', async () => {
    const { world, save } = await remnantRead(kind);

    await bringBack(world);
    await expectCopied(world, unwrap(await save()), { content: REMNANT });
    expect((await world.ids()).sort()).toEqual(['sch_a', 'sch_b']);
    expect(await world.raw('a2.json')).toBe('{"schema file":"a2"}');
    expect(await world.raw('b.json')).toBe('{"schema file":"b"}');
    unwrap(await openProject(world.storage, world.dir));
    expect(await world.copies()).toEqual([COPY]);
    expect(await world.raw(COPY)).toBe(raw(REMNANT));
  });
});

describe('the owner is found wherever its entry is and whenever it came', () => {
  it('the write of the schema file of B has already merged A into the project in memory', async () => {
    const { world, save } = await remnantRead('memory');

    await bringBack(world);
    world.project = unwrap(await openProject(world.storage.inner, world.dir));
    expect(world.project.manifest.schemas.map((entry) => entry.id)).toContain('sch_a');
    await expectCopied(world, unwrap(await save()), { content: REMNANT });
  });

  it('the project in memory knows A, project.json does not any more', async () => {
    const { world, save } = await remnantRead('memory');

    await world.entries([SCHEMA_A, SCHEMA_B]);
    world.project = unwrap(await openProject(world.storage.inner, world.dir));
    await world.entries([SCHEMA_B]);
    await expectCopied(world, unwrap(await save()), { content: REMNANT });
  });

  it('A came back after the open and before the read, which still gives a remnant', async () => {
    const world = await createWorld('memory');

    await bringBack(world);
    const { save } = await read(world);

    await expectCopied(world, unwrap(await save()), { content: REMNANT });
  });

  it.each(['first', 'last'])('200 schemas in project.json, A is the %s', async (place) => {
    const { world, save } = await remnantRead('memory');
    const others = Array.from({ length: 198 }, (_, i): ManifestPair => [
      `sch_${i}`,
      `schemas/n${i}.json`,
    ]);

    await world.entries(
      place === 'first' ? [SCHEMA_A, SCHEMA_B, ...others] : [SCHEMA_B, ...others, SCHEMA_A],
    );
    await expectCopied(world, unwrap(await save()), { content: REMNANT });
    expect(await world.ids()).toHaveLength(200);
  });

  it.each(['схема-А', 'sch a', 'toString'])('the id of the owner is "%s"', async (id) => {
    const { world, save } = await remnantRead('memory', contractsText(id));

    await world.entries([SCHEMA_B, [id, 'schemas/a2.json']]);
    await expectCopied(world, unwrap(await save()), { content: contractsText(id) });
  });
});

function ofSize(size: number): Uint8Array {
  const head = '{"formatVersion":1,"edges":{"e_1":[{"id":"c_1","form":"http","path":"/';
  const tail = '"}]},"schemaId":"sch_a"}';
  const bytes = new Uint8Array(size).fill(0x78);

  bytes.set(utf8Bytes(head), 0);
  bytes.set(utf8Bytes(tail), size - tail.length);

  return bytes;
}

describe.each(THREE)('the copy is made of the bytes on disk at the write (%s)', (kind) => {
  it.each<[string, () => Uint8Array]>([
    ['a BOM', () => join([0xef, 0xbb, 0xbf], contractsText('sch_a', 'new'))],
    [
      'bytes that are not UTF-8 in a contract',
      () => {
        const [head, tail] = contractsText('sch_a', '?').split('?') as [string, string];

        return join(head, [0xff, 0xc3, 0x28], tail);
      },
    ],
    [
      'unknown keys and other indents',
      () =>
        utf8Bytes('{"zzz":[1,  2],\r\n\t"schemaId":"sch_a","edges":{ },"formatVersion":1}   \r\n'),
    ],
    ['65 536 bytes', () => ofSize(65_536)],
    ['65 537 bytes', () => ofSize(65_537)],
    ['14 MB, the schemaId is the last key', () => ofSize(14 * 1024 * 1024)],
  ])('%s', async (_name, make) => {
    const { world, save } = await remnantRead(kind);

    await bringBack(world);
    const now = make();

    await world.put(CONTRACTS_PATH, now);
    await expectCopied(world, unwrap(await save()), { content: now });
  });
});

describe('contracts that A already has do not replace the copy', () => {
  it('the remnant goes to a copy, a2.contracts.json is whole', async () => {
    const { world, save } = await remnantRead('memory');

    await bringBack(world);
    await world.put('a2.contracts.json', contractsText('sch_a', 'own'));
    await expectCopied(world, unwrap(await save()), { content: REMNANT });
    expect(await world.raw('a2.contracts.json')).toBe(contractsText('sch_a', 'own'));
  });
});

describe('a file that changed after the read still goes to a copy, the owner is not back', () => {
  it.each([
    ['of another schema that is not in the project', contractsText('sch_x')],
    ['of a third schema that is in the project', contractsText('sch_c')],
    ['of B itself', contractsText('sch_b')],
    ['that is not JSON', '{не json'],
    ['with an empty schemaId', contractsText('')],
    ['where the schemaId is a number', contractsText(7)],
  ])('a file %s', async (_name, now) => {
    const { world, save } = await remnantRead('memory');

    await world.entries([SCHEMA_B, ['sch_c', 'schemas/c.json']]);
    await world.put(CONTRACTS_PATH, now);
    await expectCopied(world, unwrap(await save()), { content: now });
  });
});

describe('the owner is not back, its contracts go to a copy as well', () => {
  it.each<[string, (world: World) => Promise<void>]>([
    ['nothing happened', async () => {}],
    [
      'an unrelated schema was added',
      (world) => world.entries([SCHEMA_B, ['sch_c', 'schemas/c.json']]),
    ],
    ['the id SCH_A was added', (world) => world.entries([SCHEMA_B, ['SCH_A', 'schemas/a2.json']])],
    [
      'the id "sch_a " was added',
      (world) => world.entries([SCHEMA_B, ['sch_a ', 'schemas/a2.json']]),
    ],
  ])('%s', async (_name, change) => {
    const { world, save } = await remnantRead('memory');

    await change(world);
    await expectCopied(world, unwrap(await save()), { content: REMNANT });
  });

  it('A is back and the file is gone: there is nothing to copy', async () => {
    const { world, save } = await remnantRead('memory');

    await bringBack(world);
    await world.storage.inner.remove(world.path(CONTRACTS_PATH));
    expect(unwrap(await save()).aside).toBeNull();
    expect(await world.copies()).toEqual([]);
    await world.expectOurs();
  });
});

const [ID_HEAD, ID_TAIL] = contractsText('sch_a?').split('?') as [string, string];

describe.each(THREE)('the owner cannot be checked, the remnant goes to a copy (%s)', (kind) => {
  it('project.json was removed before the write', async () => {
    const { world, save } = await remnantRead(kind);

    await world.storage.inner.remove(world.manifest);
    await expectCopied(world, unwrap(await save()), { content: REMNANT });
  });

  it.each([
    ['bytes that are not UTF-8', [0xff]],
    ['the character U+FFFD itself', [0xef, 0xbf, 0xbd]],
  ])('the schemaId holds %s', async (_name, bad) => {
    const bytes = join(ID_HEAD, bad, ID_TAIL);
    const { world, save } = await remnantRead(kind, bytes);

    await expectCopied(world, unwrap(await save()), { content: bytes });
  });
});

describe.each(THREE)(
  'the copy is not made, the folder of the project is as it was (%s)',
  (kind) => {
    it.each(['list', 'writeBytes'] as const)('%s fails', async (op) => {
      const { world, save } = await remnantRead(kind);

      await bringBack(world);
      const before = await world.tree();

      world.storage.failOn(op);
      const failed = await save();

      expect(failed).toMatchObject({
        ok: false,
        error: { code: 'io' },
        isWritten: false,
        aside: null,
      });
      expect(await world.tree()).toEqual(before);
      // The control: the next write goes through, with the copy
      await expectCopied(world, unwrap(await save()), { content: REMNANT });
    });
  },
);

describe('the repeat after the contracts file itself was not written', () => {
  async function failedOnce(): Promise<Read> {
    const remnant = await remnantRead('memory');

    await bringBack(remnant.world);
    remnant.world.storage.failOn('writeText', { match: remnant.world.path(CONTRACTS_PATH) });
    expect(await remnant.save()).toMatchObject({
      ok: false,
      isWritten: false,
      aside: remnant.world.path(COPY),
    });
    expect(await remnant.world.raw(CONTRACTS_PATH)).toBe(raw(REMNANT));
    expect(await remnant.world.raw(COPY)).toBe(raw(REMNANT));

    return remnant;
  }

  const again = (world: World) => ({ ...retryClock, reuseAside: world.path(COPY) });

  it('A is still there, the copy is used again and told', async () => {
    const { world, save } = await failedOnce();

    await expectCopied(world, unwrap(await save(again(world))), { content: REMNANT });
  });

  it('A left the project again, the copy is used again and told, no new one', async () => {
    const { world, save } = await failedOnce();

    await world.entries([SCHEMA_B]);
    await expectCopied(world, unwrap(await save(again(world))), { content: REMNANT });
  });
});

describe('the refusals of before come first, no copy and no write', () => {
  const refusals: [string, string, (world: World) => Promise<void> | void, unknown?][] = [
    [
      'the entries of A and B have one file',
      'manifest_unreadable',
      (world) => world.entries([SCHEMA_B, ['sch_a', 'schemas/b.json']]),
    ],
    [
      'only A in project.json, with the file of B',
      'contracts_path_conflict',
      (world) => world.entries([['sch_a', 'schemas/b.json']]),
    ],
    [
      'A has the file schemas/B.json',
      'contracts_path_conflict',
      (world) => world.entries([SCHEMA_B, ['sch_a', 'schemas/B.json']]),
    ],
    [
      'A has the file schemas/b',
      'contracts_path_conflict',
      (world) => world.entries([SCHEMA_B, ['sch_a', 'schemas/b']]),
    ],
    [
      'a schema with the reserved id constructor was added too',
      'manifest_unreadable',
      (world) => world.entries([SCHEMA_B, SCHEMA_A, ['constructor', 'schemas/c.json']]),
    ],
    [
      'project.json is not JSON',
      'manifest_unreadable',
      (world) => world.storage.inner.writeText(world.manifest, '{не json'),
    ],
    [
      'project.json cannot be read',
      'manifest_unreadable',
      (world) => world.storage.failOn('readText', { match: world.manifest }),
    ],
    [
      'the remnant is of a newer version now',
      'newer_version',
      (world) => world.put(CONTRACTS_PATH, '{"formatVersion":2,"schemaId":"sch_a","edges":{}}'),
    ],
    [
      'the contracts file cannot be read',
      'io',
      (world) => world.storage.failOn('readBytes', { match: world.path(CONTRACTS_PATH) }),
    ],
    [
      'the document is of another schema',
      'schema_mismatch',
      () => {},
      { ...OURS, schemaId: 'sch_other' },
    ],
  ];

  it.each(refusals.map(([name, code, wrong, doc]) => [name, code, { wrong, doc }] as const))(
    '%s: %s',
    async (_name, code, { wrong, doc = OURS }) => {
      const { world, save } = await remnantRead('memory');

      await bringBack(world);
      await wrong(world);
      const before = await world.tree();
      const failed = await save(saveClock, doc);

      expect(failed).toMatchObject({ ok: false, error: { code }, isWritten: false, aside: null });
      expect(await world.tree()).toEqual(before);
    },
  );
});

describe.each<Kind>(['memory', 'disk'])(
  'a taken name of the copy is not written over (%s)',
  (kind) => {
    const SECOND = COPY.replace('Z.', 'Z-2.');
    const THIRD = COPY.replace('Z.', 'Z-3.');

    it.each([
      [[COPY], SECOND],
      [['B.CONTRACTS.20261224t102030z.BAK.JSON'], SECOND],
      [[COPY, SECOND], THIRD],
    ])('taken: %s', async (taken, name) => {
      const { world, save } = await remnantRead(kind);

      await bringBack(world);

      for (const [i, one] of taken.entries()) {
        await world.put(one, `taken ${i}`);
      }

      expect(unwrap(await save()).aside).toBe(world.path(name));
      expect(await world.copies()).toEqual([...taken, name].sort());
      expect(await world.raw(name)).toBe(raw(REMNANT));

      for (const [i, one] of taken.entries()) {
        expect(await world.raw(one)).toBe(`taken ${i}`);
      }

      await world.expectOurs();
    });
  },
);

describe('no more calls to the disk than promised', () => {
  const remnants = [
    ['a remnant, A is not back', false, 1, 1, 1],
    ['a remnant, A is back', true, 1, 1, 1],
  ] as const;

  it.each(
    remnants.map(
      ([name, isBack, file, folder, copy]) => [name, { isBack, file, folder, copy }] as const,
    ),
  )('%s', async (_name, { isBack, file, folder, copy }) => {
    const { world, save } = await remnantRead('memory');

    if (isBack) {
      await bringBack(world);
    }

    unwrap(await save());
    expect(world.count('readText', world.manifest)).toBe(2);
    expect(
      world.count('readBytes', world.path(CONTRACTS_PATH)) +
        world.count('readText', world.path(CONTRACTS_PATH)),
    ).toBe(file);
    expect(world.count('list')).toBe(folder);
    expect(world.count('writeBytes')).toBe(copy);
    // The file of the schema is read once
    expect(world.count('readBytes', world.path('b.json'))).toBe(1);
    // Asked before the read, before the write and after it
    expect(world.count('fileMark', world.path(CONTRACTS_PATH))).toBe(3);
    // And nothing beside them: the contracts and the stamp
    expect(world.storage.log).toHaveLength(2 + 1 + file + folder + copy + 3 + 2);
  });

  it('the own file of B: its contracts are not read again', async () => {
    const world = await createWorld('memory');

    await bringBack(world);
    await world.put(CONTRACTS_PATH, contractsText('sch_b'));
    const base = await readBase(world.storage, world.project, 'sch_b');

    expect(base.kind).toBe('ours');
    world.storage.log.length = 0;
    const saved = await saveContracts(
      { adapter: world.storage, project: world.project },
      { schemaId: 'sch_b', doc: OURS as ContractsFile, base },
      saveClock,
    );

    expect(unwrap(saved).aside).toBeNull();
    expect(world.count('readText', world.manifest)).toBe(2);
    // The file of the schema is read once, and no other one
    expect(world.count('readBytes', world.path('b.json'))).toBe(1);
    expect(world.count('readBytes') + world.count('list') + world.count('writeBytes')).toBe(1);
    expect(world.count('readText', world.path(CONTRACTS_PATH))).toBe(0);
    // Right before the write and right after it: the same mark, so nothing is read
    expect(world.count('fileMark', world.path(CONTRACTS_PATH))).toBe(2);
    await world.expectOurs();
  });
});
