// @vitest-environment node
// Another program moves the files of X right after its contracts were written, and the repeat is refused. `isWritten`
// must say what lies in the contracts file that project.json names.
import { describe, expect, it } from 'vitest';
import { contractsFileOf } from '@/storage/projects';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { Meddler, writtenBy } from './meddler';
import {
  Tap,
  Window,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  makeWorld,
  memoryWorld,
  schemaOf,
  toJsonText,
  textAt,
} from './support';
import type { World } from './support';
import { callsOfWindow } from './observe';
import { dropSchemaXEntry } from './edits';

const CONTRACTS_PATH_X = contractsFileOf(SCHEMA_X.file);
const MOVED = 'schemas/moved.json';
const MOVED_CONTRACTS = 'schemas/moved.contracts.json';
const AGAIN = 'schemas/again.json';
const CONTRACTS_PATH_A = 'schemas/again.contracts.json';
const MANIFEST = 'project.json';
const EDIT = toJsonText(contractsOf(SCHEMA_X.id, '/edit'));
const EMPTY = toJsonText({ formatVersion: 1, schemaId: SCHEMA_X.id, edges: {} });

function point(world: World, file: string) {
  return world.edit((all) =>
    all.map((entry) => (entry.id === SCHEMA_X.id ? { ...entry, file } : entry)),
  );
}

async function movePair(world: World, from: string, to: string) {
  await world.move(from, to);
  await world.move(contractsFileOf(from), contractsFileOf(to));
  await point(world, to);
}

/**
 * The reads of project.json of one write: the place, then (the contracts are on the disk) the stamp; then the repeat.
 */
const STAMP = 2;
const PLACE_AGAIN = 3;
const STAMP_AGAIN = 4;

function during(one: Window, nth: number, act: () => Promise<unknown> | void) {
  one.storage.before({ op: 'readText', ends: MANIFEST, nth }, async () => {
    await act();
  });
}

function edit(one: Window) {
  return one.contracts(SCHEMA_X.id, '/edit');
}

async function started() {
  const world = await memoryWorld([SCHEMA_X, SCHEMA_Z]);

  return { world, one: await world.open() };
}

describe('the text of this save lies in the file named: written', () => {
  it.each<[string, string, (world: World, one: Window) => void]>([
    [
      'the files moved, the repeat cannot write',
      MOVED_CONTRACTS,
      (world, one) => {
        one.storage.break('writeText', MOVED_CONTRACTS);
        during(one, STAMP, () => movePair(world, SCHEMA_X.file, MOVED));
      },
    ],
    [
      'the files moved, the repeat cannot read project.json',
      MOVED_CONTRACTS,
      (world, one) => {
        during(one, STAMP, () => movePair(world, SCHEMA_X.file, MOVED));
        during(one, PLACE_AGAIN, () => one.storage.break('readText', MANIFEST));
      },
    ],
    [
      'the files moved, and moved again after the write of the repeat',
      CONTRACTS_PATH_A,
      (world, one) => {
        during(one, STAMP, () => movePair(world, SCHEMA_X.file, MOVED));
        during(one, STAMP_AGAIN, () => movePair(world, MOVED, AGAIN));
      },
    ],
    [
      'the entry and the schema file went, the repeat cannot write',
      CONTRACTS_PATH_X,
      (world, one) => {
        during(one, STAMP, async () => {
          await dropSchemaXEntry(world);
          await world.remove(SCHEMA_X.file);
          one.storage.break('writeText', CONTRACTS_PATH_X);
        });
      },
    ],
  ])('%s', async (_what, file, meddle) => {
    const { world, one } = await started();

    meddle(world, one);
    expect(await edit(one)).toMatchObject({ ok: false, isWritten: true, isRepeated: true });
    expect(await world.get(file)).toBe(EDIT);
  });
});

describe('something else is there: not written', () => {
  const [first] = contractsOf(SCHEMA_X.id, '/edit').edges.e_1!;
  const other = {
    ...contractsOf(SCHEMA_X.id),
    edges: { e_1: [{ ...(first as object), title: 'theirs' }] },
  };

  interface MovedFileCase {
    file: string;
    there: string | null;
    meddle: (world: World, one: Window) => void;
  }

  it.each<[string, MovedFileCase]>([
    [
      'only the schema moved, the edit stayed under the former name',
      {
        file: MOVED_CONTRACTS,
        there: null,
        meddle: (world, one) =>
          during(one, STAMP, async () => {
            await world.move(SCHEMA_X.file, MOVED);
            await point(world, MOVED);
          }),
      },
    ],
    [
      'the contracts of X with another title are there',
      {
        file: MOVED_CONTRACTS,
        there: toJsonText(other),
        meddle: (world, one) =>
          during(one, STAMP, async () => {
            await movePair(world, SCHEMA_X.file, MOVED);
            await world.put(MOVED_CONTRACTS, toJsonText(other));
          }),
      },
    ],
    [
      'the contracts of the live Z are there',
      {
        file: MOVED_CONTRACTS,
        there: toJsonText(contractsOf(SCHEMA_Z.id)),
        meddle: (world, one) =>
          during(one, STAMP, async () => {
            await movePair(world, SCHEMA_X.file, MOVED);
            await world.put(MOVED_CONTRACTS, toJsonText(contractsOf(SCHEMA_Z.id)));
          }),
      },
    ],
    [
      'moved twice, the edit stayed under the first new name',
      {
        file: CONTRACTS_PATH_A,
        there: null,
        meddle: (world, one) => {
          during(one, STAMP, () => movePair(world, SCHEMA_X.file, MOVED));

          during(one, STAMP_AGAIN, async () => {
            await world.move(MOVED, AGAIN);
            await point(world, AGAIN);
          });
        },
      },
    ],
  ])('%s', async (_what, { file, there, meddle }) => {
    const { world, one } = await started();

    one.storage.break('writeText', file);
    meddle(world, one);
    expect(await edit(one)).toMatchObject({ ok: false, isWritten: false, isRepeated: true });
    expect(await world.fileOf(SCHEMA_X.id)).toBe(file.replace('.contracts.json', '.json'));
    const left = await textAt(world, file);

    expect(left).toBe(there);
  });
});

it('the name leads out of schemas/: nothing out of the project is touched, not written', async () => {
  const { world, one } = await started();
  const outside = world.inner.join(world.root, 'outside.contracts.json');

  during(one, STAMP, async () => {
    await world.inner.writeText(outside, EDIT);
    await point(world, '../outside.json');
  });

  expect(await edit(one)).toMatchObject({
    ok: false,
    error: { code: 'unsafe_path' },
    isWritten: false,
    isRepeated: true,
  });
  expect(await world.inner.readText(outside)).toBe(EDIT);
  expect(one.storage.log.filter((call) => !call.path.startsWith(`${world.dir}/`))).toEqual([]);
  expect(
    callsOfWindow(world, one).filter((call) => call.includes('..') || call.includes('outside')),
  ).toEqual([]);
});

it('the name differs in case only, in a storage that tells names apart: not written', async () => {
  const { world, one } = await started();

  one.storage.break('writeText', 'schemas/X.contracts.json');
  during(one, STAMP, () => point(world, 'schemas/X.json'));
  expect(await edit(one)).toMatchObject({ ok: false, isWritten: false, isRepeated: true });
  expect(await world.get(CONTRACTS_PATH_X)).toBe(EDIT);
});

describe('the file named is there and cannot be read', () => {
  interface UnreadableCase {
    act: (one: Window) => Promise<unknown>;
    isWritten: boolean;
    sent: string;
  }

  it.each<[string, UnreadableCase]>([
    ['a save', { act: edit, isWritten: true, sent: EDIT }],
    ['"Start over"', { act: (one) => one.startOver(SCHEMA_X.id), isWritten: false, sent: EMPTY }],
  ])('%s', async (_what, { act, isWritten, sent }) => {
    const { world, one } = await started();

    during(one, STAMP, async () => {
      await movePair(world, SCHEMA_X.file, MOVED);
      one.storage.break('readBytes', MOVED_CONTRACTS);
    });

    expect(await act(one)).toMatchObject({ ok: false, isWritten, isRepeated: true });
    expect(await world.get(MOVED_CONTRACTS)).toBe(sent);
  });
});

it('what one operation noticed is nothing to another one', async () => {
  const [first, second] = [await started(), await started()];

  first.one.storage.break('writeText', MOVED_CONTRACTS);
  second.one.storage.break('writeText', CONTRACTS_PATH_A);
  // Both wait at the same point, so their second looks and their repeats run in turn
  let there = 0;
  let go = () => {};
  const both = new Promise<void>((resolve) => {
    go = resolve;
  });
  const meet = async () => {
    there += 1;

    if (there === 2) {
      go();
    }

    await both;
  };

  during(first.one, STAMP, async () => {
    await movePair(first.world, SCHEMA_X.file, MOVED);
    await meet();
  });

  // Under the name of `b` lie its former contracts, and its text under the name of `a`: a trail of both misleads one
  during(second.one, STAMP, async () => {
    await movePair(second.world, SCHEMA_X.file, AGAIN);
    await second.world.put(MOVED_CONTRACTS, await second.world.get(CONTRACTS_PATH_A));
    await second.world.put(CONTRACTS_PATH_A, toJsonText(contractsOf(SCHEMA_X.id)));
    await meet();
  });

  const [firstResult, secondResult] = await Promise.all([edit(first.one), edit(second.one)]);

  expect([there, firstResult, secondResult]).toMatchObject([
    2,
    { ok: false, isWritten: true, isRepeated: true },
    { ok: false, isWritten: false, isRepeated: true },
  ]);
  first.one.storage.mend();
  first.one.storage.break('readText', MANIFEST);
  const again = await edit(first.one);

  expect(again).toMatchObject({ ok: false, error: { code: 'manifest_unreadable' } });
  expect(again).toMatchObject({ isWritten: false });
  expect(again).not.toHaveProperty('isRepeated');
});

describe('the calls, in their order', () => {
  const PLAIN = [
    `readText ${MANIFEST}`,
    `readBytes ${SCHEMA_X.file}`,
    `fileMark ${CONTRACTS_PATH_X}`,
    `writeText ${CONTRACTS_PATH_X}`,
    `fileMark ${CONTRACTS_PATH_X}`,
    `readText ${MANIFEST}`,
    `writeText ${MANIFEST}`,
  ];
  // The repeat writes to another path: the mark is not the one known, the file is read and asked about again
  const TO_REPEAT = [
    ...PLAIN.slice(0, 6),
    `readText ${MANIFEST}`,
    `readBytes ${MOVED}`,
    `fileMark ${MOVED_CONTRACTS}`,
    `readBytes ${MOVED_CONTRACTS}`,
    `fileMark ${MOVED_CONTRACTS}`,
  ];
  const move = (world: World, one: Window) =>
    during(one, STAMP, () => movePair(world, SCHEMA_X.file, MOVED));

  interface MeddleCase {
    meddle: (world: World, one: Window) => void;
    journal: string[];
    answer: object;
  }

  it.each<[string, MeddleCase]>([
    ['nobody meddles', { meddle: () => {}, journal: PLAIN, answer: { ok: true } }],
    [
      'project.json cannot be written',
      {
        meddle: (_, one) => one.storage.break('writeText', MANIFEST),
        journal: PLAIN,
        answer: { ok: false, isWritten: true },
      },
    ],
    [
      'moved, the repeat passes',
      {
        meddle: move,
        journal: [
          ...TO_REPEAT,
          `writeText ${MOVED_CONTRACTS}`,
          `fileMark ${MOVED_CONTRACTS}`,
          `readText ${MANIFEST}`,
          `writeText ${MANIFEST}`,
          // The file left behind is looked for (`removeIfOwnedBy`)
          `readBytes ${CONTRACTS_PATH_X}`,
        ],
        answer: { ok: true },
      },
    ],
    [
      'moved, the repeat wrote the file and not project.json',
      {
        meddle: (world, one) => {
          move(world, one);
          one.storage.break('writeText', MANIFEST);
        },
        journal: [
          ...TO_REPEAT,
          `writeText ${MOVED_CONTRACTS}`,
          `fileMark ${MOVED_CONTRACTS}`,
          `readText ${MANIFEST}`,
          `writeText ${MANIFEST}`,
        ],
        answer: { ok: false, isWritten: true, isRepeated: true },
      },
    ],
    [
      'moved, the repeat cannot write: one read more',
      {
        meddle: (world, one) => {
          move(world, one);
          one.storage.break('writeText', MOVED_CONTRACTS);
        },
        journal: [...TO_REPEAT, `writeText ${MOVED_CONTRACTS}`, `readBytes ${MOVED_CONTRACTS}`],
        answer: { ok: false, isWritten: true, isRepeated: true },
      },
    ],
    [
      'moved again after the repeat wrote: one read more',
      {
        meddle: (world, one) => {
          move(world, one);
          during(one, STAMP_AGAIN, () => movePair(world, MOVED, AGAIN));
        },
        journal: [
          ...TO_REPEAT,
          `writeText ${MOVED_CONTRACTS}`,
          `fileMark ${MOVED_CONTRACTS}`,
          `readText ${MANIFEST}`,
          `readBytes ${CONTRACTS_PATH_A}`,
        ],
        answer: { ok: false, isWritten: true, isRepeated: true },
      },
    ],
  ])('%s', async (_what, { meddle, journal, answer }) => {
    const { world, one } = await started();

    meddle(world, one);
    expect(await edit(one)).toMatchObject(answer);
    expect(callsOfWindow(world, one)).toEqual(journal);
  });
});

async function removeIfThere(world: World, file: string): Promise<void> {
  const isThere = await world.has(file);

  if (isThere) {
    await world.remove(file);
  }
}

describe('every place of a change and every failure: the answer is what the disk holds', () => {
  type Act = (world: World, index: number) => Promise<unknown>;
  const now = (world: World) => world.fileOf(SCHEMA_X.id);
  const both = (file: string) => [file, contractsFileOf(file)] as const;
  const ACTS: Record<string, Act> = {
    'moves both files': async (world, index) => {
      const file = await now(world);

      if (file === undefined) {
        return;
      }

      const isThere = await world.has(file);

      if (!isThere) {
        return;
      }

      const to = `schemas/moved${index}.json`;

      await world.move(file, to);

      const hasContracts = await world.has(contractsFileOf(file));

      if (hasContracts) {
        await world.move(contractsFileOf(file), contractsFileOf(to));
      }

      await point(world, to);
    },
    'moves the schema alone': async (world, index) => {
      const file = await now(world);

      if (file === undefined) {
        return;
      }

      const isThere = await world.has(file);

      if (!isThere) {
        return;
      }

      await world.move(file, `schemas/alone${index}.json`);
      await point(world, `schemas/alone${index}.json`);
    },
    'moves the files, the old text is there': async (world, index) => {
      await ACTS['moves both files']!(world, index);
      const file = await now(world);

      if (file !== undefined) {
        await world.put(contractsFileOf(file), toJsonText(contractsOf(SCHEMA_X.id)));
      }
    },
    'copies the files, the first ones stay': async (world, index) => {
      const file = await now(world);

      if (file === undefined) {
        return;
      }

      const isThere = await world.has(file);

      if (!isThere) {
        return;
      }

      for (const [i, from] of both(file).entries()) {
        const isFromThere = await world.has(from);

        if (isFromThere) {
          await world.put(both(`schemas/copy${index}.json`)[i]!, await world.get(from));
        }
      }

      await point(world, `schemas/copy${index}.json`);
    },
    'gives the path to Q': async (world, index) => {
      const file = await now(world);

      await ACTS['moves both files']!(world, index);

      const moved = await now(world);

      if (file === undefined || moved === file) {
        return;
      }

      await world.put(file, toJsonText(schemaOf('sch_q', 'q')));
      await world.edit((all) => [
        ...all.filter((entry) => entry.id !== 'sch_q'),
        { id: 'sch_q', file, name: 'q' },
      ]);
    },
    'takes the entry and the schema file': async (world) => {
      const file = await now(world);

      if (file !== undefined) {
        await removeIfThere(world, file);
      }

      await dropSchemaXEntry(world);
    },
    'takes the entry and the contracts': async (world) => {
      const file = await now(world);

      if (file !== undefined) {
        await removeIfThere(world, contractsFileOf(file));
      }

      await dropSchemaXEntry(world);
    },
    'returns the entry': async (world) => {
      const named = await now(world);

      if (named !== undefined) {
        return;
      }

      const hasSheet = await world.has(SCHEMA_X.file);

      if (!hasSheet) {
        await world.put(SCHEMA_X.file, toJsonText(schemaOf(SCHEMA_X.id, 'x')));
      }

      await world.edit((all) => [...all, { id: SCHEMA_X.id, file: SCHEMA_X.file, name: 'x' }]);
    },
  };
  const names = Object.keys(ACTS);

  async function trial(isOver: boolean, acts: [number, string][], failures: number[]) {
    const inner = new MemoryStorage();

    await inner.mkdir('/work');
    const world = await makeWorld(inner, '/work', [SCHEMA_X, SCHEMA_Z]);
    const { project } = await world.open();
    const meddler = new Meddler(inner, world.dir);
    const one = new Window(new Tap(meddler), project);

    await one.enter(inner);

    meddler.arm(
      acts.map(
        ([actText, act], i) =>
          [
            actText,
            async () => {
              await ACTS[act]!(world, i + 1);
            },
          ] as const,
      ) as never,
      failures,
    );

    const result = (await (isOver ? one.startOver(SCHEMA_X.id) : edit(one))) as {
      ok: boolean;
      isWritten?: boolean;
      isRepeated?: true;
    };
    const { is } = writtenBy({
      events: meddler.events,
      files: await meddler.files(),
      dir: world.dir,
      schemaId: SCHEMA_X.id,
      isUnreadable: !isOver,
    });

    return { result, is, calls: meddler.events.filter((event) => event.who === 'window').length };
  }

  type Change = [number, string];
  type Judge = (acts: Change[], failures: number[]) => Promise<number>;

  /** Every change at every call, then a failure or a second change anywhere after it. */
  async function everySchedule(judge: Judge): Promise<void> {
    for (const one of names) {
      for (let index = 1; index <= 6; index += 1) {
        await afterChange(judge, [index, one]);
      }
    }
  }

  async function afterChange(judge: Judge, first: Change): Promise<void> {
    const [index] = first;
    const length = await judge([first], []);

    // One failure anywhere after the change
    for (let position = index; position <= length + 1; position += 1) {
      await judge([first], [position]);
    }

    // A second change anywhere after the first, and the last write refused as well as not
    for (const two of names) {
      await afterSecond(judge, first, { two, length });
    }
  }

  async function afterSecond(judge: Judge, first: Change, { two, length }: Second): Promise<void> {
    for (let laterIndex = first[0] + 1; laterIndex <= length + 1; laterIndex += 1) {
      await judge([first, [laterIndex, two]], []);
      await judge([first, [laterIndex, two]], [laterIndex]);
    }
  }

  interface Second {
    two: string;
    length: number;
  }

  it.each([
    ['a save', false],
    ['"Start over"', true],
  ])(
    '%s',
    async (_what, isOver) => {
      const bad: string[] = [];
      const seen = { true: 0, false: 0, unknown: 0 };
      const judge = async (acts: [number, string][], failures: number[]) => {
        const { result, is, calls: length } = await trial(isOver, acts, failures);

        if (result.ok || result.isRepeated !== true) {
          return length;
        }

        if (is === undefined) {
          seen.unknown += 1;
        } else {
          seen[`${result.isWritten === true}`] += 1;

          if (result.isWritten !== is) {
            bad.push(
              `${JSON.stringify({ acts, failures })}: written ${result.isWritten}, the disk: ${is}`,
            );
          }
        }

        return length;
      };

      await everySchedule(judge);

      expect(bad).toEqual([]);
      expect(seen.true).toBeGreaterThanOrEqual(100);
      expect(seen.false).toBeGreaterThanOrEqual(100);
      // Changed after the repeat wrote it and looked at project.json: nobody could see that
      expect(seen.unknown).toBeLessThan((seen.true + seen.false) / 5);
    },
    60_000,
  );
});
