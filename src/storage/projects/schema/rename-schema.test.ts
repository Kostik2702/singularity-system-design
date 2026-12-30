import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { StorageError } from '@/storage/errors';
import { createScriptedStorage } from '@/storage/testing/scripted-storage';
import { unwrap } from '@/storage/testing/results';
import { SECOND_DAY, THIRD_DAY, FOURTH_DAY, clockAt } from '@/storage/testing/clock';
import { isManifestPath } from '@/storage/testing/paths';
import {
  createSchema,
  loadSchema,
  openProject,
  renameSchema,
  saveSchema,
} from '@/storage/projects/index';
import { deepFreeze, setup, names, isSchemaFile } from '@/storage/projects/testing/project-room';

describe('renameSchema', () => {
  it('changes the name in the manifest and in the file, and keeps the file name', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const first = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    deepFreeze(first.project);

    const renamed = unwrap(
      await renameSchema(
        { adapter: storage, project: first.project },
        { schemaId: first.schema.id, name: 'Обзор системы' },
        clockAt(THIRD_DAY),
      ),
    );

    expect(renamed.manifest.schemas).toEqual([
      {
        id: first.schema.id,
        file: 'schemas/overview.json',
        name: 'Обзор системы',
        updatedAt: THIRD_DAY,
      },
    ]);
    expect(renamed.manifest.updatedAt).toBe(THIRD_DAY);
    expect(first.project.manifest.schemas[0]?.name).toBe('Overview');
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual(['overview.json']);
    const reopened = unwrap(await openProject(storage, project.dir));

    expect(reopened).toEqual(renamed);
    expect(unwrap(await loadSchema(storage, reopened, first.schema.id)).name).toBe('Обзор системы');
  });

  it('keeps nodes and unknown fields of the schema', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const edited = {
      ...created.schema,
      nodes: [{ id: 'n_a', type: 'service', name: 'API', futureField: 7 }],
      layout: { nodes: { n_a: { x: 1, y: 2 } }, edges: {} },
      extra: { keep: true },
    } as SchemaFile;
    const saved = unwrap(
      await saveSchema({ adapter: storage, project: created.project }, edited, clockAt(THIRD_DAY)),
    );

    const renamed = unwrap(
      await renameSchema(
        { adapter: storage, project: saved },
        { schemaId: edited.id, name: 'New' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(unwrap(await loadSchema(storage, renamed, edited.id))).toEqual({
      ...edited,
      name: 'New',
    });
  });

  it('refuses an unknown id and an empty name, writing nothing', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const before = await storage.readText('/projects/chat-app/project.json');

    expect(
      await renameSchema(
        { adapter: storage, project: created.project },
        { schemaId: 'sch_nope', name: 'X' },
        clockAt(THIRD_DAY),
      ),
    ).toEqual({
      ok: false,
      error: { code: 'schema_not_found', path: '/projects/chat-app', schemaId: 'sch_nope' },
    });
    expect(
      await renameSchema(
        { adapter: storage, project: created.project },
        { schemaId: created.schema.id, name: '  ' },
        clockAt(THIRD_DAY),
      ),
    ).toEqual({
      ok: false,
      error: { code: 'invalid_name', path: '/projects/chat-app' },
    });
    expect(await storage.readText('/projects/chat-app/project.json')).toBe(before);
  });

  it('reports not_found when the schema file is missing', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    await storage.remove('/projects/chat-app/schemas/overview.json');
    const result = await renameSchema(
      { adapter: storage, project: created.project },
      { schemaId: created.schema.id, name: 'X' },
      clockAt(THIRD_DAY),
    );

    expect(result).toEqual({
      ok: false,
      error: { code: 'not_found', path: '/projects/chat-app/schemas/overview.json' },
    });
  });

  it('reports corrupt when the schema file is broken, and leaves it alone', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    await storage.writeText('/projects/chat-app/schemas/overview.json', '{ broken');
    const result = await renameSchema(
      { adapter: storage, project: created.project },
      { schemaId: created.schema.id, name: 'X' },
      clockAt(THIRD_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'corrupt' } });
    expect(await storage.readText('/projects/chat-app/schemas/overview.json')).toBe('{ broken');
  });

  it('when project.json fails, the manifest on disk keeps the old name and every entry still has its file', async () => {
    const { storage, project } = await setup(createScriptedStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });

    const result = await renameSchema(
      { adapter: storage, project: created.project },
      { schemaId: created.schema.id, name: 'New' },
      clockAt(THIRD_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    storage.clearFailures();
    expect(unwrap(await openProject(storage, project.dir))).toEqual(created.project);
    expect(unwrap(await loadSchema(storage, created.project, created.schema.id)).id).toBe(
      created.schema.id,
    );
  });

  it('when project.json fails, the schema file goes back byte for byte, so both names stay the old one', async () => {
    const { storage, project } = await setup(createScriptedStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const file = '/projects/chat-app/schemas/overview.json';
    const raw = `{ "extra": [1,  2],\n${(await storage.readText(file)).trimStart().slice(1)}`;

    await storage.writeText(file, raw);
    const manifestBefore = await storage.readText('/projects/chat-app/project.json');

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });

    const result = await renameSchema(
      { adapter: storage, project: created.project },
      { schemaId: created.schema.id, name: 'New' },
      clockAt(THIRD_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    storage.clearFailures();
    expect(await storage.readText(file)).toBe(raw);
    expect(await storage.readText('/projects/chat-app/project.json')).toBe(manifestBefore);
    const reopened = unwrap(await openProject(storage, project.dir));

    expect(reopened.manifest.schemas[0]?.name).toBe('Overview');
    expect(unwrap(await loadSchema(storage, reopened, created.schema.id)).name).toBe('Overview');
  });

  const BOM = [0xef, 0xbb, 0xbf];

  it.each<[string, (ascii: Uint8Array) => number[]]>([
    ['with a leading BOM', (ascii) => [...BOM, ...ascii]],
    ['without a BOM', (ascii) => [...ascii]],
    [
      'with an invalid UTF-8 byte inside the name',
      (ascii) => {
        const inName = new TextDecoder().decode(ascii).indexOf('Overview') + 1;

        return [...ascii.slice(0, inName), 0xff, ...ascii.slice(inName)];
      },
    ],
  ])('when project.json fails, a schema file %s gets its own bytes back', async (_case, make) => {
    const { storage, project } = await setup(createScriptedStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const file = '/projects/chat-app/schemas/overview.json';
    const bytes = make(await storage.readBytes(file));

    await storage.writeBytes(file, new Uint8Array(bytes));
    storage.failOn('writeText', { match: isManifestPath, times: Infinity });
    const start = storage.log.length;

    const result = await renameSchema(
      { adapter: storage, project: created.project },
      { schemaId: created.schema.id, name: 'New' },
      clockAt(THIRD_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    expect([...(await storage.readBytes(file))]).toEqual(bytes);
    // The new name, then the old bytes back: the file was really replaced in between
    const writes = storage.log
      .slice(start)
      .filter(({ op, path }) => path === file && (op === 'writeText' || op === 'writeBytes'));

    expect(writes).toHaveLength(2);
  });

  it('when the rollback fails too, the original project.json error comes back and nothing throws', async () => {
    const { storage, project } = await setup(createScriptedStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });
    let rollbacks = 0;

    storage.writeBytes = async (path) => {
      if (isSchemaFile(path)) {
        rollbacks += 1;
      }

      throw new StorageError('io', 'injected rollback failure', { path });
    };

    const result = await renameSchema(
      { adapter: storage, project: created.project },
      { schemaId: created.schema.id, name: 'New' },
      clockAt(THIRD_DAY),
    );

    expect(rollbacks).toBe(1);
    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: '/projects/chat-app/project.json', storageCode: 'io' },
    });
  });
});
