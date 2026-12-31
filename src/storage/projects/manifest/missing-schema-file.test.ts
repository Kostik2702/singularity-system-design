import { describe, expect, it } from 'vitest';
import { emptySchema } from '@/model';
import { serializeContracts, serializeSchema } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { setAsideContracts } from '@/storage/projects/contracts/contracts';
import { deleteSchema, saveSchema } from '@/storage/projects/projects';
import {
  DIR,
  MANIFEST,
  SCHEMAS,
  X_FILE,
  CONTRACTS_PATH,
  docOf,
  type World,
  createWorld,
  dropEntry,
  before,
  copies,
  save,
} from './testing/lost-room';

describe('a schema whose file is not there', () => {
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
    expect(calls()).toEqual([
      ...read,
      'fileMark /schemas/x.contracts.json',
      'writeText /schemas/x.contracts.json',
      'fileMark /schemas/x.contracts.json',
      ...stamped,
    ]);
    unwrap(await saveSchema({ adapter: world.storage, project: world.project }, world.schemaX));
    expect(calls()).toEqual([...read, 'writeText /schemas/x.json', ...stamped]);
  });
});

describe('deleting a schema whose file is named by its own id', () => {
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
