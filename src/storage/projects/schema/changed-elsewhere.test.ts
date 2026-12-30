import { describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { ScriptedStorage, createScriptedStorage } from '@/storage/testing/scripted-storage';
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
import { setup, names } from '@/storage/projects/testing/project-room';

describe('a schema that another writer deleted, moved or gave the name of', () => {
  const MANIFEST = '/projects/chat-app/project.json';
  const DIR = '/projects/chat-app';

  interface Entry {
    id: string;
    file: string;
    name: string;
  }

  const onDisk = async (storage: StorageAdapter): Promise<Entry[]> =>
    (JSON.parse(await storage.readText(MANIFEST)) as { schemas: Entry[] }).schemas;
  const paths = async (storage: StorageAdapter): Promise<string[]> =>
    (await onDisk(storage)).map((entry) => entry.file);
  const putEntries = async (storage: StorageAdapter, entries: Entry[]): Promise<void> => {
    const raw = JSON.parse(await storage.readText(MANIFEST)) as Record<string, unknown>;

    await storage.writeText(MANIFEST, JSON.stringify({ ...raw, schemas: entries }));
  };

  const textOf = (storage: StorageAdapter, file: string): Promise<string> =>
    storage.readText(`${DIR}/${file}`);
  const files = (storage: StorageAdapter): Promise<string[]> => names(storage, `${DIR}/schemas`);

  /** `stale` knows X (`schemas/x.json`) and Z. The other writer deleted X and made Y, which took `x.json`. */
  async function namesake() {
    const storage = createScriptedStorage();
    const { project } = await setup(storage);
    const createdX = unwrap(
      await createSchema({ adapter: storage, project }, 'x', clockAt(SECOND_DAY)),
    );
    const created = unwrap(
      await createSchema({ adapter: storage, project: createdX.project }, 'z', clockAt(SECOND_DAY)),
    );
    const stale = created.project;
    const without = unwrap(
      await deleteSchema(
        { adapter: storage, project: stale },
        createdX.schema.id,
        clockAt(THIRD_DAY),
      ),
    );
    const createdY = unwrap(
      await createSchema({ adapter: storage, project: without }, 'x', clockAt(THIRD_DAY)),
    );
    const theirs = await textOf(storage, 'schemas/x.json');

    return {
      storage,
      stale,
      schemaX: createdX.schema,
      schemaY: createdY.schema,
      schemaZ: created.schema,
      theirs,
    };
  }

  it('saveSchema puts it under the next free name and leaves the file of the taker byte for byte', async () => {
    const { storage, stale, schemaX, schemaY, schemaZ, theirs } = await namesake();

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project: stale },
        { ...schemaX, kind: 'changed' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(await textOf(storage, 'schemas/x.json')).toBe(theirs);
    expect(await paths(storage)).toEqual(['schemas/z.json', 'schemas/x.json', 'schemas/x-2.json']);
    expect((await onDisk(storage)).map((listedEntry) => listedEntry.id)).toEqual([
      schemaZ.id,
      schemaY.id,
      schemaX.id,
    ]);
    const reopened = unwrap(await openProject(storage, saved.dir));

    expect(unwrap(await loadSchema(storage, reopened, schemaX.id)).kind).toBe('changed');
    expect(unwrap(await loadSchema(storage, reopened, schemaY.id))).toEqual(schemaY);
  });

  it('a write of another schema keeps one entry per file; the lost one stays in memory under a free name', async () => {
    const { storage, stale, schemaX, schemaY, schemaZ } = await namesake();

    const saved = unwrap(
      await saveSchema({ adapter: storage, project: stale }, schemaZ, clockAt(FOURTH_DAY)),
    );

    expect(await paths(storage)).toEqual(['schemas/z.json', 'schemas/x.json']);
    expect(saved.manifest.schemas.map((listedEntry) => [listedEntry.id, listedEntry.file])).toEqual(
      [
        [schemaZ.id, 'schemas/z.json'],
        [schemaY.id, 'schemas/x.json'],
        [schemaX.id, 'schemas/x-2.json'],
      ],
    );
  });

  it('renameSchema of it is refused and writes nothing', async () => {
    const { storage, stale, schemaX, theirs } = await namesake();
    const before = await storage.readText(MANIFEST);

    const result = await renameSchema(
      { adapter: storage, project: stale },
      { schemaId: schemaX.id, name: 'New' },
      clockAt(FOURTH_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'schema_not_found' } });
    expect(await textOf(storage, 'schemas/x.json')).toBe(theirs);
    expect(await storage.readText(MANIFEST)).toBe(before);
  });

  it.each(['schemas/x.json', 'schemas/X.json'])(
    'createSchema takes no name an entry of the disk holds without a file (%s)',
    async (file) => {
      const storage = new MemoryStorage();
      const { project } = await setup(storage);

      await putEntries(storage, [{ id: 'sch_other', file, name: 'Other' }]);

      const made = unwrap(
        await createSchema({ adapter: storage, project }, 'x', clockAt(FOURTH_DAY)),
      );

      expect(made.project.manifest.schemas.map((listedEntry) => listedEntry.file)).toEqual([
        file,
        'schemas/x-2.json',
      ]);
    },
  );

  /** The other writer acts right after the operation under test has read `project.json` for the first time. */
  const afterFirstRead = (
    storage: ScriptedStorage<MemoryStorage>,
    act: () => Promise<void>,
  ): void => {
    const read = storage.readText.bind(storage);
    let reads = 0;

    storage.readText = async (path) => {
      const text = await read(path);

      if (path === MANIFEST && ++reads === 1) {
        await act();
      }

      return text;
    };
  };

  async function single() {
    const storage = createScriptedStorage();
    const { project } = await setup(storage);
    const createdX = unwrap(
      await createSchema({ adapter: storage, project }, 'x', clockAt(SECOND_DAY)),
    );
    const takeOver = async (): Promise<void> => {
      await putEntries(storage.inner as unknown as ScriptedStorage<MemoryStorage>, [
        { id: 'sch_y', file: 'schemas/x.json', name: 'Y' },
      ]);
    };

    return { storage, project: createdX.project, schemaX: createdX.schema, takeOver };
  }

  it('the path given away between the two reads of a save: the next free name, the own file left there removed', async () => {
    const { storage, project, schemaX, takeOver } = await single();

    afterFirstRead(storage, takeOver);

    unwrap(
      await saveSchema(
        { adapter: storage, project },
        { ...schemaX, kind: 'changed' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(await paths(storage)).toEqual(['schemas/x.json', 'schemas/x-2.json']);
    expect(await files(storage)).toEqual(['x-2.json']);
  });

  it('the path given away between the two reads of a rename: refused, project.json as the other left it', async () => {
    const { storage, project, schemaX, takeOver } = await single();
    let theirs = '';

    afterFirstRead(storage, async () => {
      await takeOver();
      theirs = await storage.inner.readText(MANIFEST);
    });

    const result = await renameSchema(
      { adapter: storage, project },
      { schemaId: schemaX.id, name: 'New' },
      clockAt(FOURTH_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'schema_not_found' } });
    expect(await storage.readText(MANIFEST)).toBe(theirs);
    expect(await files(storage)).toEqual([]);
  });

  it('a path corrected on disk is the one written, renamed and deleted', async () => {
    const storage = new MemoryStorage();
    const { project } = await setup(storage);
    const createdX = unwrap(
      await createSchema({ adapter: storage, project }, 'x', clockAt(SECOND_DAY)),
    );

    await storage.writeText(`${DIR}/schemas/moved.json`, await textOf(storage, 'schemas/x.json'));
    await storage.remove(`${DIR}/schemas/x.json`);
    await putEntries(storage, [{ id: createdX.schema.id, file: 'schemas/moved.json', name: 'x' }]);

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project: createdX.project },
        { ...createdX.schema, kind: 'k' },
        clockAt(FOURTH_DAY),
      ),
    );

    unwrap(
      await renameSchema(
        { adapter: storage, project: createdX.project },
        { schemaId: createdX.schema.id, name: 'New' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(saved.manifest.schemas[0]!.file).toBe('schemas/moved.json');
    expect(await files(storage)).toEqual(['moved.json']);
    unwrap(
      await deleteSchema(
        { adapter: storage, project: createdX.project },
        createdX.schema.id,
        clockAt(FOURTH_DAY),
      ),
    );
    expect(await files(storage)).toEqual([]);
  });

  it.each(['schemas/../../other/a.json', 'project.json'])(
    'a path of the disk outside schemas/ is refused by save, rename and delete (%s)',
    async (file) => {
      const storage = createScriptedStorage();
      const { project } = await setup(storage);
      const createdX = unwrap(
        await createSchema({ adapter: storage, project }, 'x', clockAt(SECOND_DAY)),
      );

      await putEntries(storage, [{ id: createdX.schema.id, file, name: 'x' }]);
      storage.log.length = 0;

      for (const result of [
        await saveSchema(
          { adapter: storage, project: createdX.project },
          createdX.schema,
          clockAt(FOURTH_DAY),
        ),
        await renameSchema(
          { adapter: storage, project: createdX.project },
          { schemaId: createdX.schema.id, name: 'New' },
          clockAt(FOURTH_DAY),
        ),
        await deleteSchema(
          { adapter: storage, project: createdX.project },
          createdX.schema.id,
          clockAt(FOURTH_DAY),
        ),
      ]) {
        expect(result).toMatchObject({ ok: false, error: { code: 'unsafe_path' } });
      }

      expect(storage.log.filter((call) => /^(write|remove|mkdir)/.test(call.op))).toEqual([]);
    },
  );

  /** X is gone from `project.json`; `put` are the files lying in `schemas/` besides what the save made. */
  const gone = async (put: Record<string, string>) => {
    const storage = createScriptedStorage();
    const { project } = await setup(storage);
    const createdX = unwrap(
      await createSchema({ adapter: storage, project }, 'x', clockAt(SECOND_DAY)),
    );

    await putEntries(storage, []);

    for (const [name, text] of Object.entries(put)) {
      await storage.writeText(`${DIR}/schemas/${name}`, text);
    }

    return { storage, project: createdX.project, schemaX: createdX.schema };
  };

  const third = JSON.stringify({ id: 'sch_third', schemaId: 'sch_third' });

  it.each<[string, Record<string, string>, string]>([
    ['its own file: saved into x.json', {}, 'x.json'],
    ['the file of a third schema: saved into x-2.json', { 'x.json': third }, 'x-2.json'],
    ['a file that does not say whose it is: saved into x-2.json', { 'x.json': '{' }, 'x-2.json'],
    [
      'a foreign contracts file under the next name: saved into x-3.json',
      { 'x.json': third, 'x-2.contracts.json': third },
      'x-3.json',
    ],
    [
      'a foreign file under the next name: saved into x-3.json',
      { 'x.json': third, 'x-2.json': third },
      'x-3.json',
    ],
  ])('gone, with %s', async (_, put, name) => {
    const { storage, project, schemaX } = await gone(put);

    unwrap(await saveSchema({ adapter: storage, project }, schemaX, clockAt(FOURTH_DAY)));

    expect(await paths(storage)).toEqual([`schemas/${name}`]);

    for (const [file, text] of Object.entries(put)) {
      expect(await textOf(storage, `schemas/${file}`)).toBe(text);
    }
  });

  it.each<[string, string]>([
    ['a newer format', 'newer_version'],
    ['unreadable', 'io'],
  ])('gone and its own file is %s: %s, nothing written', async (_, code) => {
    const { storage, project, schemaX } = await gone({});

    if (code === 'io') {
      storage.failOn('readBytes', { match: (path) => path.endsWith('/x.json') });
    } else {
      await storage.writeText(
        `${DIR}/schemas/x.json`,
        JSON.stringify({ ...schemaX, formatVersion: schemaX.formatVersion + 1 }),
      );
    }

    storage.log.length = 0;

    const result = await saveSchema({ adapter: storage, project }, schemaX, clockAt(FOURTH_DAY));

    expect(result).toMatchObject({ ok: false, error: { code } });
    expect(storage.log.filter((call) => call.op.startsWith('write'))).toEqual([]);
  });

  it.each([
    ['still holds the lost schema', null],
    ['does not say whose it is', '{'],
  ])(
    'a lost entry whose path the disk gives to another is not written, though the file %s',
    async (_, text) => {
      const { storage, project, takeOver } = await single();
      const created = unwrap(
        await createSchema({ adapter: storage, project }, 'z', clockAt(SECOND_DAY)),
      );

      await takeOver();

      if (text !== null) {
        await storage.writeText(`${DIR}/schemas/x.json`, text);
      }

      unwrap(
        await saveSchema(
          { adapter: storage, project: created.project },
          created.schema,
          clockAt(FOURTH_DAY),
        ),
      );

      // Z is lost too and comes back with its own file
      expect((await onDisk(storage)).map((listedEntry) => listedEntry.id)).toEqual([
        'sch_y',
        created.schema.id,
      ]);
    },
  );

  it('a write of another schema brings back a lost entry only with its own file; names come from the disk', async () => {
    const storage = new MemoryStorage();
    const { project } = await setup(storage);
    const first = unwrap(
      await createSchema({ adapter: storage, project }, 'a', clockAt(SECOND_DAY)),
    );
    const second = unwrap(
      await createSchema({ adapter: storage, project: first.project }, 'b', clockAt(SECOND_DAY)),
    );
    const thirdSchema = unwrap(
      await createSchema({ adapter: storage, project: second.project }, 'c', clockAt(SECOND_DAY)),
    );

    await storage.remove(`${DIR}/schemas/b.json`);
    await putEntries(storage, [{ id: first.schema.id, file: 'schemas/a.json', name: 'Theirs' }]);

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project: thirdSchema.project },
        thirdSchema.schema,
        clockAt(FOURTH_DAY),
      ),
    );

    expect((await onDisk(storage)).map((listedEntry) => listedEntry.name)).toEqual(['Theirs', 'c']);
    expect(saved.manifest.schemas.map((listedEntry) => listedEntry.name)).toEqual([
      'Theirs',
      'b',
      'c',
    ]);
  });
});
