import { describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createScriptedStorage } from '@/storage/testing/scripted-storage';
import { unwrap } from '@/storage/testing/results';
import { SECOND_DAY, THIRD_DAY, FOURTH_DAY, clockAt } from '@/storage/testing/clock';
import { isManifestPath } from '@/storage/testing/paths';
import { createSchema, deleteSchema, loadSchema, openProject } from '@/storage/projects/index';
import { deepFreeze, setup, names } from '@/storage/projects/testing/project-room';

describe('deleteSchema', () => {
  async function twoSchemas<Adapter extends StorageAdapter>(storage: Adapter) {
    const { project } = await setup(storage);
    const first = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const second = unwrap(
      await createSchema(
        { adapter: storage, project: first.project },
        'Messages',
        clockAt(SECOND_DAY),
      ),
    );

    return { storage, project: second.project, first: first.schema, second: second.schema };
  }

  it('removes the entry and the file, keeps the other schema', async () => {
    const { storage, project, first, second } = await twoSchemas(new MemoryStorage());

    deepFreeze(project);

    const next = unwrap(
      await deleteSchema({ adapter: storage, project }, first.id, clockAt(THIRD_DAY)),
    );

    expect(next.manifest.schemas).toEqual([
      { id: second.id, file: 'schemas/messages.json', name: 'Messages', updatedAt: SECOND_DAY },
    ]);
    expect(next.manifest.updatedAt).toBe(THIRD_DAY);
    expect(project.manifest.schemas).toHaveLength(2);
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual(['messages.json']);
    const reopened = unwrap(await openProject(storage, project.dir));

    expect(reopened).toEqual(next);
    expect(unwrap(await loadSchema(storage, reopened, second.id))).toEqual(second);
    expect(await loadSchema(storage, reopened, first.id)).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found', schemaId: first.id },
    });
  });

  it('a unknown id is refused and nothing changes', async () => {
    const { storage, project } = await twoSchemas(new MemoryStorage());
    const before = await storage.readText('/projects/chat-app/project.json');
    const result = await deleteSchema(
      { adapter: storage, project },
      'sch_nope',
      clockAt(THIRD_DAY),
    );

    expect(result).toEqual({
      ok: false,
      error: { code: 'schema_not_found', path: '/projects/chat-app', schemaId: 'sch_nope' },
    });
    expect(await storage.readText('/projects/chat-app/project.json')).toBe(before);
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([
      'messages.json',
      'overview.json',
    ]);
  });

  it('updates project.json first: when it fails, the file is still there and the entry too', async () => {
    const { storage, project, first } = await twoSchemas(createScriptedStorage());

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });

    const result = await deleteSchema({ adapter: storage, project }, first.id, clockAt(THIRD_DAY));

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    storage.clearFailures();
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([
      'messages.json',
      'overview.json',
    ]);
    expect(unwrap(await openProject(storage, project.dir))).toEqual(project);
  });

  it('when removing the file fails, the project is already consistent; the stray file is not reused', async () => {
    const { storage, project, first, second } = await twoSchemas(createScriptedStorage());

    storage.failOn('remove', { times: Infinity });

    const next = unwrap(
      await deleteSchema({ adapter: storage, project }, first.id, clockAt(THIRD_DAY)),
    );

    expect(next.manifest.schemas).toEqual([
      { id: second.id, file: 'schemas/messages.json', name: 'Messages', updatedAt: SECOND_DAY },
    ]);
    expect(unwrap(await openProject(storage, project.dir))).toEqual(next);
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([
      'messages.json',
      'overview.json',
    ]);
    storage.clearFailures();
    const again = unwrap(
      await createSchema({ adapter: storage, project: next }, 'Overview', clockAt(FOURTH_DAY)),
    );

    expect(again.project.manifest.schemas[1]?.file).toBe('schemas/overview-2.json');
  });

  it('works when the file is already gone', async () => {
    const { storage, project, first } = await twoSchemas(new MemoryStorage());

    await storage.remove('/projects/chat-app/schemas/overview.json');
    const next = unwrap(
      await deleteSchema({ adapter: storage, project }, first.id, clockAt(THIRD_DAY)),
    );

    expect(next.manifest.schemas).toHaveLength(1);
  });
});
