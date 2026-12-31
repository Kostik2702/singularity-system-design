import { describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
import { StorageError } from '@/storage/errors';
import { serializeSchema } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { LATER_DAY, clockAt } from '@/storage/testing/clock';
import { WHEN, type When } from '@/storage/testing/write-moments';
import { readBase } from '@/storage/testing/contracts-base';
import { saveContracts, setAsideContracts } from './contracts';
import {
  ROOT,
  DIR,
  SCHEMAS,
  setup,
  docOf,
  textOf,
  put,
  names,
  withSchemas,
  onDiskToo,
} from './testing/room';

interface Hook {
  op: 'readText' | 'writeText';
  path: string;
  calls: number[];
}

interface Moment {
  when: When;
  path: string;
}

describe('the contracts and a project.json that changes by the second read', () => {
  const MANIFEST = `${DIR}/project.json`;
  const MOVED = 'schemas/moved.json';
  const MOVED_CONTRACTS_PATH = `${SCHEMAS}/moved.contracts.json`;

  /** A project with contracts of its schema; `edit` is what a write of this window brings. */
  async function prepare() {
    const fixture = await setup();
    const { storage, schema, contractsPath } = fixture;
    const previous = textOf(docOf(schema.id));

    await put(storage, contractsPath, previous);
    const base = await readBase(storage, fixture.project, schema.id);

    storage.log.length = 0;
    const edit = docOf(schema.id, { e_2: [] });

    return { ...fixture, previous, edit, base };
  }

  type Made = Awaited<ReturnType<typeof prepare>>;

  function placeInProject({ storage, project }: Made) {
    return { adapter: storage, project };
  }

  function editOf({ schema, edit, base }: Made) {
    return { schemaId: schema.id, doc: edit, base };
  }

  const entriesOf = async ({ storage }: Made): Promise<Project['manifest']['schemas']> =>
    (JSON.parse(await storage.inner.readText(MANIFEST)) as Project['manifest']).schemas;
  const putEntries = async (
    prepared: Made,
    schemas: Project['manifest']['schemas'],
  ): Promise<void> => {
    await onDiskToo(prepared.storage.inner, withSchemas(prepared.project, schemas));
  };

  const point = async (prepared: Made, file: string): Promise<void> =>
    putEntries(
      prepared,
      (await entriesOf(prepared)).map((entry) =>
        entry.id === prepared.schema.id ? { ...entry, file } : entry,
      ),
    );
  /** The other program moves both files of the schema and corrects its entry. */
  const move = async (prepared: Made): Promise<void> => {
    const { inner } = prepared.storage;

    for (const [from, to] of [
      [`${SCHEMAS}/orders.json`, `${SCHEMAS}/moved.json`],
      [prepared.contractsPath, MOVED_CONTRACTS_PATH],
    ] as const) {
      const isPresent = await inner.exists(from);

      if (!isPresent) {
        continue;
      }

      await inner.writeText(to, await inner.readText(from));
      await inner.remove(from);
    }

    await point(prepared, MOVED);
  };

  /** Runs `act` right before each of the calls number `at` of `op` on `path`. */
  const during = (
    { storage }: Made,
    { op, path, calls }: Hook,
    act: (call: number) => Promise<void>,
  ): void => {
    const real = storage[op].bind(storage) as (path: string, text?: string) => Promise<unknown>;
    let seen = 0;

    storage[op] = (async (called: string, text?: string) => {
      if (called === path && calls.includes(++seen)) {
        await act(seen);
      }

      return real(called, text);
    }) as never;
  };

  const around = (prepared: Made, { when, path }: Moment, act: () => Promise<void>): void => {
    if (when === 'before the write') {
      during(prepared, { op: 'writeText', path, calls: [1] }, act);
    } else {
      during(prepared, { op: 'readText', path: MANIFEST, calls: [2] }, act);
    }
  };

  it.each(WHEN)('a write, the files moved %s: the edit is next to the schema', async (when) => {
    const prepared = await prepare();

    around(prepared, { when, path: prepared.contractsPath }, () => move(prepared));

    const saved = unwrap(
      await saveContracts(placeInProject(prepared), editOf(prepared), clockAt(LATER_DAY)),
    );

    expect(saved.project.manifest.schemas[0]!.file).toBe(MOVED);
    expect((await entriesOf(prepared))[0]!.file).toBe(MOVED);
    await expect(prepared.storage.inner.readText(MOVED_CONTRACTS_PATH)).resolves.toBe(
      textOf(prepared.edit),
    );
    expect(await names(prepared.storage.inner)).toEqual(['moved.contracts.json', 'moved.json']);
    expect(saved.aside).toBeNull();
  });

  it.each(WHEN)('"Start over", the files moved %s: empty, the old ones in a copy', async (when) => {
    const prepared = await prepare();

    around(prepared, { when, path: prepared.contractsPath }, () => move(prepared));

    const done = unwrap(
      await setAsideContracts(
        { adapter: prepared.storage, project: prepared.project },
        prepared.schema.id,
        clockAt(LATER_DAY),
      ),
    );

    expect(done.project.manifest.schemas[0]!.file).toBe(MOVED);
    await expect(prepared.storage.inner.readText(MOVED_CONTRACTS_PATH)).resolves.toBe(
      textOf(done.doc),
    );
    expect(done.doc.edges).toEqual({});
    await expect(prepared.storage.inner.readText(done.aside!)).resolves.toBe(prepared.previous);
    expect(await prepared.storage.inner.exists(prepared.contractsPath)).toBe(false);
  });

  /** The entry of the schema is pointed at `x-3.json`, whose contracts path is the file of another schema. */
  const refused = async (prepared: Made): Promise<void> => {
    const other = { id: 'sch_q', file: 'schemas/x-3.contracts.json', name: 'Q' };

    await putEntries(prepared, [...(await entriesOf(prepared)), other]);
    await point(prepared, 'schemas/x-3.json');
  };

  it('the repeat is refused: its refusal, written false, the files of the schema stay', async () => {
    const laterDayClock = clockAt(LATER_DAY);

    for (const operation of ['write', 'start over']) {
      const prepared = await prepare();

      around(prepared, { when: 'after the write', path: prepared.contractsPath }, () =>
        refused(prepared),
      );

      const result =
        operation === 'write'
          ? await saveContracts(placeInProject(prepared), editOf(prepared), laterDayClock)
          : await setAsideContracts(placeInProject(prepared), prepared.schema.id, laterDayClock);

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'contracts_path_conflict', ownerId: 'sch_q' },
        isWritten: false,
      });
      expect(await prepared.storage.inner.exists(prepared.contractsPath)).toBe(true);
      const { aside } = result as { aside: string | null };

      if (operation === 'write') {
        expect(aside).toBeNull();
      } else {
        await expect(prepared.storage.inner.readText(aside!)).resolves.toBe(prepared.previous);
      }
    }
  });

  it('the file changes again during the repeat: io on project.json, written false, one repeat', async () => {
    const prepared = await prepare();

    for (const call of [2, 4]) {
      await put(
        prepared.storage.inner,
        `${SCHEMAS}/moved-${call}.json`,
        serializeSchema(prepared.schema),
      );
    }

    during(prepared, { op: 'readText', path: MANIFEST, calls: [2, 4] }, (call) =>
      point(prepared, `schemas/moved-${call}.json`),
    );

    const result = await saveContracts(
      placeInProject(prepared),
      editOf(prepared),
      clockAt(LATER_DAY),
    );

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'io', path: MANIFEST },
      isWritten: false,
    });
    expect(await prepared.storage.inner.exists(prepared.contractsPath)).toBe(true);
    expect((await entriesOf(prepared))[0]!.file).toBe('schemas/moved-4.json');
    expect(
      prepared.storage.log.filter((call) => call.op === 'readText' && call.path === MANIFEST),
    ).toHaveLength(4);
  });

  it('a path corrected in case only: the contracts file is not removed', async () => {
    const prepared = await prepare();

    await put(prepared.storage.inner, `${SCHEMAS}/Orders.json`, serializeSchema(prepared.schema));
    around(prepared, { when: 'before the write', path: prepared.contractsPath }, () =>
      point(prepared, 'schemas/Orders.json'),
    );

    unwrap(await saveContracts(placeInProject(prepared), editOf(prepared), clockAt(LATER_DAY)));

    expect((await entriesOf(prepared))[0]!.file).toBe('schemas/Orders.json');
    expect(prepared.storage.log.filter((call) => call.op === 'remove')).toEqual([]);
  });

  /** Another window takes `orders.json` for Y between the two reads; `also` is what else befalls the contracts file. */
  const takeOver = (prepared: Made, also: () => Promise<void> | void): void => {
    around(prepared, { when: 'after the write', path: prepared.contractsPath }, async () => {
      await putEntries(prepared, [{ id: 'sch_y', file: 'schemas/orders.json', name: 'Y' }]);
      await also();
    });
  };

  it.each<[string, (prepared: Made) => Promise<void> | void, boolean]>([
    [
      'is gone: not written',
      (prepared) => prepared.storage.inner.remove(prepared.contractsPath),
      false,
    ],
    [
      'goes between its read and its removal: not written',
      (prepared) =>
        prepared.storage.failOn('remove', {
          match: prepared.contractsPath,
          times: 1,
          error: new StorageError('not_found', 'gone', { path: prepared.contractsPath }),
        }),
      false,
    ],
    [
      'cannot be read: written',
      (prepared) => prepared.storage.failOn('readBytes', { match: prepared.contractsPath }),
      true,
    ],
    [
      'cannot be removed: written',
      (prepared) => prepared.storage.failOn('remove', { match: prepared.contractsPath }),
      true,
    ],
  ])('the path given away and the contracts file %s', async (_, also, isWritten) => {
    const prepared = await prepare();

    takeOver(prepared, () => also(prepared));

    const result = await saveContracts(
      placeInProject(prepared),
      editOf(prepared),
      clockAt(LATER_DAY),
    );

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'contracts_path_conflict' },
      isWritten,
    });
  });

  it('"Start over" whose empty file is gone by the cleanup: written false, the old contracts in a copy', async () => {
    const prepared = await prepare();

    takeOver(prepared, () => prepared.storage.inner.remove(prepared.contractsPath));

    const result = await setAsideContracts(
      placeInProject(prepared),
      prepared.schema.id,
      clockAt(LATER_DAY),
    );

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'contracts_path_conflict' },
      isWritten: false,
    });
    const { aside } = result as { aside: string | null };

    await expect(prepared.storage.inner.readText(aside!)).resolves.toBe(prepared.previous);
  });

  it('the contracts path of a lost schema given away between the reads: refused', async () => {
    const prepared = await prepare();

    await putEntries(prepared, []);

    around(prepared, { when: 'after the write', path: prepared.contractsPath }, async () => {
      await putEntries(prepared, [
        { id: 'sch_q', file: 'schemas/orders.contracts.json', name: 'Q' },
      ]);
      await prepared.storage.inner.writeText(prepared.contractsPath, '{"id":"sch_q"}');
    });

    const result = await saveContracts(
      placeInProject(prepared),
      editOf(prepared),
      clockAt(LATER_DAY),
    );

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'contracts_path_conflict' },
      isWritten: false,
    });
    expect((await entriesOf(prepared)).map((entry) => entry.id)).toEqual(['sch_q']);
    await expect(prepared.storage.inner.readText(prepared.contractsPath)).resolves.toBe(
      '{"id":"sch_q"}',
    );
  });

  /** Another window deletes the schema: its entry, then both of its files. */
  const drop = async (prepared: Made): Promise<void> => {
    await putEntries(prepared, []);

    for (const path of [`${SCHEMAS}/orders.json`, prepared.contractsPath]) {
      const isPresent = await prepared.storage.inner.exists(path);

      if (isPresent) {
        await prepared.storage.inner.remove(path);
      }
    }
  };

  it.each(['write', 'start over'])(
    '%s, the schema deleted after the write: schema_not_found, no entry comes back',
    async (operation) => {
      const laterDayClock = clockAt(LATER_DAY);
      const prepared = await prepare();

      around(prepared, { when: 'after the write', path: prepared.contractsPath }, () =>
        drop(prepared),
      );

      const result =
        operation === 'write'
          ? await saveContracts(placeInProject(prepared), editOf(prepared), laterDayClock)
          : await setAsideContracts(placeInProject(prepared), prepared.schema.id, laterDayClock);

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'schema_not_found' },
        isWritten: false,
      });
      expect(await entriesOf(prepared)).toEqual([]);
    },
  );

  it.each(['write', 'start over'])(
    '%s, the entry lost after the write, the schema file there: it comes back, one pass',
    async (operation) => {
      const laterDayClock = clockAt(LATER_DAY);
      const prepared = await prepare();

      around(prepared, { when: 'after the write', path: prepared.contractsPath }, () =>
        putEntries(prepared, []),
      );

      const result =
        operation === 'write'
          ? await saveContracts(placeInProject(prepared), editOf(prepared), laterDayClock)
          : await setAsideContracts(placeInProject(prepared), prepared.schema.id, laterDayClock);

      expect(result).toMatchObject({ ok: true });
      expect((await entriesOf(prepared)).map((entry) => entry.id)).toEqual([prepared.schema.id]);
      expect(
        prepared.storage.log.filter((call) => call.op === 'readText' && call.path === MANIFEST),
      ).toHaveLength(2);
    },
  );

  describe('written after a repeat that was refused', () => {
    const CONTRACTS_PATH_AGAIN = `${SCHEMAS}/again.contracts.json`;
    const manifestRead = { op: 'readText', path: MANIFEST };

    type Operation = 'write' | 'start over';
    const run = (prepared: Made, operation: Operation) =>
      operation === 'write'
        ? saveContracts(placeInProject(prepared), editOf(prepared), clockAt(LATER_DAY))
        : setAsideContracts(placeInProject(prepared), prepared.schema.id, clockAt(LATER_DAY));
    const sent = (prepared: Made, operation: Operation): string =>
      textOf(
        operation === 'write'
          ? prepared.edit
          : { formatVersion: 1, schemaId: prepared.schema.id, edges: {} },
      );
    /** Right after the contracts are written: before the second read of `project.json`. */
    const meddle = (prepared: Made, act: () => Promise<void> | void): void =>
      during(prepared, { op: 'readText', path: MANIFEST, calls: [2] }, async () => act());
    const movedAndRefused = (prepared: Made): void =>
      meddle(prepared, async () => {
        await move(prepared);
        prepared.storage.failOn('writeText', { match: MOVED_CONTRACTS_PATH });
      });
    const lastCall = (prepared: Made) => prepared.storage.log.at(-1);

    it.each<Operation>(['write', 'start over'])(
      '%s, the files moved and the repeat refused: written, one read more, the last',
      async (operation) => {
        const prepared = await prepare();

        movedAndRefused(prepared);

        const result = await run(prepared, operation);

        expect(result).toMatchObject({ ok: false, isWritten: true, isRepeated: true });
        await expect(prepared.storage.inner.readText(MOVED_CONTRACTS_PATH)).resolves.toBe(
          sent(prepared, operation),
        );
        expect(lastCall(prepared)).toEqual({ op: 'readBytes', path: MOVED_CONTRACTS_PATH });
        const { aside } = result as { aside: string | null };

        if (operation === 'write') {
          expect(aside).toBeNull();
        } else {
          await expect(prepared.storage.inner.readText(aside!)).resolves.toBe(prepared.previous);
        }
      },
    );

    it('project.json cannot be read on the repeat: written, by the name seen before', async () => {
      const prepared = await prepare();

      during(prepared, { op: 'readText', path: MANIFEST, calls: [2, 3] }, async (call) => {
        if (call === 2) {
          await move(prepared);
        } else {
          prepared.storage.failOn('readText', { match: MANIFEST });
        }
      });

      const result = await run(prepared, 'write');

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'manifest_unreadable' },
        isWritten: true,
        isRepeated: true,
      });
      expect(lastCall(prepared)).toEqual({ op: 'readBytes', path: MOVED_CONTRACTS_PATH });
    });

    it('the schema alone moved: not written, the file at the new name is looked at', async () => {
      const prepared = await prepare();

      meddle(prepared, async () => {
        const { inner } = prepared.storage;

        await inner.writeText(
          `${SCHEMAS}/moved.json`,
          await inner.readText(`${SCHEMAS}/orders.json`),
        );
        await inner.remove(`${SCHEMAS}/orders.json`);
        await point(prepared, MOVED);
        prepared.storage.failOn('writeText', { match: MOVED_CONTRACTS_PATH });
      });

      const result = await run(prepared, 'write');

      expect(result).toMatchObject({ ok: false, isWritten: false, isRepeated: true });
      expect(lastCall(prepared)).toEqual({ op: 'readBytes', path: MOVED_CONTRACTS_PATH });
    });

    it('another text at the new name: not written', async () => {
      const prepared = await prepare();

      meddle(prepared, async () => {
        await move(prepared);
        await prepared.storage.inner.writeText(MOVED_CONTRACTS_PATH, prepared.previous);
        prepared.storage.failOn('writeText', { match: MOVED_CONTRACTS_PATH });
      });

      const result = await run(prepared, 'write');

      expect(result).toMatchObject({ ok: false, isWritten: false, isRepeated: true });
      expect(lastCall(prepared)).toEqual({ op: 'readBytes', path: MOVED_CONTRACTS_PATH });
    });

    it('moved twice: written, by the last name', async () => {
      const prepared = await prepare();

      during(prepared, { op: 'readText', path: MANIFEST, calls: [2, 4] }, async (call) => {
        if (call === 2) {
          return move(prepared);
        }

        const { inner } = prepared.storage;

        await inner.writeText(CONTRACTS_PATH_AGAIN, await inner.readText(MOVED_CONTRACTS_PATH));
        await inner.remove(MOVED_CONTRACTS_PATH);
        await point(prepared, 'schemas/again.json');
      });

      const result = await run(prepared, 'write');

      expect(result).toMatchObject({ ok: false, isWritten: true, isRepeated: true });
      expect(lastCall(prepared)).toEqual({ op: 'readBytes', path: CONTRACTS_PATH_AGAIN });
    });

    it('the entry and the schema file gone: written, by the path of the first pass', async () => {
      const prepared = await prepare();

      meddle(prepared, async () => {
        await prepared.storage.inner.remove(`${SCHEMAS}/orders.json`);
        await putEntries(prepared, []);
        prepared.storage.failOn('writeText', { match: prepared.contractsPath });
      });

      const result = await run(prepared, 'write');

      expect(result).toMatchObject({ ok: false, isWritten: true, isRepeated: true });
      expect(lastCall(prepared)).toEqual({ op: 'readBytes', path: prepared.contractsPath });
    });

    it.each<[Operation, boolean]>([
      ['write', true],
      ['start over', false],
    ])('%s, the file at the new name cannot be read: written %s', async (operation, isWritten) => {
      const prepared = await prepare();

      meddle(prepared, async () => {
        await move(prepared);
        prepared.storage.failOn('readBytes', { match: MOVED_CONTRACTS_PATH, times: Infinity });
      });

      const result = await run(prepared, operation);

      expect(result).toMatchObject({ ok: false, isWritten, isRepeated: true });
    });

    it('a name outside schemas/: not written, nothing there is read', async () => {
      const prepared = await prepare();

      meddle(prepared, async () => {
        await prepared.storage.inner.writeText(
          `${ROOT}/outside.contracts.json`,
          sent(prepared, 'write'),
        );
        await point(prepared, '../outside.json');
      });

      const result = await run(prepared, 'write');

      expect(result).toMatchObject({ ok: false, error: { code: 'unsafe_path' }, isWritten: false });
      expect(prepared.storage.log.filter((call) => call.path.includes('outside'))).toEqual([]);
    });

    const plain = (prepared: Made) => [
      manifestRead,
      { op: 'readBytes', path: `${SCHEMAS}/orders.json` },
      { op: 'fileMark', path: prepared.contractsPath },
      { op: 'writeText', path: prepared.contractsPath },
      { op: 'fileMark', path: prepared.contractsPath },
      manifestRead,
      { op: 'writeText', path: MANIFEST },
    ];

    it.each([false, true])(
      'nobody meddles, the write of project.json refused %s: the same five calls',
      async (isRefused) => {
        const prepared = await prepare();

        if (isRefused) {
          prepared.storage.failOn('writeText', { match: MANIFEST });
        }

        const result = await run(prepared, 'write');

        expect(result.ok).toBe(!isRefused);
        expect(prepared.storage.log).toEqual(plain(prepared));
      },
    );
  });
});
