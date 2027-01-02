import { describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createScriptedStorage } from '@/storage/testing/scripted-storage';
import { unwrap } from '@/storage/testing/results';
import { SECOND_DAY, THIRD_DAY, clockAt } from '@/storage/testing/clock';
import { isManifestPath } from '@/storage/testing/paths';
import { createSchema, loadSchema, openProject } from '@/storage/projects/index';
import { deepFreeze, setup, names, isSchemaFile } from '@/storage/projects/testing/project-room';

interface ListedSchema {
  slug: string;
  name: string;
  at: string;
}

function listedEntry(id: string, { slug, name, at }: ListedSchema) {
  return { id, file: `schemas/${slug}.json`, name, updatedAt: at };
}

function listedInOrder(firstId: string, secondId: string) {
  return [
    listedEntry(firstId, { slug: 'system-overview', name: 'System Overview', at: SECOND_DAY }),
    listedEntry(secondId, { slug: 'message-exchange', name: 'Message exchange', at: THIRD_DAY }),
  ];
}

describe('createSchema', () => {
  it('adds schemas in creation order, with files named after the titles', async () => {
    const time = clockAt(SECOND_DAY);
    const later = clockAt(THIRD_DAY);
    const { storage, project } = await setup(new MemoryStorage());

    deepFreeze(project);

    const first = unwrap(
      await createSchema({ adapter: storage, project }, 'System Overview', time),
    );
    const second = unwrap(
      await createSchema({ adapter: storage, project: first.project }, 'Message exchange', later),
    );

    expect(project.manifest.schemas).toEqual([]);
    expect(second.project.dir).toBe('/projects/chat-app');
    const listed = listedInOrder(first.schema.id, second.schema.id);

    expect(second.project.manifest).toEqual({
      ...project.manifest,
      updatedAt: THIRD_DAY,
      schemas: listed,
    });
    expect(first.schema.id).toMatch(/^sch_[a-z0-9]{8}$/);
    expect(second.schema.id).not.toBe(first.schema.id);
    expect(first.schema).toEqual({
      formatVersion: 1,
      id: first.schema.id,
      kind: 'architecture',
      name: 'System Overview',
      nodes: [],
      edges: [],
      layout: { nodes: {}, edges: {} },
    });
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([
      'message-exchange.json',
      'system-overview.json',
    ]);
    expect(unwrap(await openProject(storage, project.dir))).toEqual(second.project);
    expect(unwrap(await loadSchema(storage, second.project, first.schema.id))).toEqual(
      first.schema,
    );
  });

  it('a Cyrillic title gives a Latin file name', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Обзор системы', clockAt(SECOND_DAY)),
    );

    expect(created.project.manifest.schemas[0]).toMatchObject({
      file: 'schemas/obzor-sistemy.json',
      name: 'Обзор системы',
    });
  });

  it('a title without usable characters gives the file "schema.json"', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, '???', clockAt(SECOND_DAY)),
    );

    expect(created.project.manifest.schemas[0]?.file).toBe('schemas/schema.json');
  });

  it('two schemas with one title get different files', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const first = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const second = unwrap(
      await createSchema(
        { adapter: storage, project: first.project },
        'Overview',
        clockAt(SECOND_DAY),
      ),
    );

    expect(second.project.manifest.schemas.map((entry) => entry.file)).toEqual([
      'schemas/overview.json',
      'schemas/overview-2.json',
    ]);
  });

  it('a stranger file in schemas/ counts as taken, whatever its case', async () => {
    const { storage, project } = await setup(new MemoryStorage());

    await storage.writeText('/projects/chat-app/schemas/Overview.JSON', 'stranger');
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    expect(created.project.manifest.schemas[0]?.file).toBe('schemas/overview-2.json');
    expect(await storage.readText('/projects/chat-app/schemas/Overview.JSON')).toBe('stranger');
  });

  it('a file named by the manifest counts as taken even when it is missing on disk', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const ghost: Project = {
      dir: project.dir,
      manifest: {
        ...project.manifest,
        schemas: [{ id: 'sch_ghost', file: 'schemas/Ghost.json', name: 'Ghost' }],
      },
    };
    const created = unwrap(
      await createSchema({ adapter: storage, project: ghost }, 'Ghost', clockAt(SECOND_DAY)),
    );

    expect(created.project.manifest.schemas[1]?.file).toBe('schemas/ghost-2.json');
  });

  it('recreates schemas/ when the folder was deleted', async () => {
    const { storage, project } = await setup(new MemoryStorage());

    await storage.remove('/projects/chat-app/schemas');
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    expect(created.project.manifest.schemas[0]?.file).toBe('schemas/overview.json');
  });

  it.each([[''], ['  \t ']])('refuses the title %j and writes nothing', async (title) => {
    const { storage, project } = await setup(new MemoryStorage());
    const before = await storage.readText('/projects/chat-app/project.json');
    const result = await createSchema({ adapter: storage, project }, title, clockAt(SECOND_DAY));

    expect(result).toEqual({
      ok: false,
      error: { code: 'invalid_name', path: '/projects/chat-app' },
    });
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([]);
    expect(await storage.readText('/projects/chat-app/project.json')).toBe(before);
  });

  it('writes the schema file first: when project.json fails, the file is there and the project is unchanged', async () => {
    const { storage, project } = await setup(createScriptedStorage());

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });

    const result = await createSchema(
      { adapter: storage, project },
      'Overview',
      clockAt(SECOND_DAY),
    );

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: '/projects/chat-app/project.json', storageCode: 'io' },
    });
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual(['overview.json']);
    storage.clearFailures();
    expect(unwrap(await openProject(storage, project.dir))).toEqual(project);
  });

  it('when the schema file fails, project.json is not touched and no entry appears', async () => {
    const { storage, project } = await setup(createScriptedStorage());

    storage.failOn('writeText', { match: isSchemaFile, times: Infinity });
    const before = await storage.readText('/projects/chat-app/project.json');

    const result = await createSchema(
      { adapter: storage, project },
      'Overview',
      clockAt(SECOND_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    expect(await storage.readText('/projects/chat-app/project.json')).toBe(before);
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([]);
  });
});

describe('what the window knows of a new sheet', () => {
  it('is the very text that was written', async () => {
    const { storage, project } = await setup(new MemoryStorage());

    const created = await createSchema({ adapter: storage, project }, 'Overview');

    const written = await storage.readText('/projects/chat-app/schemas/overview.json');

    expect(created.sheet).toEqual({ confirmed: written, attempted: null });
  });
});
