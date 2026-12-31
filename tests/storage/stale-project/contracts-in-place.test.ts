// @vitest-environment node
// The entry of X comes back to project.json only with its contracts in place. What other programs do comes right after
// the write of the contracts: before the second read of project.json.
import { describe, expect, it } from 'vitest';
import type { ContractsBase } from '@/common/types/storage/projects/contracts/contracts';
import { loadContracts, openProject } from '@/storage/projects';
import { unmarkedBase } from '@/storage/testing/contracts-base';
import { FIRST_DAY } from '@/storage/testing/clock';
import {
  Tap,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  memoryWorld,
  ok,
  part,
  schemaOf,
  toJsonText,
} from './support';
import type { Window, World } from './support';
import { callsOfWindow, backupCopies } from './observe';
import { dropSchemaXEntry } from './edits';

const CONTRACTS_PATH_X = 'schemas/x.contracts.json';
const CONTRACTS_PATH_Z = 'schemas/z.contracts.json';
const BACKUP = 'schemas/x.contracts.20260101T000000Z.bak.json';
const GONE = toJsonText(contractsOf('sch_gone', '/of/gone'));
const NEWER = toJsonText({ ...contractsOf('sch_gone'), formatVersion: 99 });
const MARKS = '<<<<<<< HEAD\n{"schemaId": "sch_x"}\n=======\n{}\n>>>>>>> theirs\n';

function times(world: World, one: Window, line: string) {
  return callsOfWindow(world, one).filter((call) => call === line).length;
}

/** Right after the contracts of X were written in the pass number `pass`. */
function afterWrite(one: Window, act: () => Promise<unknown>, pass = 1) {
  one.storage.before({ op: 'readText', ends: 'project.json', nth: pass * 2 }, async () => {
    await act();
  });
}

/** The path of the contract as the project opened anew reads it; null when there are no contracts. */
async function readAnew(world: World): Promise<unknown> {
  const tap = new Tap(world.inner);
  const project = ok(await openProject(tap, world.dir));
  const loaded = ok(await loadContracts({ adapter: tap, project }, SCHEMA_X.id));

  return loaded.kind === 'ours'
    ? ((loaded.doc.edges.e_1 as { path: string }[] | undefined)?.[0]?.path ?? null)
    : loaded.kind;
}

async function start() {
  const world = await memoryWorld([SCHEMA_X, SCHEMA_Z]);
  const one = await world.open();

  return { world, one, first: await world.snap() };
}

describe('the contracts are erased right after the write: the save puts them there again', () => {
  interface DropCase {
    isGoneBefore: boolean;
    act: (world: World) => Promise<unknown>;
    more: string[];
  }

  it.each<[string, DropCase]>([
    [
      'the entry is dropped and the contracts are erased',
      {
        isGoneBefore: false,
        act: async (world) => {
          await dropSchemaXEntry(world);
          await world.remove(CONTRACTS_PATH_X);
        },
        more: [],
      },
    ],
    [
      'the entry is dropped and the contracts are renamed to a copy',
      {
        isGoneBefore: false,
        act: async (world) => {
          await dropSchemaXEntry(world);
          await world.move(CONTRACTS_PATH_X, BACKUP);
        },
        more: [BACKUP],
      },
    ],
    [
      'the entry was gone before, the contracts are erased',
      { isGoneBefore: true, act: (world) => world.remove(CONTRACTS_PATH_X), more: [] },
    ],
  ])('%s', async (_label, { isGoneBefore, act, more }) => {
    const { world, one, first } = await start();

    if (isGoneBefore) {
      await dropSchemaXEntry(world);
    }

    let kept: Record<string, string | undefined> = {};

    afterWrite(one, async () => {
      await act(world);
      kept = part(await world.snap(), more);
    });

    const result = await one.contracts(SCHEMA_X.id, '/edit');

    expect(result).toMatchObject({ ok: true, restored: [SCHEMA_X.id], value: { aside: null } });
    expect(result).not.toHaveProperty('isLost');
    expect(
      (await world.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id),
    ).toMatchObject({
      file: SCHEMA_X.file,
      name: SCHEMA_X.name,
    });
    expect(times(world, one, `writeText ${CONTRACTS_PATH_X}`)).toBe(2);
    const after = await world.snap();

    expect(part(after, [SCHEMA_X.file, SCHEMA_Z.file, CONTRACTS_PATH_Z])).toEqual(
      part(first, [SCHEMA_X.file, SCHEMA_Z.file, CONTRACTS_PATH_Z]),
    );
    expect(part(after, more)).toEqual(kept);
    expect(await backupCopies(world)).toEqual(more.map((name) => name.slice('schemas/'.length)));
    expect((await world.entries()).find((listedEntry) => listedEntry.id === SCHEMA_Z.id)).toEqual({
      id: SCHEMA_Z.id,
      file: SCHEMA_Z.file,
      name: SCHEMA_Z.name,
    });
    expect(await readAnew(world)).toBe('/edit');
    await world.healthy();
  });
});

describe('"Start over" under the same interference: an empty file and one copy', () => {
  const BROKEN = '{oops';
  const OF_SCHEMA_Z = toJsonText(contractsOf(SCHEMA_Z.id, '/put there'));

  it.each<[string, string | null, 'ok' | 'schema_mismatch']>([
    ['the contracts are erased', null, 'ok'],
    ['the former broken file is put back', BROKEN, 'ok'],
    ['the file of the live Z is put there', OF_SCHEMA_Z, 'schema_mismatch'],
  ])('%s', async (_label, there, code) => {
    const { world, one } = await start();

    await world.put(CONTRACTS_PATH_X, BROKEN);

    afterWrite(one, async () => {
      await dropSchemaXEntry(world);

      if (there === null) {
        await world.remove(CONTRACTS_PATH_X);
      } else {
        await world.put(CONTRACTS_PATH_X, there);
      }
    });

    const result = await one.startOver(SCHEMA_X.id, CONTRACTS_PATH_X);
    const all = await backupCopies(world);

    expect(all).toHaveLength(1);
    expect(await world.get(`schemas/${all[0]!}`)).toBe(BROKEN);
    const aside = world.path(`schemas/${all[0]!}`);

    if (code === 'ok') {
      expect(result).toMatchObject({ ok: true, restored: [SCHEMA_X.id], value: { aside } });
      expect(await world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
      expect(JSON.parse(await world.get(CONTRACTS_PATH_X))).toMatchObject({
        schemaId: SCHEMA_X.id,
        edges: {},
      });
      expect(await readAnew(world)).toBeNull();
    } else {
      expect(result).toMatchObject({ ok: false, isWritten: false, aside, error: { code } });
      expect(await world.fileOf(SCHEMA_X.id)).toBeUndefined();
      expect(await world.get(CONTRACTS_PATH_X)).toBe(there);
    }
  });

  it('other bytes are put there: a copy of its own, the first one is told', async () => {
    const { world, one } = await start();

    await world.put(CONTRACTS_PATH_X, BROKEN);

    afterWrite(one, async () => {
      await dropSchemaXEntry(world);
      await world.put(CONTRACTS_PATH_X, MARKS);
    });

    const result = await one.startOver(SCHEMA_X.id, CONTRACTS_PATH_X);

    expect(result.ok).toBe(true);
    const all = await backupCopies(world);
    const texts = await Promise.all(all.map((name) => world.get(`schemas/${name}`)));

    expect([...texts].sort()).toEqual([BROKEN, MARKS].sort());
    expect(result).toHaveProperty(
      'value.aside',
      world.path(`schemas/${all[texts.indexOf(BROKEN)]!}`),
    );
  });

  it('the empty file is erased in the repeat too: io on project.json, no entry, one copy', async () => {
    const { world, one } = await start();

    await world.put(CONTRACTS_PATH_X, BROKEN);

    for (const pass of [1, 2]) {
      afterWrite(
        one,
        async () => {
          await dropSchemaXEntry(world);
          await world.remove(CONTRACTS_PATH_X);
        },
        pass,
      );
    }

    const result = await one.startOver(SCHEMA_X.id, CONTRACTS_PATH_X);

    expect(result).toMatchObject({
      ok: false,
      isWritten: false,
      error: { code: 'io', path: world.path('project.json') },
    });
    expect(await world.fileOf(SCHEMA_X.id)).toBeUndefined();
    expect(await world.has(CONTRACTS_PATH_X)).toBe(false);
    expect(times(world, one, `writeText ${CONTRACTS_PATH_X}`)).toBe(2);
    expect(await backupCopies(world)).toHaveLength(1);
  });
});

const OUTCOMES: [string, string, 'copied' | 'schema_mismatch' | 'newer_version'][] = [
  [
    'the contracts of the live Z',
    toJsonText(contractsOf(SCHEMA_Z.id, '/put there')),
    'schema_mismatch',
  ],
  ['the contracts of a schema not in the project', GONE, 'copied'],
  ['JSON without schemaId', '{"formatVersion": 1, "edges": {}}', 'copied'],
  ['merge markers', MARKS, 'copied'],
  ['a newer version', NEWER, 'newer_version'],
];

describe('another file is at the contracts path by the repeat', () => {
  async function repeatOver(there: string) {
    const { world, one, first } = await start();

    afterWrite(one, async () => {
      await dropSchemaXEntry(world);
      await world.put(CONTRACTS_PATH_X, there);
    });

    const result = await one.contracts(SCHEMA_X.id, '/edit');
    const all = await backupCopies(world);

    return { world, result, all, first };
  }

  const UNTOUCHED = [SCHEMA_X.file, SCHEMA_Z.file, CONTRACTS_PATH_Z];

  it.each(OUTCOMES.filter(([, , code]) => code === 'copied'))('%s', async (_label, there) => {
    const { world, result, all, first } = await repeatOver(there);

    expect(all).toHaveLength(1);
    expect(await world.get(`schemas/${all[0]!}`)).toBe(there);
    expect(result).toMatchObject({
      ok: true,
      restored: [SCHEMA_X.id],
      value: { aside: world.path(`schemas/${all[0]!}`) },
    });
    expect(await readAnew(world)).toBe('/edit');
    expect(await world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(part(await world.snap(), UNTOUCHED)).toEqual(part(first, UNTOUCHED));
  });

  it.each(OUTCOMES.filter(([, , code]) => code !== 'copied'))('%s', async (_label, there, code) => {
    const { world, result, all, first } = await repeatOver(there);

    expect(result).toMatchObject({ ok: false, isWritten: false, aside: null, error: { code } });
    expect((result as { error: object }).error).not.toHaveProperty('isSchemaLost');
    expect(all).toEqual([]);
    expect(await world.get(CONTRACTS_PATH_X)).toBe(there);
    expect(await world.fileOf(SCHEMA_X.id)).toBeUndefined();
    expect(part(await world.snap(), UNTOUCHED)).toEqual(part(first, UNTOUCHED));
  });

  // The rules of the bases `absent` and `leftover` stay, a live schema is refused by both on the repeat
  it.each<[string, ContractsBase]>([
    ['absent', { kind: 'absent' }],
    ['leftover', { kind: 'leftover', ownerId: 'sch_gone' }],
  ])('base `%s`: the contracts of Z stay, what is not JSON is copied', async (_label, base) => {
    for (const [there, code] of [
      [toJsonText(contractsOf(SCHEMA_Z.id, '/put there')), 'schema_mismatch'],
      [MARKS, 'copied'],
    ] as const) {
      const { world, one } = await start();

      await world.remove(CONTRACTS_PATH_X);

      afterWrite(one, async () => {
        await dropSchemaXEntry(world);
        await world.put(CONTRACTS_PATH_X, there);
      });

      const result = await one.contracts(SCHEMA_X.id, '/edit', base);

      expect(result.ok).toBe(code === 'copied');
      const texts = Object.entries(await world.snap()).filter(([, content]) => content === there);

      expect(texts.map(([key]) => key)).toEqual(
        code === 'copied' ? [expect.stringMatching(/\.bak\.json$/)] : [CONTRACTS_PATH_X],
      );
    }
  });
});

describe('the check costs one read, and only when the entry comes back', () => {
  const CONTRACTS = [
    'readText project.json',
    'readBytes schemas/x.json',
    'fileMark schemas/x.contracts.json',
    'writeText schemas/x.contracts.json',
    'fileMark schemas/x.contracts.json',
    'readText project.json',
    'writeText project.json',
  ];
  const START_OVER = [
    'readText project.json',
    'readBytes schemas/x.json',
    'readBytes schemas/x.contracts.json',
    'list schemas',
    'writeBytes schemas/x.contracts.20261225T100000Z.bak.json',
    'writeText schemas/x.contracts.json',
    'fileMark schemas/x.contracts.json',
    'readText project.json',
    'writeText project.json',
  ];
  const checked = (lines: string[]) => [
    ...lines.slice(0, -1),
    `readBytes ${CONTRACTS_PATH_X}`,
    'writeText project.json',
  ];
  const write = (one: Window) => one.contracts(SCHEMA_X.id, '/edit');
  const over = (one: Window) => one.startOver(SCHEMA_X.id, CONTRACTS_PATH_X);
  const gone = (world: World) => dropSchemaXEntry(world);
  const unread = async (world: World, one: Window) => {
    await dropSchemaXEntry(world);
    afterWrite(one, async () => one.storage.break('readBytes', CONTRACTS_PATH_X));
  };

  type Act = (one: Window) => Promise<{ ok: boolean }>;
  interface EntryFilesCase {
    arrange: (world: World, one: Window) => Promise<unknown>;
    act: Act;
    expected: string[];
  }

  it.each<[string, EntryFilesCase]>([
    ['the entry is there: contracts', { arrange: async () => {}, act: write, expected: CONTRACTS }],
    [
      'the entry is gone, both files whole: contracts',
      { arrange: gone, act: write, expected: checked(CONTRACTS) },
    ],
    [
      'the entry is gone, both files whole: started over',
      { arrange: gone, act: over, expected: checked(START_OVER) },
    ],
    [
      'the read of the check fails: contracts',
      { arrange: unread, act: write, expected: checked(CONTRACTS) },
    ],
    [
      'the read of the check fails: started over',
      { arrange: unread, act: over, expected: checked(START_OVER) },
    ],
    [
      'the entry is there: started over',
      { arrange: async () => {}, act: over, expected: START_OVER },
    ],
  ])('%s', async (_label, { arrange, act, expected }) => {
    const { world, one } = await start();

    await arrange(world, one);
    expect(await act(one)).toMatchObject({ ok: true });
    expect(await world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(callsOfWindow(world, one)).toEqual(expected);
    expect(times(world, one, `writeText ${CONTRACTS_PATH_X}`)).toBe(1);
  });
});

/** The contracts file at the path of X is there and holds `mark`. */
async function isMarked(world: World, mark: string): Promise<boolean> {
  const isThere = await world.has(CONTRACTS_PATH_X);

  if (!isThere) {
    return false;
  }

  return (await world.get(CONTRACTS_PATH_X)).includes(mark);
}

describe('the answer of a repeat says what lies on the disk (`written`)', () => {
  const lose = async (world: World) => {
    await dropSchemaXEntry(world);

    const isThere = await world.has(CONTRACTS_PATH_X);

    if (isThere) {
      await world.remove(CONTRACTS_PATH_X);
    }
  };

  const ACTS: [string, (one: Window) => Promise<{ ok: boolean }>, string][] = [
    ['contracts', (one) => one.contracts(SCHEMA_X.id, '/edit'), '/edit'],
    ['started over', (one) => one.startOver(SCHEMA_X.id, CONTRACTS_PATH_X), '"edges": {}'],
  ];

  type Row = [string, (world: World, one: Window) => void, string, boolean];
  const rows: Row[] = [
    [
      'the check passed, project.json could not be written',
      (_, one) => one.storage.break('writeText', 'project.json'),
      'io',
      true,
    ],
    [
      'the contracts were written, the second read of project.json fails',
      (_, one) =>
        one.storage.before({ op: 'writeText', ends: CONTRACTS_PATH_X, nth: 1 }, async () =>
          one.storage.break('readText', 'project.json'),
        ),
      'manifest_unreadable',
      true,
    ],
    [
      'the contracts are erased again',
      (world, one) =>
        one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, () => lose(world)),
      'io',
      false,
    ],
    [
      'project.json names another file by then',
      (world, one) =>
        one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
          await world.move(SCHEMA_X.file, 'schemas/moved.json');
          await world.remove(CONTRACTS_PATH_X);
          await world.edit((all) => [
            ...all,
            { id: SCHEMA_X.id, file: 'schemas/moved.json', name: 'x' },
          ]);
        }),
      'io',
      false,
    ],
    [
      'the path is given to another by then',
      (world, one) =>
        one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
          await world.put(SCHEMA_X.file, toJsonText(schemaOf('sch_y', 'x')));
          await world.edit((all) => [...all, { id: 'sch_y', file: SCHEMA_X.file, name: 'x' }]);
        }),
      'contracts_path_conflict',
      false,
    ],
    [
      'the contracts could not be written again',
      (_, one) => one.storage.break('writeText', CONTRACTS_PATH_X),
      'io',
      false,
    ],
  ];

  it.each(rows.flatMap((row) => ACTS.map((act) => [row[0], act[0], { row, act }] as const)))(
    '%s: %s',
    async (_label, _action, { row: [, inRepeat, code, isWritten], act: [, act, mark] }) => {
      const { world, one, first } = await start();

      afterWrite(one, async () => {
        await lose(world);
        inRepeat(world, one);
      });

      const result = await act(one);

      // `isRepeated`: another program had a hand in it, so the session trusts nothing it knew
      expect(result).toMatchObject({
        ok: false,
        isWritten,
        isRepeated: true,
        error: { code },
      });
      const isThere = await isMarked(world, mark);

      expect(isThere).toBe(isWritten);

      // No half of it is told lost: x.json is of X, or the path is another's
      if (code !== 'contracts_path_conflict') {
        expect((result as unknown as { error: object }).error).not.toHaveProperty('isSchemaLost');
        expect(Object.values(await world.snap())).toContain(first[SCHEMA_X.file]);
      }

      // The disk is left alone and works again: the next write lands and the project shows it
      one.storage.mend();

      if (code === 'contracts_path_conflict') {
        return;
      }

      const next = await one.contracts(SCHEMA_X.id, '/later');

      expect(next).toMatchObject({ ok: true });
      expect(await readAnew(world)).toBe('/later');
      expect(await backupCopies(world)).toHaveLength(mark === '/edit' ? 0 : 1);
    },
  );
});

describe('a base with an unknown mark reads the place before the write', () => {
  const UNMARKED = unmarkedBase(contractsOf(SCHEMA_X.id), CONTRACTS_PATH_X);

  it.each(OUTCOMES)('%s', async (_label, there, code) => {
    const { world, one } = await start();

    await world.put(CONTRACTS_PATH_X, there);
    const before = await world.snap();
    const result = await one.contracts(SCHEMA_X.id, '/edit', UNMARKED);

    if (code === 'copied') {
      expect(result).toMatchObject({ ok: true });
      const all = await backupCopies(world);

      expect(await Promise.all(all.map((name) => world.get(`schemas/${name}`)))).toEqual([there]);
      expect(await readAnew(world)).toBe('/edit');
    } else {
      expect(result).toMatchObject({ ok: false, isWritten: false, error: { code } });
      expect(await world.snap()).toEqual(before);
    }
  });

  it('nothing is there: written, no copy', async () => {
    const { world, one } = await start();

    await world.remove(CONTRACTS_PATH_X);
    expect(await one.contracts(SCHEMA_X.id, '/edit', UNMARKED)).toMatchObject({ ok: true });
    expect(await backupCopies(world)).toEqual([]);
  });

  it('the place cannot be read: refused, nothing is written', async () => {
    const { world, one } = await start();

    one.storage.break('readBytes', CONTRACTS_PATH_X);
    const before = await world.snap();

    expect(await one.contracts(SCHEMA_X.id, '/edit', UNMARKED)).toMatchObject({
      ok: false,
      isWritten: false,
      error: { code: 'io', path: world.path(CONTRACTS_PATH_X) },
    });
    expect(await world.snap()).toEqual(before);
  });

  it('project.json names another file by then: that one is read by the same rules', async () => {
    const MOVED_CONTRACTS = 'schemas/moved.contracts.json';

    for (const [there, code, copies] of [
      [toJsonText(contractsOf(SCHEMA_Z.id, '/put there')), 'schema_mismatch', 0],
      [GONE, 'copied', 1],
      [toJsonText(contractsOf(SCHEMA_X.id, '/older')), 'own, unknown to the window', 1],
      [toJsonText(contractsOf(SCHEMA_X.id)), 'own, the one the window knows', 0],
    ] as const) {
      const { world, one } = await start();

      await world.move(SCHEMA_X.file, 'schemas/moved.json');
      await world.put(MOVED_CONTRACTS, there);
      await world.edit((all) =>
        all.map((listedEntry) =>
          listedEntry.id === SCHEMA_X.id
            ? { ...listedEntry, file: 'schemas/moved.json' }
            : listedEntry,
        ),
      );
      const result = await one.contracts(SCHEMA_X.id, '/edit', UNMARKED);

      expect(result.ok, code).toBe(code !== 'schema_mismatch');

      if (result.ok) {
        expect(await readAnew(world)).toBe('/edit');
      } else {
        expect(await world.get(MOVED_CONTRACTS)).toBe(there);
      }

      expect(await backupCopies(world), code).toHaveLength(copies);
    }
  });
});

describe('a refusal of the first pass is no refusal of a repeat', () => {
  interface FailedWriteCase {
    arrange: (world: World, one: Window) => Promise<unknown>;
    code: string;
    isWritten: boolean;
  }

  it.each<[string, FailedWriteCase]>([
    [
      'the contracts cannot be written',
      {
        arrange: async (_, one) => one.storage.break('writeText', CONTRACTS_PATH_X),
        code: 'io',
        isWritten: false,
      },
    ],
    [
      'project.json cannot be read',
      {
        arrange: async (world) => world.put('project.json', '{oops'),
        code: 'manifest_unreadable',
        isWritten: false,
      },
    ],
    [
      'project.json cannot be written',
      {
        arrange: async (_, one) => one.storage.break('writeText', 'project.json'),
        code: 'io',
        isWritten: true,
      },
    ],
    [
      'x.json is of Z',
      {
        arrange: (world) => world.put(SCHEMA_X.file, toJsonText(schemaOf(SCHEMA_Z.id, 'z'))),
        code: 'schema_mismatch',
        isWritten: false,
      },
    ],
  ])('%s', async (_label, { arrange, code, isWritten }) => {
    for (const act of [
      (one: Window) => one.contracts(SCHEMA_X.id, '/edit'),
      (one: Window) => one.startOver(SCHEMA_X.id, CONTRACTS_PATH_X),
    ]) {
      const { world, one } = await start();

      await arrange(world, one);
      const result = await act(one);

      expect(result).toMatchObject({ ok: false, isWritten, error: { code } });
      expect(result).not.toHaveProperty('isRepeated');
    }
  });
});

it('the date of the entry that came back is the one of the write, its name the one of the window', async () => {
  const { world, one } = await start();

  afterWrite(one, async () => {
    await dropSchemaXEntry(world);
    await world.remove(CONTRACTS_PATH_X);
  });

  ok(await one.contracts(SCHEMA_X.id, '/edit'));
  const entry = (await world.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id)!;

  expect(entry.updatedAt).toBe('2026-12-25T10:00:00.000Z');
  expect(entry.updatedAt).not.toBe(FIRST_DAY);
});
