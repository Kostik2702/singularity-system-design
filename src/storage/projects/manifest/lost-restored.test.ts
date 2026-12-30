import { describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
import { emptySchema } from '@/model';
import { serializeContracts, serializeSchema } from '@/storage/serialization';
import { setAsideContracts } from '@/storage/projects/contracts/contracts';
import { createSchema, deleteSchema, renameSchema, saveSchema } from '@/storage/projects/projects';
import {
  MANIFEST,
  X_FILE,
  CONTRACTS_PATH,
  docOf,
  type World,
  createWorld,
  entries,
  ids,
  dropEntry,
  before,
  afterContracts,
  save,
} from './testing/lost-room';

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

  it('without project.json every entry is named: the write creates it', async () => {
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
