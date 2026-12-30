// @vitest-environment node
// Through the session: X is gone from the project, and one save of any edit of it puts the schema and its contracts on
// the disk. The files are read past the application.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contractsFileOf } from '@/storage/projects';
import { SCHEMA_X, contractsOf, toJsonText } from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X, edited, createStage, until } from './stage';
import type { Stage } from './stage';
import {
  FORWARD,
  MANIFEST,
  NEW_FILE,
  REVERSED,
  allWrites,
  docOf,
  guardOf,
  leaveQuietly,
  lose,
  others,
  pairAt,
  park,
  reopened,
  statuses,
  takeOut,
  watched,
  writesOf,
  jsonAt,
  parkedIn,
} from './move';
import type { Place } from './move';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const PLACES: Place[] = ['gone', 'twin'];

/** The autosave writes, or the person presses "Save". */
async function written(stage: Stage, autosave: boolean) {
  if (autosave) {
    await vi.advanceTimersByTimeAsync(1500);
  } else {
    await stage.save();
  }
}

function expectSaved(stage: Stage) {
  expect(stage.error()).toBeUndefined();
  expect(stage.status()).toBe('saved');
  expect(stage.open().persistence.hasUnsavedChanges()).toBe(false);
}

function addContract(stage: Stage) {
  stage.dispatch({
    type: 'addContract',
    edgeId: 'e_1',
    contract: { id: 'c_2', form: 'http', method: 'GET', path: '/n' },
  });
}

/** X opens in the project opened anew, with the contracts of the window. */
async function expectOpensAgain(stage: Stage, file: string) {
  const { project, schema, contracts } = await reopened(stage);

  expect(project.manifest.schemas.find((entry) => entry.id === SCHEMA_X.id)).toMatchObject({
    file,
    name: 'x',
  });
  expect(schema.ok).toBe(true);
  expect(contracts).toMatchObject({ ok: true, value: { kind: 'ours', doc: docOf(stage) } });
}

describe('S-3 an edit of the contracts alone brings X back with its contracts', () => {
  it.each<[Place, boolean, string]>([
    ['gone', true, 'a field'],
    ['twin', true, 'a field'],
    ['gone', false, 'a field'],
    ['twin', false, 'a field'],
    ['twin', true, 'one contract more'],
  ])('%s, autosave %s, %s', async (place, autosave, what) => {
    const stage = await edited({ autosave });

    await lose(stage, place);
    const rest = await others(stage, place);

    if (autosave) {
      vi.useFakeTimers();
    }

    const seen = statuses(stage);

    if (what === 'a field') {
      stage.retitle('work');
    } else {
      addContract(stage);
    }

    await written(stage, autosave);
    expectSaved(stage);
    expect(seen).not.toContain('error');
    const file = NEW_FILE[place];

    expect((await stage.world.entries()).find((entry) => entry.id === SCHEMA_X.id)).toMatchObject({
      file,
      name: 'x',
    });
    const doc = await jsonAt(stage, contractsFileOf(file));

    if (what === 'a field') {
      expect(doc.edges.e_1[0]!.title).toBe('work');
    } else {
      expect(doc.edges.e_1.map((contract: { id: string }) => contract.id)).toEqual(['c_1', 'c_2']);
    }

    expect(await others(stage, place)).toEqual(rest);
    expect(await stage.copies()).toEqual([]);
    await expectOpensAgain(stage, file);
  });
});

interface Saving {
  before: (stage: Stage) => Promise<void>;
  act: (stage: Stage) => void;
  pair: object;
}

describe('S-4 a reversal, its undo and its redo are saved with both parts', () => {
  const reverseAndSave = async (stage: Stage) => {
    stage.reverse();
    await stage.save();
  };

  it.each<[string, Place, Saving]>([
    [
      'reverses',
      'gone',
      { before: async () => {}, act: (stage) => stage.reverse(), pair: REVERSED },
    ],
    [
      'reverses',
      'twin',
      { before: async () => {}, act: (stage) => stage.reverse(), pair: REVERSED },
    ],
    [
      'undoes',
      'gone',
      { before: reverseAndSave, act: (stage) => stage.editor().undo(), pair: FORWARD },
    ],
    [
      'undoes',
      'twin',
      { before: reverseAndSave, act: (stage) => stage.editor().undo(), pair: FORWARD },
    ],
    [
      'redoes',
      'twin',
      {
        before: async (stage) => {
          await reverseAndSave(stage);
          stage.editor().undo();
          await stage.save();
        },
        act: (stage) => stage.editor().redo(),
        pair: REVERSED,
      },
    ],
  ])('%s, %s', async (_label, place, { before, act, pair }) => {
    const stage = await edited();

    await before(stage);
    expectSaved(stage);
    await lose(stage, place);
    const rest = await others(stage, place);

    act(stage);
    await stage.save();
    expectSaved(stage);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(NEW_FILE[place]);
    expect(await pairAt(stage, NEW_FILE[place])).toEqual(pair);
    expect(await others(stage, place)).toEqual(rest);
    await expectOpensAgain(stage, NEW_FILE[place]);
  });
});

it.each(PLACES)(
  'S-5 an edit of the sheet brings back contracts nobody changed: %s',
  async (place) => {
    const stage = await edited();

    await lose(stage, place);
    const file = NEW_FILE[place];

    stage.move(40);
    await stage.save();
    expectSaved(stage);
    expect(await jsonAt(stage, contractsFileOf(file))).toEqual(docOf(stage));
    expect((await stage.nodeOnDisk(file)).x).toBe(40);
    await expectOpensAgain(stage, file);
    const from = stage.storage.log.length;

    stage.move(50);
    await stage.save();
    expectSaved(stage);
    expect(writesOf(stage, contractsFileOf(file), from)).toBe(0);
    expect((await stage.nodeOnDisk(file)).x).toBe(50);
  },
);

interface EmptyCase {
  make: () => Promise<Stage>;
  act: (stage: Stage) => void;
  isFileThere: boolean;
}

describe('S-6 a contracts file appears only when there is something to write', () => {
  const blank = async (extra: object = {}) => {
    const stage = await createStage();

    await stage.world.put(
      CONTRACTS_PATH_X,
      toJsonText({ formatVersion: 1, schemaId: SCHEMA_X.id, edges: {}, ...extra }),
    );
    await stage.open().contracts.enter();
    await stage.save();
    expect(docOf(stage)!.edges.e_1 ?? []).toEqual([]);

    return stage;
  };

  it.each<[string, EmptyCase]>([
    ['the document is empty', { make: () => blank(), act: () => {}, isFileThere: false }],
    ['the view was never opened', { make: () => createStage(), act: () => {}, isFileThere: false }],
    [
      'the file was not found',
      {
        make: async () => {
          const stage = await createStage();

          await stage.world.remove(CONTRACTS_PATH_X);
          await stage.open().contracts.enter();
          expect(stage.editor().contracts.kind).toBe('blocked');

          return stage;
        },
        act: () => {},
        isFileThere: false,
      },
    ],
    [
      'the last contract was removed and that is not saved',
      {
        make: () => edited(),
        act: (stage) =>
          stage.dispatch({ type: 'removeContract', edgeId: 'e_1', contractId: 'c_1' }),
        isFileThere: true,
      },
    ],
    // a key this format does not know is kept, so such a document is not empty
    [
      'no contracts, but an unknown key',
      { make: () => blank({ later: { a: 1 } }), act: () => {}, isFileThere: true },
    ],
  ])('%s', async (_label, { make, act, isFileThere }) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stage = await make();

    await takeOut(stage);
    act(stage);
    stage.move(40);
    await stage.save();
    expectSaved(stage);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(isFileThere);

    if (isFileThere) {
      expect((await jsonAt(stage, CONTRACTS_PATH_X)).edges.e_1 ?? []).toEqual([]);
    }

    expect(errors).not.toHaveBeenCalled();
  });
});

describe('S-7 the first return did not write project.json: the repeat brings the contracts', () => {
  it.each<[Place, string, (stage: Stage) => void]>([
    ['gone', 'the sheet', (stage) => stage.move(40)],
    ['twin', 'the sheet', (stage) => stage.move(40)],
    ['gone', 'a field', (stage) => stage.retitle('work')],
    ['twin', 'a reversal', (stage) => stage.reverse()],
  ])('%s, %s', async (place, what, act) => {
    const stage = await edited();

    await lose(stage, place);
    const rest = await others(stage, place);
    const file = NEW_FILE[place];

    act(stage);
    stage.storage.break('writeText', MANIFEST);
    await stage.save();
    expect(stage.status()).toBe('error');
    expect(stage.error()).toMatchObject({ code: 'io', path: stage.world.path(MANIFEST) });
    expect(await stage.world.has(file)).toBe(true);
    expect(await stage.world.has(contractsFileOf(file))).toBe(false);
    stage.storage.mend();
    await stage.save();
    expectSaved(stage);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(file);
    expect(await jsonAt(stage, contractsFileOf(file))).toEqual(docOf(stage));
    expect(await pairAt(stage, file)).toEqual(what === 'a reversal' ? REVERSED : FORWARD);
    expect(await stage.world.has('schemas/x-3.json')).toBe(false);
    expect(await stage.copies()).toEqual([]);
    expect(await others(stage, place)).toEqual(rest);
  });
});

describe('S-13 an edit undone before the save does not bring X back', () => {
  it.each<[boolean, string, (stage: Stage) => void]>([
    [true, 'a field', (stage) => stage.retitle('work')],
    [true, 'a reversal', (stage) => stage.reverse()],
    [false, 'the sheet', (stage) => stage.move(40)],
  ])('autosave %s, %s', async (autosave, _what, act) => {
    const stage = await edited({ autosave });

    await takeOut(stage);
    vi.useFakeTimers();
    act(stage);
    stage.editor().undo();

    if (autosave) {
      await vi.advanceTimersByTimeAsync(2000);
    } else {
      await stage.save();
    }

    expect(allWrites(stage)).toEqual([]);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();
    expect(await stage.world.names()).toEqual(['z.contracts.json', 'z.json']);
    vi.useRealTimers();
    await leaveQuietly(stage);
  });
});

interface Ordered {
  act: (stage: Stage) => void;
  order: (from: number, stage: Stage, file: string) => void;
}

describe('S-14 an undo after the return leaves X in the project as it was before the edit', () => {
  it.each<[Place, string, Ordered]>([
    [
      'gone',
      'a field',
      {
        act: (stage) => stage.retitle('work'),
        order: (from, stage, file) => expect(writesOf(stage, file, from)).toBe(0),
      },
    ],
    [
      'twin',
      'a reversal',
      {
        act: (stage) => stage.reverse(),
        order: (from, stage, file) => {
          const calls = stage.calls(from);
          const [contractsAt, x] = [contractsFileOf(file), file].map((filePath) =>
            calls.indexOf(`writeText ${filePath}`),
          );

          expect(contractsAt).toBeGreaterThanOrEqual(0);
          expect(x).toBeGreaterThan(contractsAt!);
        },
      },
    ],
    [
      'twin',
      'the sheet',
      {
        act: (stage) => stage.move(40),
        order: (from, stage, file) => expect(writesOf(stage, contractsFileOf(file), from)).toBe(0),
      },
    ],
  ])('%s, %s', async (place, _what, { act, order }) => {
    const stage = await edited();
    const [schema, contracts] = [
      await jsonAt(stage, SCHEMA_X.file),
      await jsonAt(stage, CONTRACTS_PATH_X),
    ];

    await lose(stage, place);
    const file = NEW_FILE[place];

    act(stage);
    await stage.save();
    expectSaved(stage);
    const from = stage.storage.log.length;

    stage.editor().undo();
    await stage.save();
    expectSaved(stage);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(file);
    expect(await jsonAt(stage, file)).toEqual(schema);
    expect(await jsonAt(stage, contractsFileOf(file))).toEqual(contracts);
    expect(await pairAt(stage, file)).toEqual(FORWARD);
    order(from, stage, file);
  });
});

interface TwoEdits {
  first: (stage: Stage) => void;
  file: string;
  second: string;
  then: (stage: Stage) => void;
  pair: object;
  title: string;
}

describe('S-15 an edit between the writes of the return: the disk has what the screen shows', () => {
  it.each<[string, TwoEdits]>([
    [
      'a reversal',
      {
        first: (stage) => stage.reverse(),
        file: SCHEMA_X.file,
        second: 'its undo',
        then: (stage) => stage.editor().undo(),
        pair: FORWARD,
        title: 'loaded',
      },
    ],
    [
      'a reversal',
      {
        first: (stage) => stage.reverse(),
        file: CONTRACTS_PATH_X,
        second: 'its undo',
        then: (stage) => stage.editor().undo(),
        pair: FORWARD,
        title: 'loaded',
      },
    ],
    [
      'a field',
      {
        first: (stage) => stage.retitle('w'),
        file: SCHEMA_X.file,
        second: 'a reversal',
        then: (stage) => stage.reverse(),
        pair: REVERSED,
        title: 'w',
      },
    ],
    [
      'the sheet',
      {
        first: (stage) => stage.move(4),
        file: SCHEMA_X.file,
        second: 'a field',
        then: (stage) => stage.retitle('w'),
        pair: FORWARD,
        title: 'w',
      },
    ],
  ])(
    '%s, and another edit during a write (row %#)',
    async (_action, { first, file, then, pair, title }) => {
      const stage = await edited();

      await takeOut(stage);
      first(stage);
      const gate = park(stage, file);
      const saving = stage.save();

      await parkedIn(gate, saving);
      then(stage);
      gate.go();
      await saving;
      expectSaved(stage);
      expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
      expect(await pairAt(stage, SCHEMA_X.file)).toEqual(pair);
      expect(await stage.titleOnDisk()).toBe(title);
      expect(await jsonAt(stage, CONTRACTS_PATH_X)).toEqual(docOf(stage));
      expect(stage.editor().schema.edges[0]!.from.node).toBe((pair as { from: string }).from);
    },
  );
});

it('S-16 the reversal is undone between the writes and x.json is written no more: no half can be kept', async () => {
  const stage = await edited();

  await takeOut(stage);
  stage.reverse();
  const gate = park(stage, SCHEMA_X.file);
  const saving = stage.save();

  await parkedIn(gate, saving);
  stage.editor().undo();
  stage.storage.before({ op: 'writeText', ends: SCHEMA_X.file, nth: 1 }, () =>
    stage.storage.break('writeText', SCHEMA_X.file),
  );
  gate.go();
  await saving;
  const question = await stage.leave();
  const pair = await pairAt(stage, SCHEMA_X.file);
  const isApart =
    pair !== null &&
    JSON.stringify(pair) !== JSON.stringify(FORWARD) &&
    JSON.stringify(pair) !== JSON.stringify(REVERSED);

  expect(question.hasHalfSavedLink ?? false).toBe(isApart);
  // the case is the one it is meant to be: the undone contracts beside the turned schema
  expect(isApart).toBe(true);
  stage.storage.mend();
  stage.session.answerLeave('save');
  await until(() => expect(stage.onLeave).toHaveBeenCalledTimes(1));
  expect(await pairAt(stage, SCHEMA_X.file)).toEqual(FORWARD);
});

it('S-28 the reversal is undone while the contracts wait for their refusal: no reversed view on the disk', async () => {
  const stage = await edited();

  await takeOut(stage);
  stage.reverse();
  const gate = park(stage, MANIFEST, { nth: 1, op: 'readText' });
  const saving = stage.save();

  await parkedIn(gate, saving);
  stage.editor().undo();
  gate.go();
  await saving;
  expectSaved(stage);

  const fileOfX = await stage.world.fileOf(SCHEMA_X.id);

  if (fileOfX === undefined) {
    expect(await stage.world.names()).toEqual(['z.contracts.json', 'z.json']);
  } else {
    expect(await pairAt(stage, SCHEMA_X.file)).toEqual(FORWARD);
  }
});

it('S-17 X is taken out again and again: one pass a save', async () => {
  const stage = await edited();

  await takeOut(stage);
  // right after X came to project.json: before the next read of it
  const again = (): void =>
    stage.storage.before({ op: 'writeText', ends: MANIFEST, nth: 1 }, () =>
      stage.storage.before({ op: 'readText', ends: MANIFEST, nth: 1 }, async () => {
        await stage.dropEntry();
        await stage.world.remove(SCHEMA_X.file);
        again();
      }),
    );

  again();
  stage.reverse();
  await stage.save();
  expect(stage.status()).toBe('error');
  expect(stage.error()).toMatchObject({ code: 'schema_not_found' });
  expect(writesOf(stage, SCHEMA_X.file)).toBe(1);
  expect(writesOf(stage, CONTRACTS_PATH_X)).toBe(0);
  expect(stage.open().persistence.hasSettledContracts()).toBe(false);
  stage.storage.forget();
  await stage.save();
  expectSaved(stage);
  expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
  expect(await pairAt(stage, SCHEMA_X.file)).toEqual(REVERSED);
});

it.each<[Place, 'leave' | 'close']>([
  ['twin', 'leave'],
  ['gone', 'close'],
])('S-21 the reversal in a schema of another window: %s, then %s', async (place, way) => {
  const stage = await edited();

  await lose(stage, place);
  const rest = await others(stage, place);

  stage.reverse();
  await stage.save();
  expectSaved(stage);
  expect(await pairAt(stage, NEW_FILE[place])).toEqual(REVERSED);
  expect(await others(stage, place)).toEqual(rest);
  expect(await stage.copies()).toEqual([]);
  const before = await stage.world.snap();

  if (way === 'leave') {
    await leaveQuietly(stage);
  } else {
    const { guard, close } = guardOf(stage);
    const closing = close();

    await closing.done;
    expect(guard.getState().open).toBe(false);
    expect(closing.stopped()).toBe(false);
  }

  expect(await stage.world.snap()).toEqual(before);
});

describe('S-27 the entry is gone and x.json has the marks of a merge: the edit loses no part (G-29)', () => {
  const JUNK = '<<<<<<< HEAD\n{"id":"sch_x"}\n=======\n';

  it.each<[string, (stage: Stage) => void]>([
    ['the sheet', (stage) => stage.move(40)],
    ['a field', (stage) => stage.retitle('work')],
    ['a reversal', (stage) => stage.reverse()],
  ])('%s', async (_what, act) => {
    const stage = await edited();

    await stage.dropEntry();
    await stage.world.put(SCHEMA_X.file, JUNK);
    const old = await stage.world.get(CONTRACTS_PATH_X);

    act(stage);
    await stage.save();
    expectSaved(stage);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe('schemas/x-2.json');
    expect(await stage.world.get(SCHEMA_X.file)).toBe(JUNK);
    expect(await stage.world.get(CONTRACTS_PATH_X)).toBe(old);
    expect(await jsonAt(stage, 'schemas/x-2.contracts.json')).toEqual(docOf(stage));
    await expectOpensAgain(stage, 'schemas/x-2.json');
  });
});

describe('S-40 the entry and x.json go after the contracts were written: both parts come back in one save', () => {
  it.each<[string, (stage: Stage) => void, string, string[], object, string]>([
    [
      'a field',
      (stage) => stage.retitle('w'),
      'all of X',
      [SCHEMA_X.file, CONTRACTS_PATH_X],
      FORWARD,
      'w',
    ],
    [
      'a reversal',
      (stage) => stage.reverse(),
      'all of X',
      [SCHEMA_X.file, CONTRACTS_PATH_X],
      REVERSED,
      'loaded',
    ],
    [
      'a field',
      (stage) => stage.retitle('w'),
      'the entry and x.json',
      [SCHEMA_X.file],
      FORWARD,
      'w',
    ],
    [
      'a reversal',
      (stage) => stage.reverse(),
      'the entry and x.json',
      [SCHEMA_X.file],
      REVERSED,
      'loaded',
    ],
  ])('%s, %s, %s', async (...row) => {
    const [, act, , files, pair, title] = row;
    const bare: string[] = [];
    const stage = await edited({ wrap: (storage, world) => watched(storage, world, bare) });
    const seen = statuses(stage);

    stage.afterWrite(() => takeOut(stage, files));
    act(stage);
    await stage.save();
    expectSaved(stage);
    expect(seen).not.toContain('error');
    expect(bare).toEqual([]);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await pairAt(stage, SCHEMA_X.file)).toEqual(pair);
    expect(await stage.titleOnDisk()).toBe(title);
    expect(await stage.copies()).toEqual([]);
  });
});

describe('S-43 a reversal, the contracts are erased once: the repeat and the schema pass in one save', () => {
  it.each([
    [false, 'reverses', REVERSED],
    [true, 'undoes a saved reversal', FORWARD],
  ])('autosave %s, %s', async (autosave, what, pair) => {
    const stage = await edited({ autosave });

    if (what !== 'reverses') {
      stage.reverse();
      await stage.save();
      expectSaved(stage);
    }

    vi.useFakeTimers();
    stage.storage.log = [];
    stage.afterWrite(() => takeOut(stage, [CONTRACTS_PATH_X]));

    if (what === 'reverses') {
      stage.reverse();
    } else {
      stage.editor().undo();
    }

    await written(stage, autosave);
    expectSaved(stage);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await pairAt(stage, SCHEMA_X.file)).toEqual(pair);
    expect(stage.calls().filter((call) => /^writeText schemas/.test(call))).toEqual([
      `writeText ${CONTRACTS_PATH_X}`,
      `writeText ${CONTRACTS_PATH_X}`,
      `writeText ${SCHEMA_X.file}`,
    ]);
    vi.useRealTimers();
    await leaveQuietly(stage);
  });
});

it('control: the pair of the fixture is forward, and the contracts of X are its own', async () => {
  const stage = await edited();

  expect(await pairAt(stage, SCHEMA_X.file)).toEqual(FORWARD);
  expect((await jsonAt(stage, CONTRACTS_PATH_X)).schemaId).toBe(contractsOf(SCHEMA_X.id).schemaId);
});
