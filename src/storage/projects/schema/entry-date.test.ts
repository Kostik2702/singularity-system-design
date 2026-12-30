import { describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createScriptedStorage } from '@/storage/testing/scripted-storage';
import { unwrap } from '@/storage/testing/results';
import { SECOND_DAY, THIRD_DAY, FOURTH_DAY, clockAt } from '@/storage/testing/clock';
import { isManifestPath } from '@/storage/testing/paths';
import {
  createSchema,
  deleteSchema,
  loadSchema,
  openProject,
  renameSchema,
  saveSchema,
} from '@/storage/projects/index';
import { setup } from '@/storage/projects/testing/project-room';

describe('the date of a schema entry', () => {
  const MANIFEST = '/projects/chat-app/project.json';

  async function twoSchemas<Adapter extends StorageAdapter>(storage: Adapter) {
    const { project } = await setup(storage);
    const first = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const second = unwrap(
      await createSchema(
        { adapter: storage, project: first.project },
        'Messages',
        clockAt(THIRD_DAY),
      ),
    );

    return { storage, project: second.project, first: first.schema, second: second.schema };
  }

  it('createSchema writes updatedAt of the new entry, and the project date equals it', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    expect(created.project.manifest.schemas[0]?.updatedAt).toBe('2026-01-02T03:04:05.000Z');
    expect(created.project.manifest.updatedAt).toBe('2026-01-02T03:04:05.000Z');
    expect(await storage.readText(MANIFEST)).toContain('"updatedAt": "2026-01-02T03:04:05.000Z"\n');
  });

  it('saveSchema changes the date of its own schema only', async () => {
    const { storage, project, first } = await twoSchemas(new MemoryStorage());

    const saved = unwrap(
      await saveSchema({ adapter: storage, project }, first, clockAt(FOURTH_DAY)),
    );

    expect(saved.manifest.schemas.map((entry) => entry.updatedAt)).toEqual([
      '2026-01-04T09:10:11.000Z',
      '2026-01-03T06:07:08.000Z',
    ]);
    expect(unwrap(await openProject(storage, project.dir))).toEqual(saved);
  });

  it('renameSchema changes the date of its own schema only', async () => {
    const { storage, project, first } = await twoSchemas(new MemoryStorage());

    const renamed = unwrap(
      await renameSchema(
        { adapter: storage, project },
        { schemaId: first.id, name: 'Big' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(renamed.manifest.schemas.map((entry) => entry.updatedAt)).toEqual([
      '2026-01-04T09:10:11.000Z',
      '2026-01-03T06:07:08.000Z',
    ]);
  });

  it('deleteSchema leaves the dates of the other schemas alone', async () => {
    const { storage, project, first } = await twoSchemas(new MemoryStorage());

    const next = unwrap(
      await deleteSchema({ adapter: storage, project }, first.id, clockAt(FOURTH_DAY)),
    );

    expect(next.manifest.schemas.map((entry) => entry.updatedAt)).toEqual([
      '2026-01-03T06:07:08.000Z',
    ]);
  });

  it('a project without the field opens as it is; a save gives the field to that schema only', async () => {
    const { storage, project, first } = await twoSchemas(new MemoryStorage());
    const old = JSON.parse(await storage.readText(MANIFEST)) as {
      schemas: Record<string, unknown>[];
    };

    old.schemas.forEach((entry) => delete entry['updatedAt']);
    await storage.writeText(MANIFEST, JSON.stringify(old));

    const opened = unwrap(await openProject(storage, project.dir));

    expect(opened.manifest.schemas.map((entry) => 'updatedAt' in entry)).toEqual([false, false]);

    const saved = unwrap(
      await saveSchema({ adapter: storage, project: opened }, first, clockAt(FOURTH_DAY)),
    );

    expect(saved.manifest.schemas.map((entry) => entry.updatedAt)).toEqual([
      '2026-01-04T09:10:11.000Z',
      undefined,
    ]);
    expect(saved.manifest.schemas[1] && 'updatedAt' in saved.manifest.schemas[1]).toBe(false);
  });

  it('keeps unknown fields of an entry when its date changes', async () => {
    const { storage, project, first } = await twoSchemas(new MemoryStorage());
    const raw = JSON.parse(await storage.readText(MANIFEST)) as {
      schemas: Record<string, unknown>[];
    };

    raw.schemas[0]!['icon'] = 'x';
    await storage.writeText(MANIFEST, JSON.stringify(raw));
    const opened = unwrap(await openProject(storage, project.dir));

    const saved = unwrap(
      await saveSchema({ adapter: storage, project: opened }, first, clockAt(FOURTH_DAY)),
    );

    expect(saved.manifest.schemas[0]).toMatchObject({
      icon: 'x',
      updatedAt: '2026-01-04T09:10:11.000Z',
    });
  });

  it('when project.json cannot be written, renameSchema leaves the old dates on disk', async () => {
    const { storage, project, first } = await twoSchemas(createScriptedStorage());
    const before = await storage.readText(MANIFEST);

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });

    const result = await renameSchema(
      { adapter: storage, project },
      { schemaId: first.id, name: 'Big' },
      clockAt(FOURTH_DAY),
    );

    expect(result.ok).toBe(false);
    storage.clearFailures();
    expect(await storage.readText(MANIFEST)).toBe(before);
    const reopened = unwrap(await openProject(storage, project.dir));

    expect(reopened.manifest.schemas.map((entry) => entry.updatedAt)).toEqual([
      '2026-01-02T03:04:05.000Z',
      '2026-01-03T06:07:08.000Z',
    ]);
  });

  it('when project.json cannot be written, saveSchema returns the error and the file holds the data', async () => {
    const { storage, project, first } = await twoSchemas(createScriptedStorage());
    const before = await storage.readText(MANIFEST);

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });

    const result = await saveSchema(
      { adapter: storage, project },
      { ...first, kind: 'changed' },
      clockAt(FOURTH_DAY),
    );

    expect(result.ok).toBe(false);
    storage.clearFailures();
    expect(await storage.readText(MANIFEST)).toBe(before);
    expect(unwrap(await loadSchema(storage, project, first.id)).kind).toBe('changed');
  });
});
