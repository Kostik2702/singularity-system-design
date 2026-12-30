import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { ContractsBase } from '@/common/types/storage/projects/contracts/contracts';
import type { Project } from '@/common/types/storage/projects/project';
import { emptySchema } from '@/model';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeContracts, serializeSchema } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { saveContracts, setAsideContracts } from '@/storage/projects/contracts/contracts';
import {
  createProject,
  createSchema,
  deleteSchema,
  renameSchema,
  saveSchema,
} from '@/storage/projects/projects';

const DIR = '/projects/chat-app';
const MANIFEST = `${DIR}/project.json`;
const SCHEMAS = `${DIR}/schemas`;
const X_FILE = `${SCHEMAS}/x.json`;
const CONTRACTS_PATH = `${SCHEMAS}/x.contracts.json`;
const CONTRACTS_PATH_Z = `${SCHEMAS}/z.contracts.json`;
const OURS: ContractsBase = { kind: 'ours', file: 'schemas/x.contracts.json' };

type Storage = ScriptedStorage<MemoryStorage>;
type Entry = Project['manifest']['schemas'][number];

function docOf(schemaId: string, path = '/a'): ContractsFile {
  return {
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path }] },
  };
}

interface World {
  storage: Storage;
  project: Project;
  schemaX: SchemaFile;
  schemaZ: SchemaFile;
}

async function createWorld(): Promise<World> {
  const storage = new ScriptedStorage(new MemoryStorage());
  const empty = unwrap(await createProject(storage, { root: '/projects', name: 'Chat App' }));
  const first = unwrap(await createSchema({ adapter: storage, project: empty }, 'X'));
  const second = unwrap(await createSchema({ adapter: storage, project: first.project }, 'Z'));

  await storage.writeText(CONTRACTS_PATH, serializeContracts(docOf(first.schema.id)));
  await storage.writeText(CONTRACTS_PATH_Z, serializeContracts(docOf(second.schema.id, '/z')));
  storage.log.length = 0;

  return { storage, project: second.project, schemaX: first.schema, schemaZ: second.schema };
}

async function entries({ storage }: World): Promise<Entry[]> {
  return (JSON.parse(await storage.inner.readText(MANIFEST)) as Project['manifest']).schemas;
}

async function ids(world: World): Promise<string[]> {
  return (await entries(world)).map((entry) => entry.id);
}

async function dropEntry(world: World, id = world.schemaX.id): Promise<void> {
  const raw = JSON.parse(await world.storage.inner.readText(MANIFEST)) as Project['manifest'];
  const schemas = raw.schemas.filter((entry) => entry.id !== id);

  await world.storage.inner.writeText(MANIFEST, JSON.stringify({ ...raw, schemas }));
}

async function removeX(world: World): Promise<void> {
  await dropEntry(world);
  await world.storage.inner.remove(X_FILE);
  await world.storage.inner.remove(CONTRACTS_PATH);
}

/** X is deleted and another schema of the same name has its files. */
async function namesake(world: World): Promise<void> {
  await removeX(world);
  const schemaY = emptySchema({ id: 'sch_y', name: 'X', kind: 'architecture' });

  await world.storage.inner.writeText(X_FILE, serializeSchema(schemaY));
  await world.storage.inner.writeText(CONTRACTS_PATH, serializeContracts(docOf('sch_y')));
  const raw = JSON.parse(await world.storage.inner.readText(MANIFEST)) as Project['manifest'];

  raw.schemas.push({ id: 'sch_y', file: 'schemas/x.json', name: 'X', updatedAt: raw.updatedAt });
  await world.storage.inner.writeText(MANIFEST, JSON.stringify(raw));
}

interface Hook {
  op: 'readText' | 'writeText';
  path: string;
  calls: number[];
}

/** Runs `act` right before each of the calls number `calls` of `op` on `path`. */
function before({ storage }: World, { op, path, calls }: Hook, act: () => Promise<void>): void {
  const real = storage[op].bind(storage) as (path: string, text?: string) => Promise<unknown>;
  let seen = 0;

  storage[op] = (async (called: string, text?: string) => {
    if (called === path && calls.includes(++seen)) {
      await act();
    }

    return real(called, text);
  }) as never;
}

/** Right after the contracts were written: before the read of `project.json` that stamps them. */
function afterContracts(world: World, act: () => Promise<void>, calls = [2]): void {
  before(world, { op: 'readText', path: MANIFEST, calls }, act);
}

function written(world: World, path: string): number {
  return world.storage.log.filter((call) => call.op === 'writeText' && call.path === path).length;
}

async function copies(world: World): Promise<string[]> {
  return (await world.storage.inner.list(SCHEMAS))
    .map((entry) => entry.name)
    .filter((name) => name.endsWith('.bak.json'));
}

function save(world: World, base: ContractsBase = OURS, path = '/new') {
  return saveContracts(
    { adapter: world.storage, project: world.project },
    { schemaId: world.schemaX.id, doc: docOf(world.schemaX.id, path), base },
  );
}

describe('saveSchema says that the schema was lost', () => {
  it.each([
    ['nothing of it is left', removeX, 'schemas/x.json'],
    ['a namesake holds its files', namesake, 'schemas/x-2.json'],
    [
      'its file does not say whose it is',
      async (world: World) => {
        await dropEntry(world);
        await world.storage.inner.writeText(X_FILE, '<<<<<<< HEAD');
      },
      'schemas/x-2.json',
    ],
  ])('%s: lost, and the entry is one brought back', async (_title, arrange, file) => {
    const world = await createWorld();

    await arrange(world);

    const saved = await saveSchema(
      { adapter: world.storage, project: world.project },
      world.schemaX,
    );

    expect(saved).toMatchObject({ ok: true, isLost: true, restored: [world.schemaX.id] });
    expect((await entries(world)).find((entry) => entry.id === world.schemaX.id)?.file).toBe(file);
  });

  it('a save of a schema that is there says nothing: neither key is there', async () => {
    const world = await createWorld();

    const saved = await saveSchema(
      { adapter: world.storage, project: world.project },
      world.schemaX,
    );

    expect(Object.keys(saved)).toEqual(['ok', 'value']);
  });

  it('only project.json was rolled back: restored, not lost', async () => {
    const world = await createWorld();

    await dropEntry(world);

    const saved = await saveSchema(
      { adapter: world.storage, project: world.project },
      world.schemaX,
    );

    expect(saved).toMatchObject({ ok: true, restored: [world.schemaX.id] });
    expect(saved).not.toHaveProperty('isLost');
  });

  it('the write of the schema file fails: schemaLost without schemaWritten', async () => {
    const world = await createWorld();

    await removeX(world);
    world.storage.failOn('writeText', { match: X_FILE });

    const saved = await saveSchema(
      { adapter: world.storage, project: world.project },
      world.schemaX,
    );

    expect(saved).toMatchObject({ ok: false, error: { code: 'io', isSchemaLost: true } });
    expect(saved).not.toHaveProperty('error.schemaWritten');
  });

  it('the write of project.json fails: schemaLost with schemaWritten', async () => {
    const world = await createWorld();

    await namesake(world);
    world.storage.failOn('writeText', { match: MANIFEST });

    const saved = await saveSchema(
      { adapter: world.storage, project: world.project },
      world.schemaX,
    );

    expect(saved).toMatchObject({
      ok: false,
      error: { isSchemaLost: true, isSchemaWritten: true },
    });
    expect(await ids(world)).not.toContain(world.schemaX.id);
  });

  it('the path is given to another between the two reads: lost', async () => {
    const world = await createWorld();

    before(world, { op: 'readText', path: MANIFEST, calls: [2] }, () => namesake(world));

    const saved = await saveSchema(
      { adapter: world.storage, project: world.project },
      world.schemaX,
    );

    expect(saved).toMatchObject({ ok: true, isLost: true });
  });

  it('a failure of a schema that is there carries no schemaLost', async () => {
    const world = await createWorld();

    world.storage.failOn('writeText', { match: X_FILE });

    const saved = await saveSchema(
      { adapter: world.storage, project: world.project },
      world.schemaX,
    );

    expect(saved).not.toHaveProperty('error.schemaLost');
  });
});

describe('the writes of the contracts say that the schema was lost', () => {
  const third = serializeSchema(emptySchema({ id: 'sch_third', name: 'T', kind: 'architecture' }));

  it.each([
    ['schema_not_found', removeX],
    [
      'schema_mismatch',
      async (world: World) => {
        await dropEntry(world);
        await world.storage.inner.writeText(X_FILE, third);
      },
    ],
    ['contracts_path_conflict', namesake],
  ] as const)('%s after the loss carries schemaLost', async (code, arrange) => {
    const world = await createWorld();

    await arrange(world);

    for (const result of [
      await save(world),
      await setAsideContracts({ adapter: world.storage, project: world.project }, world.schemaX.id),
    ]) {
      expect(result).toMatchObject({
        ok: false,
        isWritten: false,
        error: { code, isSchemaLost: true },
      });
    }
  });

  it('the path is given to another between the two reads: the refusal carries schemaLost', async () => {
    const world = await createWorld();

    afterContracts(world, () => namesake(world));

    const result = await save(world);

    expect(result).toMatchObject({
      ok: false,
      isWritten: false,
      error: { code: 'contracts_path_conflict', isSchemaLost: true },
    });
  });

  it.each([
    [
      'schema_mismatch',
      'the entry is there, the file of the schema is another',
      (world: World) => world.storage.inner.writeText(X_FILE, third),
    ],
    [
      'newer_version',
      'the file of a lost schema is of a newer version',
      async (world: World) => {
        await dropEntry(world);
        await world.storage.inner.writeText(
          X_FILE,
          JSON.stringify({ ...world.schemaX, formatVersion: 99 }),
        );
      },
    ],
    [
      'io',
      'the file of a lost schema is not read',
      async (world: World) => {
        await dropEntry(world);
        world.storage.failOn('readBytes', { match: (path) => path === X_FILE });
      },
    ],
    [
      'io',
      'the write of the contracts fails',
      async (world: World) => {
        await dropEntry(world);
        world.storage.failOn('writeText', { match: CONTRACTS_PATH });
      },
    ],
  ])('%s without it: %s', async (code, _title, arrange) => {
    const world = await createWorld();

    await arrange(world);

    const result = await save(world);

    expect(result).toMatchObject({ ok: false, error: { code } });
    expect(result).not.toHaveProperty('error.schemaLost');
  });
});

describe('every operation that writes project.json names the entries it brought back', () => {
  const lostSchemaZ = async () => {
    const world = await createWorld();

    await dropEntry(world, world.schemaZ.id);

    return world;
  };

  it('createSchema: the others, never the new one', async () => {
    const world = await lostSchemaZ();

    const created = await createSchema({ adapter: world.storage, project: world.project }, 'New');

    expect(created).toHaveProperty('restored', [world.schemaZ.id]);
  });

  it('createSchema with nothing lost has no key', async () => {
    const world = await createWorld();

    const created = await createSchema({ adapter: world.storage, project: world.project }, 'New');

    expect(created).not.toHaveProperty('restored');
  });

  it.each([
    [
      'saveSchema of another',
      (world: World) =>
        saveSchema({ adapter: world.storage, project: world.project }, world.schemaX),
    ],
    [
      'renameSchema of another',
      (world: World) =>
        renameSchema(
          { adapter: world.storage, project: world.project },
          { schemaId: world.schemaX.id, name: 'R' },
        ),
    ],
    ['saveContracts of another', (world: World) => save(world)],
    [
      'setAsideContracts of another',
      (world: World) =>
        setAsideContracts({ adapter: world.storage, project: world.project }, world.schemaX.id),
    ],
  ])('%s', async (_title, run) => {
    const world = await lostSchemaZ();

    expect(await run(world)).toMatchObject({ ok: true, restored: [world.schemaZ.id] });
  });

  it('deleteSchema of another', async () => {
    const world = await lostSchemaZ();

    const deleted = await deleteSchema(
      { adapter: world.storage, project: world.project },
      world.schemaX.id,
    );

    expect(deleted).toMatchObject({ ok: true, restored: [world.schemaZ.id] });
  });

  it('without project.json every entry is named: the write creates it (SSD-877)', async () => {
    const world = await createWorld();

    await world.storage.inner.remove(MANIFEST);

    const saved = await saveSchema(
      { adapter: world.storage, project: world.project },
      world.schemaX,
    );

    expect(saved).toMatchObject({ ok: true, restored: [world.schemaX.id, world.schemaZ.id] });
    expect(saved).not.toHaveProperty('isLost');
  });
});

describe('an entry comes back only with its contracts in place (FR-21 - FR-23)', () => {
  const dropContracts = async (world: World) => {
    await dropEntry(world);
    await world.storage.inner.remove(CONTRACTS_PATH);
  };

  it.each([
    ['the contracts are erased', dropContracts],
    [
      'the contracts are renamed to a copy',
      async (world: World) => {
        await world.storage.inner.writeText(
          `${SCHEMAS}/x.contracts.20260101T000000Z.bak.json`,
          await world.storage.inner.readText(CONTRACTS_PATH),
        );
        await dropContracts(world);
      },
    ],
  ])('%s after the write: written again, then the entry comes back', async (_title, act) => {
    const world = await createWorld();

    afterContracts(world, () => act(world));

    const saved = await save(world);

    expect(saved).toMatchObject({ ok: true, restored: [world.schemaX.id] });
    expect(written(world, CONTRACTS_PATH)).toBe(2);
    expect(await world.storage.inner.readText(CONTRACTS_PATH)).toBe(
      serializeContracts(docOf(world.schemaX.id, '/new')),
    );
  });

  it('the entry was gone at the first read already: the same', async () => {
    const world = await createWorld();

    await dropEntry(world);
    afterContracts(world, () => world.storage.inner.remove(CONTRACTS_PATH));

    expect(await save(world)).toMatchObject({ ok: true, restored: [world.schemaX.id] });
    expect(written(world, CONTRACTS_PATH)).toBe(2);
  });

  it('the files are whole: one read more and one write', async () => {
    const world = await createWorld();

    await dropEntry(world);

    expect(await save(world)).toMatchObject({ ok: true, restored: [world.schemaX.id] });
    expect(
      world.storage.log.filter((call) => call.path === CONTRACTS_PATH).map((call) => call.op),
    ).toEqual(['writeText', 'readBytes']);
  });

  it('the entry is there: no read of the contracts', async () => {
    const world = await createWorld();

    unwrap(await save(world));

    expect(
      world.storage.log.filter((call) => call.path === CONTRACTS_PATH).map((call) => call.op),
    ).toEqual(['writeText']);
  });

  it('the read of the check fails: taken as in place, no repeat (G-36)', async () => {
    const world = await createWorld();

    await dropEntry(world);
    world.storage.failOn('readBytes', { match: (path) => path === CONTRACTS_PATH });

    expect(await save(world)).toMatchObject({ ok: true, restored: [world.schemaX.id] });
    expect(written(world, CONTRACTS_PATH)).toBe(1);
  });

  it('erased on the repeat too: io on project.json, not written, no entry, no third write', async () => {
    const world = await createWorld();

    // The second read of each of the two runs: after its write of the contracts
    before(world, { op: 'readText', path: MANIFEST, calls: [2, 4] }, () => dropContracts(world));

    const result = await save(world);

    expect(result).toMatchObject({
      ok: false,
      isWritten: false,
      isRepeated: true,
      error: { code: 'io', path: MANIFEST },
    });
    expect(result).not.toHaveProperty('error.schemaLost');
    expect(written(world, CONTRACTS_PATH)).toBe(2);
    expect(await ids(world)).not.toContain(world.schemaX.id);
  });

  it('project.json fails on the repeat: the contracts written by it are said to be written', async () => {
    const world = await createWorld();

    afterContracts(world, async () => {
      await dropContracts(world);
      world.storage.failOn('writeText', { match: MANIFEST });
    });

    expect(await save(world)).toMatchObject({ ok: false, isWritten: true, error: { code: 'io' } });
    expect(await world.storage.inner.readText(CONTRACTS_PATH)).toBe(
      serializeContracts(docOf(world.schemaX.id, '/new')),
    );
  });
});

describe('what lies at the contracts path on the repeat is read first (FR-24)', () => {
  const placed = async (text: (world: World) => string, base: ContractsBase = OURS) => {
    const world = await createWorld();

    afterContracts(world, async () => {
      await dropEntry(world);
      await world.storage.inner.writeText(CONTRACTS_PATH, text(world));
    });

    const result = await save(world, base);

    return { world, result };
  };

  it.each([
    ['another live schema', (world: World) => serializeContracts(docOf(world.schemaZ.id, '/z'))],
    [
      'a newer version',
      () => JSON.stringify({ formatVersion: 99, schemaId: 'sch_gone', edges: {} }),
    ],
  ])('%s: refused, the file stays, no copy and no entry', async (title, text) => {
    const { world, result } = await placed(text);

    expect(result).toMatchObject({
      ok: false,
      isWritten: false,
      aside: null,
      error: { code: title === 'a newer version' ? 'newer_version' : 'schema_mismatch' },
    });
    expect(result).not.toHaveProperty('error.schemaLost');
    expect(await world.storage.inner.readText(CONTRACTS_PATH)).toBe(text(world));
    expect(await copies(world)).toEqual([]);
    expect(await ids(world)).not.toContain(world.schemaX.id);
  });

  it.each([
    ['a schema that is not there', serializeContracts(docOf('sch_gone'))],
    ['JSON without schemaId', '{"a":1}'],
    ['merge markers', '<<<<<<< HEAD'],
  ])('%s: one copy of those bytes, then the edit', async (_title, text) => {
    const { world, result } = await placed(() => text);

    expect(result).toMatchObject({ ok: true, restored: [world.schemaX.id] });
    const [copy, ...rest] = await copies(world);

    expect(rest).toEqual([]);
    expect(await world.storage.inner.readText(`${SCHEMAS}/${copy!}`)).toBe(text);
    expect(result).toHaveProperty('value.aside', `${SCHEMAS}/${copy!}`);
  });

  it.each([{ kind: 'absent' }, { kind: 'leftover', ownerId: 'sch_gone' }] as ContractsBase[])(
    'base $kind: a live schema is refused on the repeat too',
    async (base) => {
      const world = await createWorld();

      await world.storage.inner.remove(CONTRACTS_PATH);

      afterContracts(world, async () => {
        await dropEntry(world);
        await world.storage.inner.writeText(
          CONTRACTS_PATH,
          serializeContracts(docOf(world.schemaZ.id, '/z')),
        );
      });

      expect(await save(world, base)).toMatchObject({
        ok: false,
        error: { code: 'schema_mismatch' },
      });
    },
  );
});

describe('"Start over" under the same interference (G-40)', () => {
  const BROKEN = 'broken';
  const run = async (then: (world: World) => Promise<void>) => {
    const world = await createWorld();

    await world.storage.inner.writeText(CONTRACTS_PATH, BROKEN);

    afterContracts(world, async () => {
      await dropEntry(world);
      await world.storage.inner.remove(CONTRACTS_PATH);
      await then(world);
    });

    const result = await setAsideContracts(
      { adapter: world.storage, project: world.project },
      world.schemaX.id,
    );
    const all = await copies(world);

    expect(all).toHaveLength(1);
    expect(await world.storage.inner.readText(`${SCHEMAS}/${all[0]!}`)).toBe(BROKEN);

    return { world, result, copy: `${SCHEMAS}/${all[0]!}` };
  };

  it.each([
    ['the empty file is erased', async () => {}],
    [
      'the former file is put back',
      (world: World) => world.storage.inner.writeText(CONTRACTS_PATH, BROKEN),
    ],
  ])('%s: an empty file, the first copy and no second', async (_title, then) => {
    const { world, result, copy } = await run(then);

    expect(result).toMatchObject({
      ok: true,
      restored: [world.schemaX.id],
      value: { aside: copy },
    });
    expect(JSON.parse(await world.storage.inner.readText(CONTRACTS_PATH))).toMatchObject({
      edges: {},
    });
  });

  it('the file of a live schema is put there: refused, the first copy told', async () => {
    let theirs = '';
    const {
      world: stage,
      result,
      copy,
    } = await run(async (world) => {
      theirs = serializeContracts(docOf(world.schemaZ.id, '/z'));
      await world.storage.inner.writeText(CONTRACTS_PATH, theirs);
    });

    expect(result).toMatchObject({
      ok: false,
      isWritten: false,
      isRepeated: true,
      aside: copy,
      error: { code: 'schema_mismatch' },
    });
    expect(await stage.storage.inner.readText(CONTRACTS_PATH)).toBe(theirs);
  });
});

describe('a refusal of a call that was not repeated has no `repeated`', () => {
  it.each([
    [
      'the write of the contracts fails',
      (world: World) => world.storage.failOn('writeText', { match: CONTRACTS_PATH }),
    ],
    [
      'project.json is not read',
      (world: World) => world.storage.failOn('readText', { match: MANIFEST }),
    ],
    [
      'project.json is not written',
      (world: World) => world.storage.failOn('writeText', { match: MANIFEST }),
    ],
  ])('%s', async (_title, arrange) => {
    const world = await createWorld();

    arrange(world);
    const saved = await save(world);

    arrange(world);
    const setAside = await setAsideContracts(
      { adapter: world.storage, project: world.project },
      world.schemaX.id,
    );

    for (const result of [saved, setAside]) {
      expect(result.ok).toBe(false);
      expect(result).not.toHaveProperty('isRepeated');
    }
  });
});

describe('base `unsure` (G-39)', () => {
  const UNSURE: ContractsBase = { kind: 'unsure' };

  it('its own file is read and written over, without a copy', async () => {
    const world = await createWorld();

    unwrap(await save(world, UNSURE));

    expect(
      world.storage.log.filter((call) => call.path === CONTRACTS_PATH).map((call) => call.op),
    ).toEqual(['readBytes', 'writeText']);
    expect(await copies(world)).toEqual([]);
  });

  it('the file of another live schema is refused and stays', async () => {
    const world = await createWorld();
    const theirs = serializeContracts(docOf(world.schemaZ.id, '/z'));

    await world.storage.inner.writeText(CONTRACTS_PATH, theirs);

    expect(await save(world, UNSURE)).toMatchObject({
      ok: false,
      isWritten: false,
      error: { code: 'schema_mismatch' },
    });
    expect(await world.storage.inner.readText(CONTRACTS_PATH)).toBe(theirs);
  });

  it('a file that does not say whose it is, is copied first', async () => {
    const world = await createWorld();

    await world.storage.inner.writeText(CONTRACTS_PATH, '{}');

    unwrap(await save(world, UNSURE));

    expect(await copies(world)).toHaveLength(1);
  });
});

describe('SSD-798: the contracts of a schema that comes back', () => {
  const UNTOUCHED: ContractsBase = { kind: 'unsure', isUntouched: true };
  const newer = (schemaId: string) => JSON.stringify({ ...docOf(schemaId), formatVersion: 99 });
  const bytes = async ({ storage }: World) => storage.inner.readText(CONTRACTS_PATH);
  const backups = async ({ storage }: World) =>
    (await storage.inner.list(SCHEMAS)).filter((entry) => entry.name.endsWith('.bak.json'));
  const save = (world: World, base: ContractsBase, doc = docOf(world.schemaX.id)) =>
    saveContracts(
      { adapter: world.storage, project: world.project },
      { schemaId: world.schemaX.id, doc, base },
    );

  it('untouched: an equal file is not written, and project.json neither', async () => {
    const world = await createWorld();
    const loose = JSON.stringify(docOf(world.schemaX.id));

    await world.storage.inner.writeText(CONTRACTS_PATH, loose);
    world.storage.log.length = 0;
    expect(await save(world, UNTOUCHED)).toMatchObject({ ok: true, value: { aside: null } });
    expect(world.storage.log.filter((call) => call.op.startsWith('write'))).toEqual([]);
    expect(await bytes(world)).toBe(loose);
  });

  it('untouched: a differing file of its own is copied first', async () => {
    const world = await createWorld();
    const theirs = serializeContracts(docOf(world.schemaX.id, '/theirs'));

    await world.storage.inner.writeText(CONTRACTS_PATH, theirs);
    const result = await save(world, UNTOUCHED);

    expect(result.ok && result.value.aside).not.toBeNull();
    expect(await world.storage.inner.readText((result.ok && result.value.aside) as string)).toBe(
      theirs,
    );
    expect(await bytes(world)).toBe(serializeContracts(docOf(world.schemaX.id)));
  });

  it('untouched: a file of a newer version stays', async () => {
    const world = await createWorld();

    await world.storage.inner.writeText(CONTRACTS_PATH, newer(world.schemaX.id));
    expect(await save(world, UNTOUCHED)).toMatchObject({ error: { code: 'newer_version' } });
    expect(await bytes(world)).toBe(newer(world.schemaX.id));
    expect(await backups(world)).toEqual([]);
  });

  it('G-26: a newer file of X beside an absent x.json is refused without the sign', async () => {
    const world = await createWorld();

    await dropEntry(world);
    await world.storage.inner.remove(X_FILE);
    await world.storage.inner.writeText(CONTRACTS_PATH, newer(world.schemaX.id));
    const result = await save(world, OURS);

    expect(result).toMatchObject({ ok: false, error: { code: 'newer_version' }, isWritten: false });
    expect(!result.ok && result.error.isSchemaLost).toBeUndefined();
  });

  it('G-29: x.json that does not say whose it is is a lost schema, and stays', async () => {
    const world = await createWorld();

    await dropEntry(world);
    await world.storage.inner.writeText(X_FILE, '<<<<<<< HEAD');
    expect(await save(world, OURS)).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found', isSchemaLost: true },
    });
    expect(await ids(world)).not.toContain(world.schemaX.id);
  });

  it('G-42: an earlier file of X put where the written one lay is written again', async () => {
    const world = await createWorld();

    await dropEntry(world);
    const earlier = await bytes(world);

    afterContracts(world, () => world.storage.inner.writeText(CONTRACTS_PATH, earlier));
    const doc = docOf(world.schemaX.id, '/new');

    expect(await save(world, OURS, doc)).toMatchObject({ ok: true });
    expect(await bytes(world)).toBe(serializeContracts(doc));
  });

  it('G-44: the repeat takes the copy of the first run for the same bytes', async () => {
    const world = await createWorld();

    await dropEntry(world);
    await world.storage.inner.writeText(CONTRACTS_PATH, 'not json');
    afterContracts(world, () => world.storage.inner.writeText(CONTRACTS_PATH, 'not json'));
    const result = await save(world, { kind: 'absent' });

    expect(result).toMatchObject({ ok: true });
    expect((await backups(world)).length).toBe(1);
  });
});

describe('SSD-877: a schema whose file is not there', () => {
  const sheetless = async (also: string[] = []) => {
    const world = await createWorld();

    for (const path of [X_FILE, ...also]) {
      await world.storage.inner.remove(path);
    }

    world.storage.log.length = 0;

    return world;
  };

  const writes = (world: World) => world.storage.log.filter((call) => call.op.startsWith('write'));

  it.each([
    ['the entry is there', [CONTRACTS_PATH]],
    ['without project.json', [CONTRACTS_PATH, MANIFEST]],
  ])('%s: a save of the contracts and "Start over" are refused as lost', async (_, also) => {
    const world = await sheetless(also);

    for (const result of [
      await save(world),
      await setAsideContracts({ adapter: world.storage, project: world.project }, world.schemaX.id),
    ]) {
      expect(result).toMatchObject({
        ok: false,
        isWritten: false,
        aside: null,
        error: { code: 'schema_not_found', isSchemaLost: true },
      });
    }

    expect(writes(world)).toEqual([]);
    expect(await copies(world)).toEqual([]);
  });

  it('"Start over" beside its contracts: refused before the copy', async () => {
    const world = await sheetless();

    expect(
      await setAsideContracts({ adapter: world.storage, project: world.project }, world.schemaX.id),
    ).toMatchObject({
      ok: false,
      isWritten: false,
      aside: null,
      error: { code: 'schema_not_found', isSchemaLost: true },
    });
    expect(writes(world)).toEqual([]);
  });

  it.each([
    ['the entry is there', []],
    ['without project.json', [MANIFEST]],
  ])('%s, its contracts lie there: they are written first, as lost', async (_, also) => {
    const world = await sheetless(also);

    expect(await save(world)).toMatchObject({ ok: true, isLost: true });
    expect(writes(world).map((call) => call.path)).toEqual([CONTRACTS_PATH]);
  });

  it.each([
    ['the entry is there', []],
    ['without project.json', [MANIFEST]],
  ])('%s: the save of the schema names it as restored', async (_, also) => {
    const world = await sheetless(also);

    const saved = await saveSchema(
      { adapter: world.storage, project: world.project },
      world.schemaX,
    );

    expect(saved).toMatchObject({ ok: true });
    expect(saved).not.toHaveProperty('isLost');
    expect((saved.ok && saved.restored)?.toString().split(world.schemaX.id)).toHaveLength(2);
  });

  it.each([
    [
      'the write of project.json fails',
      (world: World) => world.storage.failOn('writeText', { match: MANIFEST }),
      'io',
    ],
    [
      'project.json cannot be read',
      (world: World) => world.storage.inner.writeText(MANIFEST, '<<<<<<< HEAD'),
      'manifest_unreadable',
    ],
  ])('%s after the file: schemaLost', async (_, arrange, code) => {
    const world = await sheetless();

    await arrange(world);

    expect(
      await saveSchema({ adapter: world.storage, project: world.project }, world.schemaX),
    ).toMatchObject({
      ok: false,
      error: { code, isSchemaWritten: true, isSchemaLost: true },
    });
  });

  it('the entry is back by the second read: the schema is named all the same', async () => {
    const world = await sheetless();
    const whole = await world.storage.inner.readText(MANIFEST);

    await dropEntry(world);
    before(world, { op: 'readText', path: MANIFEST, calls: [2] }, () =>
      world.storage.inner.writeText(MANIFEST, whole),
    );

    expect(
      await saveSchema({ adapter: world.storage, project: world.project }, world.schemaX),
    ).toMatchObject({
      ok: true,
      isLost: true,
      restored: [world.schemaX.id],
    });
  });

  it('the write of the file fails: nothing was put there, no schemaLost', async () => {
    const world = await sheetless();

    world.storage.failOn('writeText', { match: X_FILE });

    const saved = await saveSchema(
      { adapter: world.storage, project: world.project },
      world.schemaX,
    );

    expect(saved).toMatchObject({ ok: false, error: { code: 'io' } });
    expect(saved).not.toHaveProperty('error.schemaLost');
  });

  it('with every file in place the calls are those of before', async () => {
    const world = await createWorld();
    const calls = () =>
      world.storage.log.splice(0).map((call) => `${call.op} ${call.path.slice(DIR.length)}`);
    const stamped = ['readText /project.json', 'writeText /project.json'];
    const read = ['readText /project.json', 'readBytes /schemas/x.json'];

    unwrap(await save(world));
    expect(calls()).toEqual([...read, 'writeText /schemas/x.contracts.json', ...stamped]);
    unwrap(await saveSchema({ adapter: world.storage, project: world.project }, world.schemaX));
    expect(calls()).toEqual([...read, 'writeText /schemas/x.json', ...stamped]);
  });
});

describe('SSD-877: deleting a schema whose file is named by its own id', () => {
  it.each([
    ['without project.json', true],
    ['with project.json', false],
  ])('%s: the files of another stay, its own go', async (_title, hasNoManifest) => {
    const world = await createWorld();
    const byId = (id: string, suffix: string) => `${SCHEMAS}/x-${id.replace('_', '-')}${suffix}`;

    for (const { schema, owner, isLost } of [
      { schema: world.schemaX, owner: 'sch_third', isLost: false },
      { schema: world.schemaZ, owner: world.schemaZ.id, isLost: true },
    ]) {
      const file = byId(schema.id, '.json');
      const contracts = byId(schema.id, '.contracts.json');
      const other = emptySchema({ id: owner, name: 'T', kind: 'architecture' });

      await world.storage.inner.writeText(file, serializeSchema(other));
      await world.storage.inner.writeText(contracts, serializeContracts(docOf(owner)));
      const schemas = world.project.manifest.schemas.map((entry) =>
        entry.id === schema.id ? { ...entry, file: file.slice(DIR.length + 1) } : entry,
      );
      const project = { ...world.project, manifest: { ...world.project.manifest, schemas } };

      await world.storage.inner.writeText(MANIFEST, JSON.stringify(project.manifest));

      if (hasNoManifest) {
        await world.storage.inner.remove(MANIFEST);
      }

      unwrap(await deleteSchema({ adapter: world.storage, project }, schema.id));

      expect([
        await world.storage.inner.exists(file),
        await world.storage.inner.exists(contracts),
      ]).toEqual([!isLost, !isLost]);
    }
  });
});
