import { describe, expect, it } from 'vitest';
import { createScriptedStorage } from '@/storage/testing/scripted-storage';
import { unwrap } from '@/storage/testing/results';
import { SECOND_DAY, THIRD_DAY, clockAt } from '@/storage/testing/clock';
import {
  createSchema,
  deleteSchema,
  loadSchema,
  renameSchema,
  saveSchema,
} from '@/storage/projects/index';
import { setup, names } from '@/storage/projects/testing/project-room';

describe('the id inside the schema file, with the entry whole', () => {
  const MANIFEST = '/projects/chat-app/project.json';

  async function createWorld() {
    const { storage, project: empty } = await setup(createScriptedStorage());
    const { project, schema } = unwrap(
      await createSchema({ adapter: storage, project: empty }, 'Orders', clockAt(SECOND_DAY)),
    );
    const path = `/projects/chat-app/${project.manifest.schemas[0]!.file}`;
    const save = () =>
      saveSchema({ adapter: storage, project }, { ...schema, name: 'Edited' }, clockAt(THIRD_DAY));
    const files = async () => {
      const paths = (await names(storage, '/projects/chat-app/schemas')).map(
        (name) => `/projects/chat-app/schemas/${name}`,
      );

      const isManifestPresent = await storage.exists(MANIFEST);

      if (isManifestPresent) {
        paths.push(MANIFEST);
      }

      return Promise.all(
        paths.map(async (filePath) => [filePath, await storage.readText(filePath)]),
      );
    };

    const holding = (patch: object) =>
      storage.writeText(path, JSON.stringify({ ...schema, ...patch }));

    return { storage, project, schema, path, save, files, holding };
  }

  it.each([
    ['another schema', (id: string) => ({ id: `${id}x` }), 'schema_mismatch'],
    ['the id in another case', (id: string) => ({ id: id.toUpperCase() }), 'schema_mismatch'],
    [
      'another schema of a newer format',
      () => ({ id: 'sch_other', formatVersion: 2 }),
      'schema_mismatch',
    ],
    ['this schema in a newer format', () => ({ formatVersion: 2 }), 'newer_version'],
  ])('the file holds %s: the save is refused, nothing is written', async (_, patch, code) => {
    for (const manifest of ['whole', 'absent']) {
      const world = await createWorld();

      await world.holding(patch(world.schema.id));

      if (manifest === 'absent') {
        await world.storage.remove(MANIFEST);
      }

      const before = await world.files();

      expect(await world.save(), manifest).toMatchObject({
        ok: false,
        error: { code, path: world.path },
      });
      expect(await world.files(), manifest).toEqual(before);
    }
  });

  it('a file that cannot be read: io, nothing is written', async () => {
    const world = await createWorld();
    const before = await world.files();

    world.storage.failOn('readBytes', { match: (filePath) => filePath === world.path });
    expect(await world.save()).toMatchObject({
      ok: false,
      error: { code: 'io', path: world.path },
    });
    expect(await world.files()).toEqual(before);
  });

  it.each(['not JSON', '{}', '{"id":""}', '{"id":1}', '{"id":"a\uFFFD"}', null])(
    'a file that does not tell its owner (%s) is written',
    async (content) => {
      const world = await createWorld();

      if (content === null) {
        await world.storage.remove(world.path);
      } else {
        await world.storage.writeText(world.path, content);
      }

      unwrap(await world.save());
      expect(unwrap(await loadSchema(world.storage, world.project, world.schema.id)).name).toBe(
        'Edited',
      );
    },
  );

  it('one read of the schema file and two of project.json', async () => {
    const world = await createWorld();

    world.storage.log.length = 0;
    unwrap(await world.save());
    expect(world.storage.log).toEqual([
      { op: 'readText', path: MANIFEST },
      { op: 'readBytes', path: world.path },
      { op: 'writeText', path: world.path },
      { op: 'readText', path: MANIFEST },
      { op: 'writeText', path: MANIFEST },
    ]);
  });

  it('a rename of a schema whose file holds another is refused, nothing is written', async () => {
    const world = await createWorld();

    await world.holding({ id: 'sch_other' });
    const before = await world.files();

    expect(
      await renameSchema(
        { adapter: world.storage, project: world.project },
        { schemaId: world.schema.id, name: 'New' },
        clockAt(THIRD_DAY),
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'schema_mismatch', path: world.path, schemaId: 'sch_other' },
    });
    expect(await world.files()).toEqual(before);
  });

  it.each([
    ['another', { id: 'sch_other', schemaId: 'sch_other', removed: false }],
    ['unknown', { id: '', schemaId: 'no-id', removed: false }],
    ['of the deleted schema', { id: null, schemaId: null, removed: true }],
  ])(
    'deletion of a schema whose entry is gone: files that are %s',
    async (_, { id, schemaId, removed }) => {
      const world = await createWorld();
      const contractsPath = world.path.replace(/json$/, 'contracts.json');

      await world.holding({ id: id ?? world.schema.id });
      await world.storage.writeText(
        contractsPath,
        schemaId === 'no-id' ? '{}' : JSON.stringify({ schemaId: schemaId ?? world.schema.id }),
      );
      const raw = JSON.parse(await world.storage.readText(MANIFEST)) as object;

      await world.storage.writeText(MANIFEST, JSON.stringify({ ...raw, schemas: [] }));

      unwrap(
        await deleteSchema(
          { adapter: world.storage, project: world.project },
          world.schema.id,
          clockAt(THIRD_DAY),
        ),
      );
      expect(await world.storage.exists(world.path)).toBe(!removed);
      expect(await world.storage.exists(contractsPath)).toBe(!removed);
    },
  );
});
