import { describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { unwrap } from '@/storage/testing/results';
import { SECOND_DAY, THIRD_DAY, FOURTH_DAY, clockAt } from '@/storage/testing/clock';
import {
  createSchema,
  deleteSchema,
  loadSchema,
  openProject,
  renameSchema,
  saveSchema,
} from '@/storage/projects/index';
import { deepFreeze, setup } from '@/storage/projects/testing/project-room';

describe('a project.json changed by another writer since this copy was read', () => {
  const MANIFEST = '/projects/chat-app/project.json';

  /** `stale` is writer B's copy: it knows One only. Writer A then adds Two on disk from the same copy. */
  async function writerAAddedTwo<Adapter extends StorageAdapter>(storage: Adapter) {
    const { project: empty } = await setup(storage);
    const one = unwrap(
      await createSchema({ adapter: storage, project: empty }, 'One', clockAt(SECOND_DAY)),
    );
    const stale = one.project;
    const two = unwrap(
      await createSchema({ adapter: storage, project: stale }, 'Two', clockAt(THIRD_DAY)),
    );

    return { storage, stale, one: one.schema, two: two.schema };
  }

  const ids = (project: Project): string[] => project.manifest.schemas.map((entry) => entry.id);
  const onDiskIds = async (storage: StorageAdapter): Promise<string[]> =>
    (JSON.parse(await storage.readText(MANIFEST)) as { schemas: { id: string }[] }).schemas.map(
      (entry) => entry.id,
    );

  it('saveSchema keeps the schema the other writer added, and its file opens', async () => {
    const { storage, stale, one, two } = await writerAAddedTwo(new MemoryStorage());

    deepFreeze(stale);

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project: stale },
        { ...one, kind: 'changed' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(ids(saved)).toEqual([one.id, two.id]);
    expect(await onDiskIds(storage)).toEqual([one.id, two.id]);
    const reopened = unwrap(await openProject(storage, stale.dir));

    expect(reopened).toEqual(saved);
    expect(unwrap(await loadSchema(storage, reopened, two.id))).toEqual(two);
    expect(unwrap(await loadSchema(storage, reopened, one.id)).kind).toBe('changed');
    // The returned project is no longer a stale copy: the next save of the foreign schema works
    const next = unwrap(
      await saveSchema(
        { adapter: storage, project: saved },
        { ...two, kind: 'again' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(ids(next)).toEqual([one.id, two.id]);
  });

  it('renameSchema keeps the schema the other writer added', async () => {
    const { storage, stale, one, two } = await writerAAddedTwo(new MemoryStorage());

    const renamed = unwrap(
      await renameSchema(
        { adapter: storage, project: stale },
        { schemaId: one.id, name: 'Uno' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(renamed.manifest.schemas.map((entry) => entry.name)).toEqual(['Uno', 'Two']);
    expect(await onDiskIds(storage)).toEqual([one.id, two.id]);
    expect(unwrap(await loadSchema(storage, renamed, two.id))).toEqual(two);
  });

  it('createSchema keeps the schema the other writer added, in the order of the disk, the new one last', async () => {
    const { storage, stale, one, two } = await writerAAddedTwo(new MemoryStorage());

    const made = unwrap(
      await createSchema({ adapter: storage, project: stale }, 'Two', clockAt(FOURTH_DAY)),
    );

    expect(ids(made.project)).toEqual([one.id, two.id, made.schema.id]);
    expect(await onDiskIds(storage)).toEqual([one.id, two.id, made.schema.id]);
    const files = made.project.manifest.schemas.map((entry) => entry.file);

    expect(new Set(files).size).toBe(3);
    expect(unwrap(await loadSchema(storage, made.project, two.id))).toEqual(two);
    expect(unwrap(await loadSchema(storage, made.project, made.schema.id))).toEqual(made.schema);
  });

  it('for an entry in both copies the copy in memory wins; unknown fields of the other writer entries stay', async () => {
    const { storage, stale, one, two } = await writerAAddedTwo(new MemoryStorage());
    const raw = JSON.parse(await storage.readText(MANIFEST)) as {
      schemas: Record<string, unknown>[];
    };

    raw.schemas[0]!['name'] = 'Named by A';
    raw.schemas[1]!['icon'] = 'x';
    await storage.writeText(MANIFEST, JSON.stringify(raw));

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project: stale },
        { ...one, name: 'Named by B' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(saved.manifest.schemas[0]).toMatchObject({ id: one.id, name: 'Named by B' });
    expect(saved.manifest.schemas[1]).toMatchObject({ id: two.id, icon: 'x' });
  });

  it('deleteSchema does not bring the deleted entry back (it is still on disk) and keeps the schema the other writer added', async () => {
    const { storage, stale, one, two } = await writerAAddedTwo(new MemoryStorage());
    const createdX = unwrap(
      await createSchema({ adapter: storage, project: stale }, 'Gone', clockAt(THIRD_DAY)),
    );
    // Writer B: knows One and Gone, not Two (A added Two before Gone was made)
    const project: Project = {
      dir: stale.dir,
      manifest: {
        ...createdX.project.manifest,
        schemas: createdX.project.manifest.schemas.filter((entry) => entry.id !== two.id),
      },
    };

    expect(ids(project)).toEqual([one.id, createdX.schema.id]);
    expect(await onDiskIds(storage)).toContain(createdX.schema.id);

    const next = unwrap(
      await deleteSchema({ adapter: storage, project }, createdX.schema.id, clockAt(FOURTH_DAY)),
    );

    expect(ids(next)).toEqual([one.id, two.id]);
    expect(await onDiskIds(storage)).toEqual([one.id, two.id]);
    expect(unwrap(await loadSchema(storage, next, two.id))).toEqual(two);
  });

  it('an entry deleted by this writer earlier does not come back on a later write', async () => {
    const { storage, stale, one, two } = await writerAAddedTwo(new MemoryStorage());
    const afterDelete = unwrap(
      await deleteSchema({ adapter: storage, project: stale }, one.id, clockAt(FOURTH_DAY)),
    );

    expect(ids(afterDelete)).toEqual([two.id]);

    const created = unwrap(
      await createSchema({ adapter: storage, project: afterDelete }, 'Three', clockAt(FOURTH_DAY)),
    );

    expect(ids(created.project)).toEqual([two.id, created.schema.id]);
    expect(ids(created.project)).not.toContain(one.id);
  });

  it.each([
    ['broken JSON', '{not json', 'corrupt'],
    ['not a project', '{"hello":1}', 'corrupt'],
    ['a newer format', JSON.stringify({ formatVersion: 99, schemas: [] }), 'newer_version'],
  ])(
    'a manifest on disk that is %s is not overwritten: saveSchema is refused with manifest_unreadable',
    async (_, text, reason) => {
      const { storage, stale, one } = await writerAAddedTwo(new MemoryStorage());

      await storage.writeText(MANIFEST, text);

      const saved = await saveSchema(
        { adapter: storage, project: stale },
        { ...one, kind: 'changed' },
        clockAt(FOURTH_DAY),
      );

      const error = { code: 'manifest_unreadable', reason, path: MANIFEST };

      if (reason !== 'newer_version') {
        Object.assign(error, { isSchemaWritten: true });
      }

      expect(saved).toEqual({ ok: false, error });
      expect(await storage.readText(MANIFEST)).toBe(text);
    },
  );

  it('a missing manifest is written as before', async () => {
    const { storage, stale, one } = await writerAAddedTwo(new MemoryStorage());

    await storage.remove(MANIFEST);

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project: stale },
        { ...one, kind: 'changed' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(ids(saved)).toEqual([one.id]);
    expect(await onDiskIds(storage)).toEqual([one.id]);
  });
});
