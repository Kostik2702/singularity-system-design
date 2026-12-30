import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { emptySchema } from '@/model';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { ScriptedStorage, createScriptedStorage } from '@/storage/testing/scripted-storage';
import { unwrap } from '@/storage/testing/results';
import { SECOND_DAY, FOURTH_DAY, clockAt } from '@/storage/testing/clock';
import { WHEN, type Moment } from '@/storage/testing/write-moments';
import { createSchema, openProject, renameSchema, saveSchema } from '@/storage/projects/index';
import { setup, names } from '@/storage/projects/testing/project-room';

interface Hook {
  op: 'readText' | 'writeText';
  file: string;
  at: number[];
}

describe('project.json names another file by the second read of an operation', () => {
  const DIR = '/projects/chat-app';
  const MANIFEST = `${DIR}/project.json`;

  interface Entry {
    id: string;
    file: string;
    name: string;
  }
  type Storage = ScriptedStorage<MemoryStorage>;

  const entries = async (storage: Storage): Promise<Entry[]> =>
    (JSON.parse(await storage.inner.readText(MANIFEST)) as { schemas: Entry[] }).schemas;
  const putEntries = async (storage: Storage, schemas: Entry[]): Promise<void> => {
    const raw = JSON.parse(await storage.inner.readText(MANIFEST)) as Record<string, unknown>;

    await storage.inner.writeText(MANIFEST, JSON.stringify({ ...raw, schemas }));
  };

  const point = async (storage: Storage, id: string, file: string): Promise<void> =>
    putEntries(
      storage,
      (await entries(storage)).map((listedEntry) =>
        listedEntry.id === id ? { ...listedEntry, file } : listedEntry,
      ),
    );
  const textOf = (storage: Storage, file: string): Promise<string> =>
    storage.inner.readText(`${DIR}/${file}`);
  const put = (storage: Storage, file: string, text: string): Promise<void> =>
    storage.inner.writeText(`${DIR}/${file}`, text);
  const files = (storage: Storage): Promise<string[]> => names(storage.inner, `${DIR}/schemas`);
  const schemaAt = async (storage: Storage, file: string): Promise<SchemaFile> =>
    JSON.parse(await textOf(storage, file)) as SchemaFile;

  /** Runs `act` right before each of the calls number `at` of `op` on `file` (of the project folder). */
  const during = (
    storage: Storage,
    { op, file, at }: Hook,
    act: (call: number) => Promise<void>,
  ): void => {
    const real = storage[op].bind(storage) as (path: string, text?: string) => Promise<unknown>;
    let calls = 0;

    storage[op] = (async (path: string, text?: string) => {
      if (path === `${DIR}/${file}` && at.includes(++calls)) {
        await act(calls);
      }

      return real(path, text);
    }) as never;
  };

  /** `act` comes before the write of `file`, or between it and the second read of `project.json`. */
  const around = (storage: Storage, { when, file }: Moment, act: () => Promise<void>): void => {
    if (when === 'before the write') {
      during(storage, { op: 'writeText', file, at: [1] }, act);
    } else {
      during(storage, { op: 'readText', file: 'project.json', at: [2] }, act);
    }
  };

  /** X (`schemas/x.json`) and Z. */
  async function two() {
    const storage = createScriptedStorage();
    const { project } = await setup(storage);
    const createdX = unwrap(
      await createSchema({ adapter: storage, project }, 'x', clockAt(SECOND_DAY)),
    );
    const created = unwrap(
      await createSchema({ adapter: storage, project: createdX.project }, 'z', clockAt(SECOND_DAY)),
    );
    /** The other program moves the file of X to `moved.json` and corrects its entry. */
    const move = async (): Promise<void> => {
      await put(storage, 'schemas/moved.json', await textOf(storage, 'schemas/x.json'));
      await storage.inner.remove(`${DIR}/schemas/x.json`);
      await point(storage, createdX.schema.id, 'schemas/moved.json');
    };

    storage.log.length = 0;

    return {
      storage,
      project: created.project,
      schemaX: createdX.schema,
      schemaZ: created.schema,
      move,
    };
  }

  it.each(WHEN)('a save, the file moved %s: the edit is where the entry points', async (when) => {
    const { storage, project, schemaX, schemaZ, move } = await two();

    around(storage, { when, file: 'schemas/x.json' }, move);

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project },
        { ...schemaX, kind: 'edit' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(
      (await entries(storage)).map((listedEntry) => [listedEntry.id, listedEntry.file]),
    ).toEqual([
      [schemaX.id, 'schemas/moved.json'],
      [schemaZ.id, 'schemas/z.json'],
    ]);
    expect(saved.manifest.schemas[0]!.file).toBe('schemas/moved.json');
    expect((await schemaAt(storage, 'schemas/moved.json')).kind).toBe('edit');
    expect(await files(storage)).toEqual(['moved.json', 'z.json']);
    unwrap(await openProject(storage, project.dir));
  });

  it.each(WHEN)('a rename, the file moved %s: one name in the entry and the file', async (when) => {
    const { storage, project, schemaX, move } = await two();

    around(storage, { when, file: 'schemas/x.json' }, async () => {
      await move();
      const theirs = await schemaAt(storage, 'schemas/moved.json');

      await put(storage, 'schemas/moved.json', JSON.stringify({ ...theirs, kind: 'theirs' }));
    });

    const renamed = unwrap(
      await renameSchema(
        { adapter: storage, project },
        { schemaId: schemaX.id, name: 'New' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(renamed.manifest.schemas[0]).toMatchObject({ file: 'schemas/moved.json', name: 'New' });
    expect((await entries(storage))[0]).toMatchObject({ name: 'New' });
    expect(await schemaAt(storage, 'schemas/moved.json')).toMatchObject({
      name: 'New',
      kind: 'theirs',
    });
    expect(await files(storage)).toEqual(['moved.json', 'z.json']);
  });

  it('the file left behind is of another schema by then: it stays byte for byte', async () => {
    const { storage, project, schemaX, move } = await two();
    const theirs = JSON.stringify({ ...schemaX, id: 'sch_third' });

    around(storage, { when: 'after the write', file: 'schemas/x.json' }, async () => {
      await move();
      await put(storage, 'schemas/x.json', theirs);
    });

    unwrap(
      await saveSchema(
        { adapter: storage, project },
        { ...schemaX, kind: 'edit' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(await textOf(storage, 'schemas/x.json')).toBe(theirs);
  });

  it('the entry came back while the save was writing x-2.json: saved into x.json, x-2.json removed', async () => {
    const { storage, project, schemaX } = await two();
    const all = await entries(storage);
    const own = await textOf(storage, 'schemas/x.json');

    await putEntries(storage, all.slice(1));
    await put(storage, 'schemas/x.json', JSON.stringify({ ...schemaX, id: 'sch_third' }));

    around(storage, { when: 'after the write', file: 'schemas/x-2.json' }, async () => {
      await put(storage, 'schemas/x.json', own);
      await putEntries(storage, all);
    });

    unwrap(
      await saveSchema(
        { adapter: storage, project },
        { ...schemaX, kind: 'edit' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect((await entries(storage)).map((listedEntry) => listedEntry.file)).toEqual([
      'schemas/x.json',
      'schemas/z.json',
    ]);
    expect((await schemaAt(storage, 'schemas/x.json')).kind).toBe('edit');
    expect(await files(storage)).toEqual(['x.json', 'z.json']);
  });

  it('a rename whose new path has no file: not_found, the old file as it was', async () => {
    const { storage, project, schemaX } = await two();
    const before = await textOf(storage, 'schemas/x.json');
    let theirs = '';

    around(storage, { when: 'before the write', file: 'schemas/x.json' }, async () => {
      await point(storage, schemaX.id, 'schemas/moved.json');
      theirs = await storage.inner.readText(MANIFEST);
    });

    const result = await renameSchema(
      { adapter: storage, project },
      { schemaId: schemaX.id, name: 'New' },
      clockAt(FOURTH_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(await textOf(storage, 'schemas/x.json')).toBe(before);
    expect(await storage.inner.readText(MANIFEST)).toBe(theirs);
    expect(await files(storage)).toEqual(['x.json', 'z.json']);
  });

  it('a save whose new path leaves schemas/: unsafe_path, the written file stays', async () => {
    const { storage, project, schemaX } = await two();
    let theirs = '';

    around(storage, { when: 'before the write', file: 'schemas/x.json' }, async () => {
      await point(storage, schemaX.id, '../x.json');
      theirs = await storage.inner.readText(MANIFEST);
    });

    const result = await saveSchema(
      { adapter: storage, project },
      { ...schemaX, kind: 'edit' },
      clockAt(FOURTH_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'unsafe_path' } });
    expect((await schemaAt(storage, 'schemas/x.json')).kind).toBe('edit');
    expect(await storage.inner.readText(MANIFEST)).toBe(theirs);
  });

  it.each(['save', 'rename'])(
    'a %s whose file changes again during the repeat: io on project.json, one repeat, no file removed',
    async (operation) => {
      const { storage, project, schemaX, move } = await two();
      const own = await textOf(storage, 'schemas/x.json');
      let theirs = '';

      during(storage, { op: 'readText', file: 'project.json', at: [2, 4] }, async (call) => {
        if (call === 2) {
          await move();
        } else {
          await put(storage, 'schemas/other.json', own);
          await point(storage, schemaX.id, 'schemas/other.json');
        }

        theirs = await storage.inner.readText(MANIFEST);
      });

      const place = { adapter: storage, project };

      const result =
        operation === 'save'
          ? await saveSchema(place, { ...schemaX, kind: 'edit' }, clockAt(FOURTH_DAY))
          : await renameSchema(place, { schemaId: schemaX.id, name: 'New' }, clockAt(FOURTH_DAY));

      expect(result).toMatchObject({ ok: false, error: { code: 'io', path: MANIFEST } });
      expect(await storage.inner.readText(MANIFEST)).toBe(theirs);
      expect(
        storage.log.filter((call) => call.op === 'readText' && call.path === MANIFEST),
      ).toHaveLength(4);
      expect(storage.log.filter((call) => call.op === 'remove')).toEqual([]);
      expect(await files(storage)).toContain('moved.json');
    },
  );

  it('a path corrected in case only: the file of X is not removed', async () => {
    const { storage, project, schemaX } = await two();

    around(storage, { when: 'before the write', file: 'schemas/x.json' }, () =>
      point(storage, schemaX.id, 'schemas/X.json'),
    );

    unwrap(
      await saveSchema(
        { adapter: storage, project },
        { ...schemaX, kind: 'edit' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect((await entries(storage))[0]!.file).toBe('schemas/X.json');
    expect(await files(storage)).toContain('X.json');
    expect((await schemaAt(storage, 'schemas/X.json')).kind).toBe('edit');
    expect(storage.log.filter((call) => call.op === 'remove')).toEqual([]);
  });

  type Two = Awaited<ReturnType<typeof two>>;
  const SCHEMA_Q_TEXT = JSON.stringify({
    ...emptySchema({ id: 'sch_q', name: 'Q', kind: 'architecture' }),
  });

  /** `x.json` goes to Q, X is moved; or X and Z trade their files. */
  const TAKEN: [string, (stage: Two) => Promise<void>][] = [
    [
      'given to another schema',
      async ({ storage, move }) => {
        await move();
        await put(storage, 'schemas/x.json', SCHEMA_Q_TEXT);
        await putEntries(storage, [
          ...(await entries(storage)),
          { id: 'sch_q', file: 'schemas/x.json', name: 'Q' },
        ]);
      },
    ],
    [
      'swapped with that of Z',
      async ({ storage, schemaX, schemaZ }) => {
        const mine = await textOf(storage, 'schemas/x.json');

        await put(storage, 'schemas/x.json', await textOf(storage, 'schemas/z.json'));
        await put(storage, 'schemas/z.json', mine);
        await point(storage, schemaX.id, 'schemas/z.json');
        await point(storage, schemaZ.id, 'schemas/x.json');
      },
    ],
  ];

  it.each(TAKEN)('a rename, its path %s after the write: that file as it was', async (_, act) => {
    const fixture = await two();
    const { storage, project, schemaX } = fixture;
    let theirs = '';

    around(storage, { when: 'after the write', file: 'schemas/x.json' }, async () => {
      await act(fixture);
      theirs = await textOf(storage, 'schemas/x.json');
    });

    unwrap(
      await renameSchema(
        { adapter: storage, project },
        { schemaId: schemaX.id, name: 'New' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(await storage.inner.exists(`${DIR}/schemas/x.json`)).toBe(true);
    expect(await textOf(storage, 'schemas/x.json')).toBe(theirs);
  });

  it.each<[string, string | null]>([
    ['is of another schema', SCHEMA_Q_TEXT],
    ['has no id', '{}'],
    ['is not JSON', 'half'],
    ['is gone', null],
  ])(
    'a rename refused by the write of project.json, the file %s by then: left so',
    async (_, there) => {
      const { storage, project, schemaX } = await two();

      storage.failOn('writeText', { match: MANIFEST });

      around(storage, { when: 'after the write', file: 'schemas/x.json' }, async () => {
        if (there === null) {
          await storage.inner.remove(`${DIR}/schemas/x.json`);
        } else {
          await put(storage, 'schemas/x.json', there);
        }
      });

      const result = await renameSchema(
        { adapter: storage, project },
        { schemaId: schemaX.id, name: 'New' },
        clockAt(FOURTH_DAY),
      );

      expect(result).toMatchObject({ ok: false, error: { code: 'io', path: MANIFEST } });

      if (there === null) {
        expect(await files(storage)).toEqual(['z.json']);
      } else {
        expect(await textOf(storage, 'schemas/x.json')).toBe(there);
      }
    },
  );

  it('a rename refused, its file cannot be read by then: not written over', async () => {
    const { storage, project, schemaX } = await two();
    const path = `${DIR}/schemas/x.json`;

    storage.failOn('writeText', { match: MANIFEST });

    around(storage, { when: 'after the write', file: 'schemas/x.json' }, async () => {
      storage.failOn('readBytes', { match: path });
    });

    const result = await renameSchema(
      { adapter: storage, project },
      { schemaId: schemaX.id, name: 'New' },
      clockAt(FOURTH_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io', path: MANIFEST } });
    expect(storage.log.filter((call) => call.op === 'writeBytes')).toEqual([]);
    expect((await schemaAt(storage, 'schemas/x.json')).name).toBe('New');
  });

  /** Another window deletes X: its entry, then its files. */
  const drop = async ({ storage, schemaX }: Two): Promise<void> => {
    await putEntries(
      storage,
      (await entries(storage)).filter((listedEntry) => listedEntry.id !== schemaX.id),
    );

    const isPresent = await storage.inner.exists(`${DIR}/schemas/x.json`);

    if (isPresent) {
      await storage.inner.remove(`${DIR}/schemas/x.json`);
    }
  };

  const manifestReads = (storage: Storage): number =>
    storage.log.filter((call) => call.op === 'readText' && call.path === MANIFEST).length;

  it.each(WHEN)('a save, X deleted %s: back with its file and the edit', async (when) => {
    const fixture = await two();
    const { storage, project, schemaX } = fixture;

    around(storage, { when, file: 'schemas/x.json' }, () => drop(fixture));

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project },
        { ...schemaX, kind: 'edit' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect((await entries(storage)).map((listedEntry) => listedEntry.file)).toEqual([
      'schemas/z.json',
      'schemas/x.json',
    ]);
    expect(saved.manifest.schemas.map((listedEntry) => listedEntry.id)).toContain(schemaX.id);
    expect((await schemaAt(storage, 'schemas/x.json')).kind).toBe('edit');
  });

  it('a rename, X deleted after the write: not_found, neither an entry nor a file', async () => {
    const fixture = await two();
    const { storage, project, schemaX, schemaZ } = fixture;

    around(storage, { when: 'after the write', file: 'schemas/x.json' }, () => drop(fixture));

    const result = await renameSchema(
      { adapter: storage, project },
      { schemaId: schemaX.id, name: 'New' },
      clockAt(FOURTH_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect((await entries(storage)).map((listedEntry) => listedEntry.id)).toEqual([schemaZ.id]);
    expect(await files(storage)).toEqual(['z.json']);
  });

  it('X deleted again during the repeat: io on project.json, one repeat', async () => {
    const fixture = await two();
    const { storage, project, schemaX } = fixture;
    const all = await entries(storage);

    during(storage, { op: 'readText', file: 'project.json', at: [2, 3, 4] }, async (call) => {
      if (call === 3) {
        await putEntries(storage, all);
      } else {
        await drop(fixture);
      }
    });

    const result = await saveSchema(
      { adapter: storage, project },
      { ...schemaX, kind: 'edit' },
      clockAt(FOURTH_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io', path: MANIFEST } });
    expect(manifestReads(storage)).toBe(4);
    expect((await entries(storage)).map((listedEntry) => listedEntry.id)).not.toContain(schemaX.id);
  });

  /** Another writer drops the entry of X alone; its files stay. */
  const forget = async ({ storage, schemaX }: Two): Promise<void> => {
    await putEntries(
      storage,
      (await entries(storage)).filter((listedEntry) => listedEntry.id !== schemaX.id),
    );
  };

  it.each(['save', 'rename'])(
    'a %s, the entry lost after the write, the file there: it comes back, one pass',
    async (operation) => {
      const fixture = await two();
      const { storage, project, schemaX } = fixture;

      around(storage, { when: 'after the write', file: 'schemas/x.json' }, () => forget(fixture));

      const place = { adapter: storage, project };

      unwrap(
        operation === 'save'
          ? await saveSchema(place, { ...schemaX, kind: 'edit' }, clockAt(FOURTH_DAY))
          : await renameSchema(place, { schemaId: schemaX.id, name: 'New' }, clockAt(FOURTH_DAY)),
      );

      expect((await entries(storage)).map((listedEntry) => listedEntry.file)).toEqual([
        'schemas/z.json',
        'schemas/x.json',
      ]);
      expect(await schemaAt(storage, 'schemas/x.json')).toMatchObject(
        operation === 'save' ? { kind: 'edit' } : { name: 'New' },
      );
      expect(manifestReads(storage)).toBe(2);
    },
  );

  it.each(['save', 'rename'])(
    'a %s, the entry lost and its file of another by then: that file as it was',
    async (operation) => {
      const fixture = await two();
      const { storage, project, schemaX, schemaZ } = fixture;

      around(storage, { when: 'after the write', file: 'schemas/x.json' }, async () => {
        await forget(fixture);
        await put(storage, 'schemas/x.json', SCHEMA_Q_TEXT);
      });

      const place = { adapter: storage, project };

      const result =
        operation === 'save'
          ? await saveSchema(place, { ...schemaX, kind: 'edit' }, clockAt(FOURTH_DAY))
          : await renameSchema(place, { schemaId: schemaX.id, name: 'New' }, clockAt(FOURTH_DAY));

      expect(await textOf(storage, 'schemas/x.json')).toBe(SCHEMA_Q_TEXT);

      if (operation === 'save') {
        unwrap(result);
        expect(
          (await entries(storage)).map((listedEntry) => [listedEntry.id, listedEntry.file]),
        ).toEqual([
          [schemaZ.id, 'schemas/z.json'],
          [schemaX.id, 'schemas/x-2.json'],
        ]);
        expect((await schemaAt(storage, 'schemas/x-2.json')).kind).toBe('edit');
      } else {
        expect(result).toMatchObject({ ok: false, error: { code: 'schema_not_found' } });
        expect((await entries(storage)).map((listedEntry) => listedEntry.id)).toEqual([schemaZ.id]);
      }
    },
  );

  it('a rename refused, the file is of X in a newer format by then: not put back', async () => {
    const { storage, project, schemaX } = await two();
    const newer = JSON.stringify({ ...schemaX, formatVersion: 99 });

    storage.failOn('writeText', { match: MANIFEST });
    around(storage, { when: 'after the write', file: 'schemas/x.json' }, () =>
      put(storage, 'schemas/x.json', newer),
    );

    const result = await renameSchema(
      { adapter: storage, project },
      { schemaId: schemaX.id, name: 'New' },
      clockAt(FOURTH_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io', path: MANIFEST } });
    expect(await textOf(storage, 'schemas/x.json')).toBe(newer);
  });

  it('an entry gone before the first read: no repeat, two reads of project.json', async () => {
    const fixture = await two();
    const { storage, project, schemaX } = fixture;

    await drop(fixture);
    storage.log.length = 0;

    unwrap(
      await saveSchema(
        { adapter: storage, project },
        { ...schemaX, kind: 'edit' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(manifestReads(storage)).toBe(2);
    expect((await entries(storage)).map((listedEntry) => listedEntry.id)).toContain(schemaX.id);
  });

  describe('the contracts file of X is the schema file of another', () => {
    /** Q holds `schemas/x.contracts.json` as its schema file; the entry of X was rolled back. */
    async function rolledBack() {
      const made = await two();
      const { storage, schemaX } = made;
      const theirs = JSON.stringify({ ...schemaX, id: 'sch_q', name: 'Q' });

      await put(storage, 'schemas/x.contracts.json', theirs);
      const listedEntry = { id: 'sch_q', file: 'schemas/x.contracts.json', name: 'Q' };
      const rest = (await entries(storage)).filter((listedEntry) => listedEntry.id !== schemaX.id);

      await putEntries(storage, [...rest, listedEntry]);

      return { ...made, theirs };
    }

    it.each(['a save of Z', 'a save of X', 'a rename of X'])(
      '%s brings X back to its own file',
      async (operation) => {
        const { storage, project, schemaX, schemaZ, theirs } = await rolledBack();

        const run = () => {
          if (operation === 'a save of Z') {
            return saveSchema({ adapter: storage, project }, schemaZ, clockAt(FOURTH_DAY));
          }

          if (operation === 'a save of X') {
            return saveSchema({ adapter: storage, project }, schemaX, clockAt(FOURTH_DAY));
          }

          return renameSchema(
            { adapter: storage, project },
            { schemaId: schemaX.id, name: 'New' },
            clockAt(FOURTH_DAY),
          );
        };

        const result = await run();

        expect(result).toMatchObject({ ok: true });
        expect(
          (await entries(storage)).find((listedEntry) => listedEntry.id === schemaX.id)?.file,
        ).toBe('schemas/x.json');
        expect(await files(storage)).toEqual(['x.contracts.json', 'x.json', 'z.json']);
        expect(await textOf(storage, 'schemas/x.contracts.json')).toBe(theirs);
        expect(
          (await entries(storage)).find((listedEntry) => listedEntry.id === 'sch_q')!.file,
        ).toBe('schemas/x.contracts.json');
      },
    );

    it('X without a file takes a free name: in a save of it and in the list of the window', async () => {
      const { storage, project, schemaX, schemaZ } = await rolledBack();

      await storage.inner.remove(`${DIR}/schemas/x.json`);

      const other = unwrap(
        await saveSchema({ adapter: storage, project }, schemaZ, clockAt(FOURTH_DAY)),
      );

      expect((await entries(storage)).map((listedEntry) => listedEntry.id)).toEqual([
        schemaZ.id,
        'sch_q',
      ]);
      expect(
        other.manifest.schemas.find((listedEntry) => listedEntry.id === schemaX.id)!.file,
      ).toBe('schemas/x-2.json');
      const saved = unwrap(
        await saveSchema({ adapter: storage, project }, schemaX, clockAt(FOURTH_DAY)),
      );

      expect(
        saved.manifest.schemas.find((listedEntry) => listedEntry.id === schemaX.id)!.file,
      ).toBe('schemas/x-2.json');
    });
  });
});
