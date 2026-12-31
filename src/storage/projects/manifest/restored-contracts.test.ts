import { describe, expect, it } from 'vitest';
import type { ContractsBase } from '@/common/types/storage/projects/contracts/contracts';
import { serializeContracts } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { saveContracts, setAsideContracts } from '@/storage/projects/contracts/contracts';
import { unmarkedBase } from '@/storage/testing/contracts-base';
import {
  MANIFEST,
  SCHEMAS,
  X_FILE,
  CONTRACTS_PATH,
  docOf,
  type World,
  createWorld,
  ids,
  dropEntry,
  before,
  afterContracts,
  copies,
  save,
} from './testing/lost-room';

function written(world: World, path: string): number {
  return world.storage.log.filter((call) => call.op === 'writeText' && call.path === path).length;
}

describe('an entry comes back only with its contracts in place', () => {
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
    ).toEqual(['fileMark', 'writeText', 'fileMark', 'readBytes']);
  });

  it('the entry is there: no read of the contracts', async () => {
    const world = await createWorld();

    unwrap(await save(world));

    expect(
      world.storage.log.filter((call) => call.path === CONTRACTS_PATH).map((call) => call.op),
    ).toEqual(['fileMark', 'writeText', 'fileMark']);
  });

  it('the read of the check fails: taken as in place, no repeat', async () => {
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

describe('what lies at the contracts path on the repeat is read first', () => {
  const placed = async (text: (world: World) => string, base?: ContractsBase) => {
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

describe('"Start over" under the same interference', () => {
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

describe('a window that could not ask the mark of the file', () => {
  const unmarked = (world: World) =>
    unmarkedBase(docOf(world.schemaX.id), 'schemas/x.contracts.json');

  it('its own file is read and written over, without a copy', async () => {
    const world = await createWorld();

    unwrap(await save(world, unmarked(world)));

    expect(
      world.storage.log.filter((call) => call.path === CONTRACTS_PATH).map((call) => call.op),
    ).toEqual(['fileMark', 'readBytes', 'fileMark', 'writeText', 'fileMark']);
    expect(await copies(world)).toEqual([]);
  });

  it('the file of another live schema is refused and stays', async () => {
    const world = await createWorld();
    const theirs = serializeContracts(docOf(world.schemaZ.id, '/z'));

    await world.storage.inner.writeText(CONTRACTS_PATH, theirs);

    expect(await save(world, unmarked(world))).toMatchObject({
      ok: false,
      isWritten: false,
      error: { code: 'schema_mismatch' },
    });
    expect(await world.storage.inner.readText(CONTRACTS_PATH)).toBe(theirs);
  });

  it('a file that does not say whose it is, is copied first', async () => {
    const world = await createWorld();

    await world.storage.inner.writeText(CONTRACTS_PATH, '{}');

    unwrap(await save(world, unmarked(world)));

    expect(await copies(world)).toHaveLength(1);
  });
});

describe('the contracts of a schema that comes back', () => {
  const newer = (schemaId: string) => JSON.stringify({ ...docOf(schemaId), formatVersion: 99 });
  const bytes = async ({ storage }: World) => storage.inner.readText(CONTRACTS_PATH);
  const backups = async ({ storage }: World) =>
    (await storage.inner.list(SCHEMAS)).filter((entry) => entry.name.endsWith('.bak.json'));
  const save = (world: World, base: ContractsBase, doc = docOf(world.schemaX.id)) =>
    saveContracts(
      { adapter: world.storage, project: world.project },
      { schemaId: world.schemaX.id, doc, base },
    );
  /** A window that brings the schema back with no edits of its own and has read no file of it. */
  const saveUntouched = (world: World) =>
    saveContracts(
      { adapter: world.storage, project: world.project },
      {
        schemaId: world.schemaX.id,
        doc: docOf(world.schemaX.id),
        base: { kind: 'absent' },
        isUntouched: true,
      },
    );

  it('untouched: an equal file is not written, and project.json neither', async () => {
    const world = await createWorld();
    const loose = JSON.stringify(docOf(world.schemaX.id));

    await world.storage.inner.writeText(CONTRACTS_PATH, loose);
    world.storage.log.length = 0;
    expect(await saveUntouched(world)).toMatchObject({ ok: true, value: { aside: null } });
    expect(world.storage.log.filter((call) => call.op.startsWith('write'))).toEqual([]);
    expect(await bytes(world)).toBe(loose);
  });

  it('untouched: a differing file of its own is copied first', async () => {
    const world = await createWorld();
    const theirs = serializeContracts(docOf(world.schemaX.id, '/theirs'));

    await world.storage.inner.writeText(CONTRACTS_PATH, theirs);
    const result = await saveUntouched(world);

    expect(result.ok && result.value.aside).not.toBeNull();
    expect(await world.storage.inner.readText((result.ok && result.value.aside) as string)).toBe(
      theirs,
    );
    expect(await bytes(world)).toBe(serializeContracts(docOf(world.schemaX.id)));
  });

  it('untouched: a file of a newer version stays', async () => {
    const world = await createWorld();

    await world.storage.inner.writeText(CONTRACTS_PATH, newer(world.schemaX.id));
    expect(await saveUntouched(world)).toMatchObject({ error: { code: 'newer_version' } });
    expect(await bytes(world)).toBe(newer(world.schemaX.id));
    expect(await backups(world)).toEqual([]);
  });

  it('a newer file of X beside an absent x.json is refused without the sign', async () => {
    const world = await createWorld();

    await dropEntry(world);
    await world.storage.inner.remove(X_FILE);
    await world.storage.inner.writeText(CONTRACTS_PATH, newer(world.schemaX.id));
    const result = await save(world, world.base);

    expect(result).toMatchObject({ ok: false, error: { code: 'newer_version' }, isWritten: false });
    expect(!result.ok && result.error.isSchemaLost).toBeUndefined();
  });

  it('x.json that does not say whose it is is a lost schema, and stays', async () => {
    const world = await createWorld();

    await dropEntry(world);
    await world.storage.inner.writeText(X_FILE, '<<<<<<< HEAD');
    expect(await save(world, world.base)).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found', isSchemaLost: true },
    });
    expect(await ids(world)).not.toContain(world.schemaX.id);
  });

  it('an earlier file of X put where the written one lay is written again', async () => {
    const world = await createWorld();

    await dropEntry(world);
    const earlier = await bytes(world);

    afterContracts(world, () => world.storage.inner.writeText(CONTRACTS_PATH, earlier));
    const doc = docOf(world.schemaX.id, '/new');

    expect(await save(world, world.base, doc)).toMatchObject({ ok: true });
    expect(await bytes(world)).toBe(serializeContracts(doc));
  });

  it('the repeat takes the copy of the first run for the same bytes', async () => {
    const world = await createWorld();

    await dropEntry(world);
    await world.storage.inner.writeText(CONTRACTS_PATH, 'not json');
    afterContracts(world, () => world.storage.inner.writeText(CONTRACTS_PATH, 'not json'));
    const result = await save(world, { kind: 'absent' });

    expect(result).toMatchObject({ ok: true });
    expect((await backups(world)).length).toBe(1);
  });
});
