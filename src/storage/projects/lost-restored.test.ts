import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { ContractsBase } from '@/common/types/storage/contracts';
import type { Project } from '@/common/types/storage/project';
import { emptySchema } from '@/model';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeContracts, serializeSchema } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { saveContracts, setAsideContracts } from './contracts';
import { createProject, createSchema, deleteSchema, renameSchema, saveSchema } from './projects';

const DIR = '/projects/chat-app';
const MANIFEST = `${DIR}/project.json`;
const SCHEMAS = `${DIR}/schemas`;
const X_FILE = `${SCHEMAS}/x.json`;
const C = `${SCHEMAS}/x.contracts.json`;
const Z_C = `${SCHEMAS}/z.contracts.json`;
const OURS: ContractsBase = { kind: 'ours', file: 'schemas/x.contracts.json' };

type Storage = ScriptedStorage<MemoryStorage>;
type Entry = Project['manifest']['schemas'][number];

const docOf = (schemaId: string, path = '/a'): ContractsFile => ({
  formatVersion: 1,
  schemaId,
  edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path }] },
});

interface World {
  storage: Storage;
  /** The copy of the window: read before anything was changed from outside. */
  project: Project;
  x: SchemaFile;
  z: SchemaFile;
}

async function world(): Promise<World> {
  const storage = new ScriptedStorage(new MemoryStorage());
  const empty = unwrap(await createProject(storage, { root: '/projects', name: 'Chat App' }));
  const first = unwrap(await createSchema({ adapter: storage, project: empty }, 'X'));
  const second = unwrap(await createSchema({ adapter: storage, project: first.project }, 'Z'));

  await storage.writeText(C, serializeContracts(docOf(first.schema.id)));
  await storage.writeText(Z_C, serializeContracts(docOf(second.schema.id, '/z')));
  storage.log.length = 0;

  return { storage, project: second.project, x: first.schema, z: second.schema };
}

const entries = async ({ storage }: World): Promise<Entry[]> =>
  (JSON.parse(await storage.inner.readText(MANIFEST)) as Project['manifest']).schemas;

const ids = async (w: World): Promise<string[]> => (await entries(w)).map((entry) => entry.id);

/** Another writer takes the entry of the schema out of `project.json`. */
async function dropEntry(w: World, id = w.x.id): Promise<void> {
  const raw = JSON.parse(await w.storage.inner.readText(MANIFEST)) as Project['manifest'];
  const schemas = raw.schemas.filter((entry) => entry.id !== id);

  await w.storage.inner.writeText(MANIFEST, JSON.stringify({ ...raw, schemas }));
}

/** The whole of X is deleted elsewhere. */
async function removeX(w: World): Promise<void> {
  await dropEntry(w);
  await w.storage.inner.remove(X_FILE);
  await w.storage.inner.remove(C);
}

/** X is deleted and another schema of the same name has its files. */
async function namesake(w: World): Promise<void> {
  await removeX(w);
  const y = emptySchema({ id: 'sch_y', name: 'X', kind: 'architecture' });

  await w.storage.inner.writeText(X_FILE, serializeSchema(y));
  await w.storage.inner.writeText(C, serializeContracts(docOf('sch_y')));
  const raw = JSON.parse(await w.storage.inner.readText(MANIFEST)) as Project['manifest'];

  raw.schemas.push({ id: 'sch_y', file: 'schemas/x.json', name: 'X', updatedAt: raw.updatedAt });
  await w.storage.inner.writeText(MANIFEST, JSON.stringify(raw));
}

/** Runs `act` right before each of the calls number `calls` of `op` on `path`. */
function before(
  { storage }: World,
  op: 'readText' | 'writeText',
  path: string,
  calls: number[],
  act: () => Promise<void>,
): void {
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
const afterContracts = (w: World, act: () => Promise<void>, calls = [2]): void =>
  before(w, 'readText', MANIFEST, calls, act);

const written = (w: World, path: string): number =>
  w.storage.log.filter((c) => c.op === 'writeText' && c.path === path).length;

const copies = async (w: World): Promise<string[]> =>
  (await w.storage.inner.list(SCHEMAS))
    .map((entry) => entry.name)
    .filter((name) => name.endsWith('.bak.json'));

const save = (w: World, base: ContractsBase = OURS, path = '/new') =>
  saveContracts(
    { adapter: w.storage, project: w.project },
    { schemaId: w.x.id, doc: docOf(w.x.id, path), base },
  );

describe('saveSchema says that the schema was lost', () => {
  it.each([
    ['nothing of it is left', removeX, 'schemas/x.json'],
    ['a namesake holds its files', namesake, 'schemas/x-2.json'],
    [
      'its file does not say whose it is',
      async (w: World) => {
        await dropEntry(w);
        await w.storage.inner.writeText(X_FILE, '<<<<<<< HEAD');
      },
      'schemas/x-2.json',
    ],
  ])('%s: lost, and the entry is one brought back', async (_title, arrange, file) => {
    const w = await world();

    await arrange(w);

    const saved = await saveSchema({ adapter: w.storage, project: w.project }, w.x);

    expect(saved).toMatchObject({ ok: true, isLost: true, restored: [w.x.id] });
    expect((await entries(w)).find((entry) => entry.id === w.x.id)?.file).toBe(file);
  });

  it('a save of a schema that is there says nothing: neither key is there', async () => {
    const w = await world();

    const saved = await saveSchema({ adapter: w.storage, project: w.project }, w.x);

    expect(Object.keys(saved)).toEqual(['ok', 'value']);
  });

  it('only project.json was rolled back: restored, not lost', async () => {
    const w = await world();

    await dropEntry(w);

    const saved = await saveSchema({ adapter: w.storage, project: w.project }, w.x);

    expect(saved).toMatchObject({ ok: true, restored: [w.x.id] });
    expect(saved).not.toHaveProperty('isLost');
  });

  it('the write of the schema file fails: schemaLost without schemaWritten', async () => {
    const w = await world();

    await removeX(w);
    w.storage.failOn('writeText', { match: X_FILE });

    const saved = await saveSchema({ adapter: w.storage, project: w.project }, w.x);

    expect(saved).toMatchObject({ ok: false, error: { code: 'io', isSchemaLost: true } });
    expect(saved).not.toHaveProperty('error.schemaWritten');
  });

  it('the write of project.json fails: schemaLost with schemaWritten', async () => {
    const w = await world();

    await namesake(w);
    w.storage.failOn('writeText', { match: MANIFEST });

    const saved = await saveSchema({ adapter: w.storage, project: w.project }, w.x);

    expect(saved).toMatchObject({
      ok: false,
      error: { isSchemaLost: true, isSchemaWritten: true },
    });
    expect(await ids(w)).not.toContain(w.x.id);
  });

  it('the path is given to another between the two reads: lost', async () => {
    const w = await world();

    before(w, 'readText', MANIFEST, [2], () => namesake(w));

    const saved = await saveSchema({ adapter: w.storage, project: w.project }, w.x);

    expect(saved).toMatchObject({ ok: true, isLost: true });
  });

  it('a failure of a schema that is there carries no schemaLost', async () => {
    const w = await world();

    w.storage.failOn('writeText', { match: X_FILE });

    const saved = await saveSchema({ adapter: w.storage, project: w.project }, w.x);

    expect(saved).not.toHaveProperty('error.schemaLost');
  });
});

describe('the writes of the contracts say that the schema was lost', () => {
  const third = serializeSchema(emptySchema({ id: 'sch_third', name: 'T', kind: 'architecture' }));

  it.each([
    ['schema_not_found', removeX],
    [
      'schema_mismatch',
      async (w: World) => {
        await dropEntry(w);
        await w.storage.inner.writeText(X_FILE, third);
      },
    ],
    ['contracts_path_conflict', namesake],
  ] as const)('%s after the loss carries schemaLost', async (code, arrange) => {
    const w = await world();

    await arrange(w);

    for (const result of [
      await save(w),
      await setAsideContracts({ adapter: w.storage, project: w.project }, w.x.id),
    ]) {
      expect(result).toMatchObject({
        ok: false,
        isWritten: false,
        error: { code, isSchemaLost: true },
      });
    }
  });

  it('the path is given to another between the two reads: the refusal carries schemaLost', async () => {
    const w = await world();

    afterContracts(w, () => namesake(w));

    const result = await save(w);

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
      (w: World) => w.storage.inner.writeText(X_FILE, third),
    ],
    [
      'newer_version',
      'the file of a lost schema is of a newer version',
      async (w: World) => {
        await dropEntry(w);
        await w.storage.inner.writeText(X_FILE, JSON.stringify({ ...w.x, formatVersion: 99 }));
      },
    ],
    [
      'io',
      'the file of a lost schema is not read',
      async (w: World) => {
        await dropEntry(w);
        w.storage.failOn('readBytes', { match: (path) => path === X_FILE });
      },
    ],
    [
      'io',
      'the write of the contracts fails',
      async (w: World) => {
        await dropEntry(w);
        w.storage.failOn('writeText', { match: C });
      },
    ],
  ])('%s without it: %s', async (code, _title, arrange) => {
    const w = await world();

    await arrange(w);

    const result = await save(w);

    expect(result).toMatchObject({ ok: false, error: { code } });
    expect(result).not.toHaveProperty('error.schemaLost');
  });
});

describe('every operation that writes project.json names the entries it brought back', () => {
  const lostZ = async () => {
    const w = await world();

    await dropEntry(w, w.z.id);

    return w;
  };

  it('createSchema: the others, never the new one', async () => {
    const w = await lostZ();

    const created = await createSchema({ adapter: w.storage, project: w.project }, 'New');

    expect(created).toHaveProperty('restored', [w.z.id]);
  });

  it('createSchema with nothing lost has no key', async () => {
    const w = await world();

    const created = await createSchema({ adapter: w.storage, project: w.project }, 'New');

    expect(created).not.toHaveProperty('restored');
  });

  it.each([
    [
      'saveSchema of another',
      (w: World) => saveSchema({ adapter: w.storage, project: w.project }, w.x),
    ],
    [
      'renameSchema of another',
      (w: World) =>
        renameSchema({ adapter: w.storage, project: w.project }, { schemaId: w.x.id, name: 'R' }),
    ],
    ['saveContracts of another', (w: World) => save(w)],
    [
      'setAsideContracts of another',
      (w: World) => setAsideContracts({ adapter: w.storage, project: w.project }, w.x.id),
    ],
  ])('%s', async (_title, run) => {
    const w = await lostZ();

    expect(await run(w)).toMatchObject({ ok: true, restored: [w.z.id] });
  });

  it('deleteSchema of another', async () => {
    const w = await lostZ();

    const deleted = await deleteSchema({ adapter: w.storage, project: w.project }, w.x.id);

    expect(deleted).toMatchObject({ ok: true, restored: [w.z.id] });
  });

  it('without project.json every entry is named: the write creates it (SSD-877)', async () => {
    const w = await world();

    await w.storage.inner.remove(MANIFEST);

    const saved = await saveSchema({ adapter: w.storage, project: w.project }, w.x);

    expect(saved).toMatchObject({ ok: true, restored: [w.x.id, w.z.id] });
    expect(saved).not.toHaveProperty('isLost');
  });
});

describe('an entry comes back only with its contracts in place (FR-21 - FR-23)', () => {
  const dropContracts = async (w: World) => {
    await dropEntry(w);
    await w.storage.inner.remove(C);
  };

  it.each([
    ['the contracts are erased', dropContracts],
    [
      'the contracts are renamed to a copy',
      async (w: World) => {
        await w.storage.inner.writeText(
          `${SCHEMAS}/x.contracts.20260101T000000Z.bak.json`,
          await w.storage.inner.readText(C),
        );
        await dropContracts(w);
      },
    ],
  ])('%s after the write: written again, then the entry comes back', async (_title, act) => {
    const w = await world();

    afterContracts(w, () => act(w));

    const saved = await save(w);

    expect(saved).toMatchObject({ ok: true, restored: [w.x.id] });
    expect(written(w, C)).toBe(2);
    expect(await w.storage.inner.readText(C)).toBe(serializeContracts(docOf(w.x.id, '/new')));
  });

  it('the entry was gone at the first read already: the same', async () => {
    const w = await world();

    await dropEntry(w);
    afterContracts(w, () => w.storage.inner.remove(C));

    expect(await save(w)).toMatchObject({ ok: true, restored: [w.x.id] });
    expect(written(w, C)).toBe(2);
  });

  it('the files are whole: one read more and one write', async () => {
    const w = await world();

    await dropEntry(w);

    expect(await save(w)).toMatchObject({ ok: true, restored: [w.x.id] });
    expect(w.storage.log.filter((c) => c.path === C).map((c) => c.op)).toEqual([
      'writeText',
      'readBytes',
    ]);
  });

  it('the entry is there: no read of the contracts', async () => {
    const w = await world();

    unwrap(await save(w));

    expect(w.storage.log.filter((c) => c.path === C).map((c) => c.op)).toEqual(['writeText']);
  });

  it('the read of the check fails: taken as in place, no repeat (G-36)', async () => {
    const w = await world();

    await dropEntry(w);
    w.storage.failOn('readBytes', { match: (path) => path === C });

    expect(await save(w)).toMatchObject({ ok: true, restored: [w.x.id] });
    expect(written(w, C)).toBe(1);
  });

  it('erased on the repeat too: io on project.json, not written, no entry, no third write', async () => {
    const w = await world();

    // the second read of each of the two runs: after its write of the contracts
    before(w, 'readText', MANIFEST, [2, 4], () => dropContracts(w));

    const result = await save(w);

    expect(result).toMatchObject({
      ok: false,
      isWritten: false,
      isRepeated: true,
      error: { code: 'io', path: MANIFEST },
    });
    expect(result).not.toHaveProperty('error.schemaLost');
    expect(written(w, C)).toBe(2);
    expect(await ids(w)).not.toContain(w.x.id);
  });

  it('project.json fails on the repeat: the contracts written by it are said to be written', async () => {
    const w = await world();

    afterContracts(w, async () => {
      await dropContracts(w);
      w.storage.failOn('writeText', { match: MANIFEST });
    });

    expect(await save(w)).toMatchObject({ ok: false, isWritten: true, error: { code: 'io' } });
    expect(await w.storage.inner.readText(C)).toBe(serializeContracts(docOf(w.x.id, '/new')));
  });
});

describe('what lies at the contracts path on the repeat is read first (FR-24)', () => {
  const placed = async (text: (w: World) => string, base: ContractsBase = OURS) => {
    const w = await world();

    afterContracts(w, async () => {
      await dropEntry(w);
      await w.storage.inner.writeText(C, text(w));
    });
    const result = await save(w, base);

    return { w, result };
  };

  it.each([
    ['another live schema', (w: World) => serializeContracts(docOf(w.z.id, '/z'))],
    [
      'a newer version',
      () => JSON.stringify({ formatVersion: 99, schemaId: 'sch_gone', edges: {} }),
    ],
  ])('%s: refused, the file stays, no copy and no entry', async (title, text) => {
    const { w, result } = await placed(text);

    expect(result).toMatchObject({
      ok: false,
      isWritten: false,
      aside: null,
      error: { code: title === 'a newer version' ? 'newer_version' : 'schema_mismatch' },
    });
    expect(result).not.toHaveProperty('error.schemaLost');
    expect(await w.storage.inner.readText(C)).toBe(text(w));
    expect(await copies(w)).toEqual([]);
    expect(await ids(w)).not.toContain(w.x.id);
  });

  it.each([
    ['a schema that is not there', serializeContracts(docOf('sch_gone'))],
    ['JSON without schemaId', '{"a":1}'],
    ['merge markers', '<<<<<<< HEAD'],
  ])('%s: one copy of those bytes, then the edit', async (_title, text) => {
    const { w, result } = await placed(() => text);

    expect(result).toMatchObject({ ok: true, restored: [w.x.id] });
    const [copy, ...rest] = await copies(w);

    expect(rest).toEqual([]);
    expect(await w.storage.inner.readText(`${SCHEMAS}/${copy!}`)).toBe(text);
    expect(result).toHaveProperty('value.aside', `${SCHEMAS}/${copy!}`);
  });

  it.each([{ kind: 'absent' }, { kind: 'leftover', ownerId: 'sch_gone' }] as ContractsBase[])(
    'base $kind: a live schema is refused on the repeat too',
    async (base) => {
      const w = await world();

      await w.storage.inner.remove(C);
      afterContracts(w, async () => {
        await dropEntry(w);
        await w.storage.inner.writeText(C, serializeContracts(docOf(w.z.id, '/z')));
      });

      expect(await save(w, base)).toMatchObject({ ok: false, error: { code: 'schema_mismatch' } });
    },
  );
});

describe('"Start over" under the same interference (G-40)', () => {
  const BROKEN = 'broken';
  const run = async (then: (w: World) => Promise<void>) => {
    const w = await world();

    await w.storage.inner.writeText(C, BROKEN);
    afterContracts(w, async () => {
      await dropEntry(w);
      await w.storage.inner.remove(C);
      await then(w);
    });
    const result = await setAsideContracts({ adapter: w.storage, project: w.project }, w.x.id);
    const all = await copies(w);

    expect(all).toHaveLength(1);
    expect(await w.storage.inner.readText(`${SCHEMAS}/${all[0]!}`)).toBe(BROKEN);

    return { w, result, copy: `${SCHEMAS}/${all[0]!}` };
  };

  it.each([
    ['the empty file is erased', async () => {}],
    ['the former file is put back', (w: World) => w.storage.inner.writeText(C, BROKEN)],
  ])('%s: an empty file, the first copy and no second', async (_title, then) => {
    const { w, result, copy } = await run(then);

    expect(result).toMatchObject({ ok: true, restored: [w.x.id], value: { aside: copy } });
    expect(JSON.parse(await w.storage.inner.readText(C))).toMatchObject({ edges: {} });
  });

  it('the file of a live schema is put there: refused, the first copy told', async () => {
    let theirs = '';
    const { w, result, copy } = await run(async (w) => {
      theirs = serializeContracts(docOf(w.z.id, '/z'));
      await w.storage.inner.writeText(C, theirs);
    });

    expect(result).toMatchObject({
      ok: false,
      isWritten: false,
      isRepeated: true,
      aside: copy,
      error: { code: 'schema_mismatch' },
    });
    expect(await w.storage.inner.readText(C)).toBe(theirs);
  });
});

describe('a refusal of a call that was not repeated has no `repeated`', () => {
  it.each([
    ['the write of the contracts fails', (w: World) => w.storage.failOn('writeText', { match: C })],
    ['project.json is not read', (w: World) => w.storage.failOn('readText', { match: MANIFEST })],
    [
      'project.json is not written',
      (w: World) => w.storage.failOn('writeText', { match: MANIFEST }),
    ],
  ])('%s', async (_title, arrange) => {
    const w = await world();

    arrange(w);

    for (const result of [
      await save(w),
      await (arrange(w), setAsideContracts({ adapter: w.storage, project: w.project }, w.x.id)),
    ]) {
      expect(result.ok).toBe(false);
      expect(result).not.toHaveProperty('isRepeated');
    }
  });
});

describe('base `unsure` (G-39)', () => {
  const UNSURE: ContractsBase = { kind: 'unsure' };

  it('its own file is read and written over, without a copy', async () => {
    const w = await world();

    unwrap(await save(w, UNSURE));

    expect(w.storage.log.filter((c) => c.path === C).map((c) => c.op)).toEqual([
      'readBytes',
      'writeText',
    ]);
    expect(await copies(w)).toEqual([]);
  });

  it('the file of another live schema is refused and stays', async () => {
    const w = await world();
    const theirs = serializeContracts(docOf(w.z.id, '/z'));

    await w.storage.inner.writeText(C, theirs);

    expect(await save(w, UNSURE)).toMatchObject({
      ok: false,
      isWritten: false,
      error: { code: 'schema_mismatch' },
    });
    expect(await w.storage.inner.readText(C)).toBe(theirs);
  });

  it('a file that does not say whose it is, is copied first', async () => {
    const w = await world();

    await w.storage.inner.writeText(C, '{}');

    unwrap(await save(w, UNSURE));

    expect(await copies(w)).toHaveLength(1);
  });
});

describe('SSD-798: the contracts of a schema that comes back', () => {
  const UNTOUCHED: ContractsBase = { kind: 'unsure', isUntouched: true };
  const newer = (schemaId: string) => JSON.stringify({ ...docOf(schemaId), formatVersion: 99 });
  const bytes = async ({ storage }: World) => storage.inner.readText(C);
  const baks = async ({ storage }: World) =>
    (await storage.inner.list(SCHEMAS)).filter((e) => e.name.endsWith('.bak.json'));
  const save = (w: World, base: ContractsBase, doc = docOf(w.x.id)) =>
    saveContracts({ adapter: w.storage, project: w.project }, { schemaId: w.x.id, doc, base });

  it('untouched: an equal file is not written, and project.json neither', async () => {
    const w = await world();
    const loose = JSON.stringify(docOf(w.x.id));

    await w.storage.inner.writeText(C, loose);
    w.storage.log.length = 0;
    expect(await save(w, UNTOUCHED)).toMatchObject({ ok: true, value: { aside: null } });
    expect(w.storage.log.filter((c) => c.op.startsWith('write'))).toEqual([]);
    expect(await bytes(w)).toBe(loose);
  });

  it('untouched: a differing file of its own is copied first', async () => {
    const w = await world();
    const theirs = serializeContracts(docOf(w.x.id, '/theirs'));

    await w.storage.inner.writeText(C, theirs);
    const result = await save(w, UNTOUCHED);

    expect(result.ok && result.value.aside).not.toBeNull();
    expect(await w.storage.inner.readText((result.ok && result.value.aside) as string)).toBe(
      theirs,
    );
    expect(await bytes(w)).toBe(serializeContracts(docOf(w.x.id)));
  });

  it('untouched: a file of a newer version stays', async () => {
    const w = await world();

    await w.storage.inner.writeText(C, newer(w.x.id));
    expect(await save(w, UNTOUCHED)).toMatchObject({ error: { code: 'newer_version' } });
    expect(await bytes(w)).toBe(newer(w.x.id));
    expect(await baks(w)).toEqual([]);
  });

  it('G-26: a newer file of X beside an absent x.json is refused without the sign', async () => {
    const w = await world();

    await dropEntry(w);
    await w.storage.inner.remove(X_FILE);
    await w.storage.inner.writeText(C, newer(w.x.id));
    const result = await save(w, OURS);

    expect(result).toMatchObject({ ok: false, error: { code: 'newer_version' }, isWritten: false });
    expect(!result.ok && result.error.isSchemaLost).toBeUndefined();
  });

  it('G-29: x.json that does not say whose it is is a lost schema, and stays', async () => {
    const w = await world();

    await dropEntry(w);
    await w.storage.inner.writeText(X_FILE, '<<<<<<< HEAD');
    expect(await save(w, OURS)).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found', isSchemaLost: true },
    });
    expect(await ids(w)).not.toContain(w.x.id);
  });

  it('G-42: an earlier file of X put where the written one lay is written again', async () => {
    const w = await world();

    await dropEntry(w);
    const earlier = await bytes(w);

    afterContracts(w, () => w.storage.inner.writeText(C, earlier));
    const doc = docOf(w.x.id, '/new');

    expect(await save(w, OURS, doc)).toMatchObject({ ok: true });
    expect(await bytes(w)).toBe(serializeContracts(doc));
  });

  it('G-44: the repeat takes the copy of the first run for the same bytes', async () => {
    const w = await world();

    await dropEntry(w);
    await w.storage.inner.writeText(C, 'not json');
    afterContracts(w, () => w.storage.inner.writeText(C, 'not json'));
    const result = await save(w, { kind: 'absent' });

    expect(result).toMatchObject({ ok: true });
    expect((await baks(w)).length).toBe(1);
  });
});

describe('SSD-877: a schema whose file is not there', () => {
  const sheetless = async (also: string[] = []) => {
    const w = await world();

    for (const path of [X_FILE, ...also]) {
      await w.storage.inner.remove(path);
    }

    w.storage.log.length = 0;

    return w;
  };

  const writes = (w: World) => w.storage.log.filter((c) => c.op.startsWith('write'));

  it.each([
    ['the entry is there', [C]],
    ['without project.json', [C, MANIFEST]],
  ])('%s: a save of the contracts and "Start over" are refused as lost', async (_n, also) => {
    const w = await sheetless(also);

    for (const result of [
      await save(w),
      await setAsideContracts({ adapter: w.storage, project: w.project }, w.x.id),
    ]) {
      expect(result).toMatchObject({
        ok: false,
        isWritten: false,
        aside: null,
        error: { code: 'schema_not_found', isSchemaLost: true },
      });
    }

    expect(writes(w)).toEqual([]);
    expect(await copies(w)).toEqual([]);
  });

  it('"Start over" beside its contracts: refused before the copy', async () => {
    const w = await sheetless();

    expect(
      await setAsideContracts({ adapter: w.storage, project: w.project }, w.x.id),
    ).toMatchObject({
      ok: false,
      isWritten: false,
      aside: null,
      error: { code: 'schema_not_found', isSchemaLost: true },
    });
    expect(writes(w)).toEqual([]);
  });

  it.each([
    ['the entry is there', []],
    ['without project.json', [MANIFEST]],
  ])('%s, its contracts lie there: they are written first, as lost', async (_n, also) => {
    const w = await sheetless(also);

    expect(await save(w)).toMatchObject({ ok: true, isLost: true });
    expect(writes(w).map((c) => c.path)).toEqual([C]);
  });

  it.each([
    ['the entry is there', []],
    ['without project.json', [MANIFEST]],
  ])('%s: the save of the schema names it as restored', async (_n, also) => {
    const w = await sheetless(also);

    const saved = await saveSchema({ adapter: w.storage, project: w.project }, w.x);

    expect(saved).toMatchObject({ ok: true });
    expect(saved).not.toHaveProperty('isLost');
    expect((saved.ok && saved.restored)?.toString().split(w.x.id)).toHaveLength(2);
  });

  it.each([
    [
      'the write of project.json fails',
      (w: World) => w.storage.failOn('writeText', { match: MANIFEST }),
      'io',
    ],
    [
      'project.json cannot be read',
      (w: World) => w.storage.inner.writeText(MANIFEST, '<<<<<<< HEAD'),
      'manifest_unreadable',
    ],
  ])('%s after the file: schemaLost', async (_n, arrange, code) => {
    const w = await sheetless();

    await arrange(w);

    expect(await saveSchema({ adapter: w.storage, project: w.project }, w.x)).toMatchObject({
      ok: false,
      error: { code, isSchemaWritten: true, isSchemaLost: true },
    });
  });

  it('the entry is back by the second read: the schema is named all the same', async () => {
    const w = await sheetless();
    const whole = await w.storage.inner.readText(MANIFEST);

    await dropEntry(w);
    before(w, 'readText', MANIFEST, [2], () => w.storage.inner.writeText(MANIFEST, whole));

    expect(await saveSchema({ adapter: w.storage, project: w.project }, w.x)).toMatchObject({
      ok: true,
      isLost: true,
      restored: [w.x.id],
    });
  });

  it('the write of the file fails: nothing was put there, no schemaLost', async () => {
    const w = await sheetless();

    w.storage.failOn('writeText', { match: X_FILE });

    const saved = await saveSchema({ adapter: w.storage, project: w.project }, w.x);

    expect(saved).toMatchObject({ ok: false, error: { code: 'io' } });
    expect(saved).not.toHaveProperty('error.schemaLost');
  });

  it('with every file in place the calls are those of before', async () => {
    const w = await world();
    const calls = () => w.storage.log.splice(0).map((c) => `${c.op} ${c.path.slice(DIR.length)}`);
    const stamped = ['readText /project.json', 'writeText /project.json'];
    const read = ['readText /project.json', 'readBytes /schemas/x.json'];

    unwrap(await save(w));
    expect(calls()).toEqual([...read, 'writeText /schemas/x.contracts.json', ...stamped]);
    unwrap(await saveSchema({ adapter: w.storage, project: w.project }, w.x));
    expect(calls()).toEqual([...read, 'writeText /schemas/x.json', ...stamped]);
  });
});

describe('SSD-877: deleting a schema whose file is named by its own id', () => {
  it.each([
    ['without project.json', true],
    ['with project.json', false],
  ])('%s: the files of another stay, its own go', async (_title, noManifest) => {
    const w = await world();
    const byId = (id: string, suffix: string) => `${SCHEMAS}/x-${id.replace('_', '-')}${suffix}`;

    for (const { schema, owner, isLost } of [
      { schema: w.x, owner: 'sch_third', isLost: false },
      { schema: w.z, owner: w.z.id, isLost: true },
    ]) {
      const file = byId(schema.id, '.json');
      const contracts = byId(schema.id, '.contracts.json');
      const other = emptySchema({ id: owner, name: 'T', kind: 'architecture' });

      await w.storage.inner.writeText(file, serializeSchema(other));
      await w.storage.inner.writeText(contracts, serializeContracts(docOf(owner)));
      const schemas = w.project.manifest.schemas.map((entry) =>
        entry.id === schema.id ? { ...entry, file: file.slice(DIR.length + 1) } : entry,
      );
      const project = { ...w.project, manifest: { ...w.project.manifest, schemas } };

      await w.storage.inner.writeText(MANIFEST, JSON.stringify(project.manifest));

      if (noManifest) {
        await w.storage.inner.remove(MANIFEST);
      }

      unwrap(await deleteSchema({ adapter: w.storage, project }, schema.id));

      expect([await w.storage.inner.exists(file), await w.storage.inner.exists(contracts)]).toEqual(
        [!isLost, !isLost],
      );
    }
  });
});
