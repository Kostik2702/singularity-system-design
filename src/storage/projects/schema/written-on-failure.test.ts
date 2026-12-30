import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { ScriptedStorage, createScriptedStorage } from '@/storage/testing/scripted-storage';
import { unwrap } from '@/storage/testing/results';
import { SECOND_DAY, THIRD_DAY, clockAt } from '@/storage/testing/clock';
import { isManifestPath } from '@/storage/testing/paths';
import { createSchema, saveSchema } from '@/storage/projects/index';
import { setup } from '@/storage/projects/testing/project-room';

interface CallPoint {
  op: 'readText' | 'writeText';
  file: string;
  number: number;
}

// `isSchemaWritten` is said exactly when this save wrote a file of the schema and then failed.
describe('saveSchema tells whether the schema file was written before it failed', () => {
  const DIR = '/projects/chat-app';
  const MANIFEST = `${DIR}/project.json`;

  type Storage = ScriptedStorage<MemoryStorage>;
  interface Entry {
    id: string;
    file: string;
    name: string;
  }

  async function createWorld() {
    const { storage, project } = await setup(createScriptedStorage());
    const made = unwrap(
      await createSchema({ adapter: storage, project }, 'x', clockAt(SECOND_DAY)),
    );
    const path = `${DIR}/schemas/x.json`;
    const edited: SchemaFile = { ...made.schema, name: 'Edited' };

    return {
      storage,
      project: made.project,
      id: made.schema.id,
      path,
      before: await storage.readText(path),
      save: () =>
        saveSchema({ adapter: storage, project: made.project }, edited, clockAt(THIRD_DAY)),
    };
  }

  const textOf = (storage: Storage, file: string): Promise<string> =>
    storage.inner.readText(`${DIR}/${file}`);
  const rewrite = async (storage: Storage, patch: (schemas: Entry[]) => Entry[]): Promise<void> => {
    const raw = JSON.parse(await storage.inner.readText(MANIFEST)) as { schemas: Entry[] };

    await storage.inner.writeText(
      MANIFEST,
      JSON.stringify({ ...raw, schemas: patch(raw.schemas) }),
    );
  };

  /** Runs `act` right before the call number `number` of `op` on `file` (of the project folder). */
  const before = (
    storage: Storage,
    { op, file, number }: CallPoint,
    act: () => Promise<void>,
  ): void => {
    const real = storage[op].bind(storage) as (path: string, text?: string) => Promise<unknown>;
    let calls = 0;

    storage[op] = (async (path: string, text?: string) => {
      if (path === `${DIR}/${file}` && ++calls === number) {
        await act();
      }

      return real(path, text);
    }) as never;
  };

  it('the write of project.json fails: io with the flag, the file is new', async () => {
    const world = await createWorld();

    world.storage.failOn('writeText', { match: isManifestPath });

    const result = await world.save();

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: MANIFEST, storageCode: 'io', isSchemaWritten: true },
    });
    expect(await world.storage.readText(world.path)).toContain('Edited');
  });

  it.each([
    ['newer', JSON.stringify({ formatVersion: 99, schemas: [] }), 'newer_version'],
    ['broken', '{not json', 'corrupt'],
  ])(
    'project.json turns %s after the schema file is written: the flag, the file is new',
    async (_, text, reason) => {
      const world = await createWorld();

      before(world.storage, { op: 'readText', file: 'project.json', number: 2 }, () =>
        world.storage.inner.writeText(MANIFEST, text),
      );

      const result = await world.save();

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'manifest_unreadable', reason, isSchemaWritten: true },
      });
      expect(result).not.toHaveProperty('error.schemaMoved');
      expect(await world.storage.readText(world.path)).toContain('Edited');
    },
  );

  it.each([
    ['the schema file cannot be written', 'writeText'],
    ['the schema file cannot be read', 'readBytes'],
  ] as const)('%s: no flag, the file is as it was', async (_, op) => {
    const world = await createWorld();

    world.storage.failOn(op, { match: (path) => path === world.path });

    const result = await world.save();

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: world.path, storageCode: 'io' },
    });
    expect(await world.storage.readText(world.path)).toBe(world.before);
  });

  /** `project.json` moves the schema to `schemas/y.json` between the two reads of the first run. */
  async function movedToY() {
    const world = await createWorld();

    await world.storage.inner.writeText(`${DIR}/schemas/y.json`, world.before);
    before(world.storage, { op: 'readText', file: 'project.json', number: 2 }, () =>
      rewrite(world.storage, (schemas) =>
        schemas.map((listedEntry) => ({ ...listedEntry, file: 'schemas/y.json' })),
      ),
    );

    return world;
  }

  it('the repeat into the other file fails only on project.json: the flag', async () => {
    const world = await movedToY();

    world.storage.failOn('writeText', { match: isManifestPath });

    const result = await world.save();

    expect(result).toMatchObject({ ok: false, error: { code: 'io', isSchemaWritten: true } });
    expect(result).not.toHaveProperty('error.schemaMoved');
    expect(await textOf(world.storage, 'schemas/y.json')).toContain('Edited');
  });

  it('the repeat fails to write the other file: the flag, the first run wrote one', async () => {
    const world = await movedToY();

    world.storage.failOn('writeText', { match: `${DIR}/schemas/y.json` });

    const result = await world.save();

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'io',
        path: `${DIR}/schemas/y.json`,
        storageCode: 'io',
        isSchemaWritten: true,
        hasSchemaMoved: true,
      },
    });
    expect(await textOf(world.storage, 'schemas/y.json')).toBe(world.before);
  });

  it('project.json names a third file by the end of the repeat: the flag, that file is not written', async () => {
    const world = await movedToY();

    await world.storage.inner.writeText(`${DIR}/schemas/z.json`, world.before);
    before(world.storage, { op: 'readText', file: 'project.json', number: 4 }, () =>
      rewrite(world.storage, (schemas) =>
        schemas.map((listedEntry) => ({ ...listedEntry, file: 'schemas/z.json' })),
      ),
    );

    const result = await world.save();

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: MANIFEST, isSchemaWritten: true, hasSchemaMoved: true },
    });
    expect(await textOf(world.storage, 'schemas/z.json')).toBe(world.before);
  });

  /** Between the two reads another writer deletes the schema and gives its path to another one. */
  async function taken() {
    const world = await createWorld();

    before(world.storage, { op: 'readText', file: 'project.json', number: 2 }, () =>
      rewrite(world.storage, (schemas) =>
        schemas.map((listedEntry) => ({ ...listedEntry, id: 'sch_other' })),
      ),
    );

    return world;
  }

  it('its path is given away and the free name is written, then project.json fails: the flag', async () => {
    const world = await taken();

    world.storage.failOn('writeText', { match: isManifestPath });

    const result = await world.save();

    expect(result).toMatchObject({ ok: false, error: { code: 'io', isSchemaWritten: true } });
    expect(result).not.toHaveProperty('error.schemaMoved');
    expect(await textOf(world.storage, 'schemas/x-2.json')).toContain('Edited');
  });

  it('its path is given away and the free name cannot be written: the flag', async () => {
    const world = await taken();

    world.storage.failOn('writeText', { match: `${DIR}/schemas/x-2.json` });

    const result = await world.save();

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'io',
        path: `${DIR}/schemas/x-2.json`,
        storageCode: 'io',
        isSchemaWritten: true,
        isSchemaLost: true,
        // The loss is named apart from that of the file alone
        gone: [world.id],
      },
    });
  });

  const MOVED = `${DIR}/schemas/moved.json`;

  it.each<[string, (storage: Storage) => void, object]>([
    [
      'moved.json cannot be written',
      (storage) => storage.failOn('writeText', { match: MOVED }),
      { code: 'io', path: MOVED },
    ],
    [
      'moved.json cannot be read',
      (storage) => storage.failOn('readBytes', { match: MOVED }),
      { code: 'io', path: MOVED },
    ],
    [
      'project.json turns newer',
      (storage) =>
        before(storage, { op: 'readText', file: 'project.json', number: 3 }, () =>
          storage.inner.writeText(MANIFEST, JSON.stringify({ formatVersion: 99, schemas: [] })),
        ),
      { code: 'manifest_unreadable', reason: 'newer_version' },
    ],
  ])(
    'another program moves the written file and the repeat is refused, %s: the flag',
    async (_, breakRepeat, error) => {
      const world = await createWorld();

      before(world.storage, { op: 'readText', file: 'project.json', number: 2 }, async () => {
        await world.storage.inner.writeText(MOVED, await world.storage.inner.readText(world.path));
        await world.storage.inner.remove(world.path);
        await rewrite(world.storage, (schemas) =>
          schemas.map((listedEntry) => ({ ...listedEntry, file: 'schemas/moved.json' })),
        );
      });

      breakRepeat(world.storage);

      const result = await world.save();

      expect(result).toMatchObject({
        ok: false,
        error: { ...error, isSchemaWritten: true, hasSchemaMoved: true },
      });
      expect(await textOf(world.storage, 'schemas/moved.json')).toContain('Edited');
    },
  );

  it('the repeat writes the moved file, then project.json fails: no schemaMoved', async () => {
    const world = await createWorld();

    before(world.storage, { op: 'readText', file: 'project.json', number: 2 }, async () => {
      await world.storage.inner.writeText(MOVED, await world.storage.inner.readText(world.path));
      await world.storage.inner.remove(world.path);
      await rewrite(world.storage, (schemas) =>
        schemas.map((listedEntry) => ({ ...listedEntry, file: 'schemas/moved.json' })),
      );
    });

    world.storage.failOn('writeText', { match: isManifestPath });

    const result = await world.save();

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: MANIFEST, storageCode: 'io', isSchemaWritten: true },
    });
    expect(await textOf(world.storage, 'schemas/moved.json')).toContain('Edited');
  });
});
