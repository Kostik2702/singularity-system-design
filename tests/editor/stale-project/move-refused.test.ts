// @vitest-environment node
// Through the session: a part of X that is gone from the project is refused, removed in this very window, or lies
// beside the file of another. The files are read past the application.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contractsFileOf } from '@/storage/projects';
import {
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X, edited, createStage, until } from './stage';
import type { Stage } from './stage';
import {
  FORWARD,
  MANIFEST,
  NEW_FILE,
  OF_SCHEMA_Z,
  REVERSED,
  allWrites,
  cancelQuestion,
  discardBy,
  docOf,
  guardOf,
  leaveQuietly,
  lose,
  mine,
  others,
  pairAt,
  park,
  reopened,
  takeOut,
  writesOf,
  jsonAt,
  parkedIn,
} from './move';
import type { Place } from './move';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function expectSaved(stage: Stage) {
  expect(stage.error()).toBeUndefined();
  expect(stage.status()).toBe('saved');
  expect(stage.open().persistence.hasUnsavedChanges()).toBe(false);
}

function expectRefused(stage: Stage, code: string, file?: string) {
  expect(stage.status()).toBe('error');
  const expected: { code: string; path?: string } = { code };

  if (file) {
    expected.path = stage.world.path(file);
  }

  expect(stage.error()).toMatchObject(expected);
}

const EDITS = {
  sheet: (stage: Stage) => stage.move(40),
  field: (stage: Stage) => stage.retitle('work'),
  reversal: (stage: Stage) => stage.reverse(),
};

type Edit = keyof typeof EDITS;

describe('S-8 X came back and the contracts are refused: the next save writes only them', () => {
  it.each<[Place, Edit, string]>([
    ['gone', 'field', 'nothing'],
    ['twin', 'sheet', 'nothing'],
    ['twin', 'sheet', 'leaves the view'],
    ['gone', 'reversal', 'nothing'],
  ])('%s, %s, meanwhile %s', async (place, edit, meanwhile) => {
    const stage = await edited();

    await lose(stage, place);
    const file = NEW_FILE[place];

    stage.storage.break('writeText', contractsFileOf(file));
    EDITS[edit](stage);
    await stage.save();
    expectRefused(stage, 'io', contractsFileOf(file));
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(file);
    expect(await stage.world.has(contractsFileOf(file))).toBe(false);
    await stage.leave();
    await cancelQuestion(stage);

    if (meanwhile !== 'nothing') {
      stage.open().contracts.leave();
    }

    stage.storage.mend();
    const from = stage.storage.log.length;
    const doc = docOf(stage);

    await stage.save();
    expectSaved(stage);
    expect(await jsonAt(stage, contractsFileOf(file))).toEqual(doc);
    expect(await pairAt(stage, file)).toEqual(edit === 'reversal' ? REVERSED : FORWARD);
    expect(writesOf(stage, file, from)).toBe(0);
  });
});

it.each<[Edit, keyof typeof discardBy]>([
  ['reversal', 'leave'],
  ['field', 'close'],
  ['sheet', 'select'],
])(
  'S-9 X came back without contracts, %s: "Don’t save" lets the user out (%s)',
  async (edit, way) => {
    const stage = await edited();

    await takeOut(stage);
    stage.storage.break('writeText', CONTRACTS_PATH_X);
    EDITS[edit](stage);
    await stage.save();
    expectRefused(stage, 'io', CONTRACTS_PATH_X);
    const from = stage.storage.log.length;

    await discardBy[way](stage);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(allWrites(stage, from)).toEqual([]);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
    const schema = await jsonAt(stage, SCHEMA_X.file);

    expect(schema.edges[0]!.from.node).toBe(edit === 'reversal' ? 'n_2' : 'n_1');

    if (edit === 'sheet') {
      expect(schema.layout.nodes.n_1.x).toBe(40);
    }

    // the view of the contracts of the project opened anew says that the file is not there
    expect((await reopened(stage)).contracts).toMatchObject({
      ok: true,
      value: { kind: 'absent' },
    });
  },
);

describe('S-10 the schema is in the project and the contracts are refused: the reversal writes no schema', () => {
  it.each<[string, (stage: Stage) => unknown, string]>([
    [
      'no room for the contracts',
      (stage) => stage.storage.break('writeText', CONTRACTS_PATH_X),
      'io',
    ],
    [
      'a live Y has the same contracts file',
      (stage) =>
        stage.world.edit((all) => [...all, { id: 'sch_y', file: 'schemas/X.json', name: 'y' }]),
      'contracts_path_conflict',
    ],
    [
      'x.json has the id of another',
      (stage) => stage.world.put(SCHEMA_X.file, toJsonText(schemaOf('sch_other', 'other'))),
      'schema_mismatch',
    ],
    [
      'project.json cannot be read',
      (stage) => stage.storage.break('readText', MANIFEST),
      'manifest_unreadable',
    ],
  ])('%s', async (_label, arrange, code) => {
    const stage = await edited();

    await arrange(stage);
    const before = await stage.world.snap();

    stage.reverse();
    await stage.save();
    expectRefused(stage, code);
    await stage.save();
    expectRefused(stage, code);
    expect(writesOf(stage, SCHEMA_X.file)).toBe(0);
    expect(await stage.world.snap()).toEqual(before);
    await discardBy.leave(stage);
    expect(await stage.world.snap()).toEqual(before);
  });
});

it('S-11 X is put back before the repeat: the answer of now decides the order, not the memory', async () => {
  const stage = await edited();
  const [sheet, contracts] = [
    await stage.world.get(SCHEMA_X.file),
    await stage.world.get(CONTRACTS_PATH_X),
  ];

  await takeOut(stage);
  stage.storage.break('writeText', SCHEMA_X.file);
  stage.reverse();
  await stage.save();
  expectRefused(stage, 'io', SCHEMA_X.file);
  await stage.world.put(SCHEMA_X.file, sheet);
  await stage.world.put(CONTRACTS_PATH_X, contracts);
  await stage.world.edit((all) => [...all, { id: SCHEMA_X.id, file: SCHEMA_X.file, name: 'x' }]);
  stage.storage.mend();
  stage.storage.break('writeText', CONTRACTS_PATH_X);
  await stage.save();
  expect(stage.status()).toBe('error');
  expect([await stage.world.get(SCHEMA_X.file), await stage.world.get(CONTRACTS_PATH_X)]).toEqual([
    sheet,
    contracts,
  ]);
  stage.storage.mend();
  const from = stage.storage.log.length;

  await stage.save();
  expectSaved(stage);
  expect(await pairAt(stage, SCHEMA_X.file)).toEqual(REVERSED);
  const calls = stage.calls(from);

  expect(calls.indexOf(`writeText ${SCHEMA_X.file}`)).toBeGreaterThan(
    calls.indexOf(`writeText ${CONTRACTS_PATH_X}`),
  );
});

it.each<[Place, Edit]>([
  ['gone', 'field'],
  ['twin', 'field'],
  ['gone', 'reversal'],
  ['twin', 'sheet'],
])(
  'S-12 %s, %s: the schema cannot be written, so no contracts, and its reason is told',
  async (place, edit) => {
    const stage = await edited();

    await lose(stage, place);
    const before = await stage.world.snap();

    stage.storage.break('writeText', NEW_FILE[place]);
    EDITS[edit](stage);
    await stage.save();
    expectRefused(stage, 'io', NEW_FILE[place]);
    expect(await stage.world.snap()).toEqual(before);
    expect(writesOf(stage, NEW_FILE[place])).toBe(1);
    expect(
      stage.calls().filter((call) => call.startsWith('writeText') && call.includes('.contracts.')),
    ).toEqual([]);
    expect(stage.open().persistence.hasUnsavedChanges()).toBe(true);

    if (edit === 'field') {
      expect(JSON.stringify(docOf(stage))).toContain('work');
    }

    await discardBy.leave(stage);
    expect(await stage.world.snap()).toEqual(before);
  },
);

interface LateSave {
  label: string;
  place: Place | 'whole' | 'x.json stays';
  edit: Edit;
  /** The call that is under way when the user removes X; none: the save waits for its second. */
  at?: [string, 'writeText' | 'readText'];
}

async function loseAt(stage: Stage, place: LateSave['place']) {
  if (place === 'x.json stays') {
    await takeOut(stage, [CONTRACTS_PATH_X]);
  } else if (place !== 'whole') {
    await lose(stage, place);
  }
}

function restOf(stage: Stage, place: LateSave['place']) {
  return others(stage, place === 'twin' ? 'twin' : 'gone');
}

/** X is edited and removed: at once when `at` is not given, else while the write named by it is parked. */
async function startRemoval(
  stage: Stage,
  at: LateSave['at'],
): Promise<{ removing: Promise<unknown> }> {
  if (at === undefined) {
    await vi.advanceTimersByTimeAsync(300);

    return { removing: stage.session.remove(SCHEMA_X.id) };
  }

  const gate = park(stage, at[0], { nth: 1, op: at[1] });
  let isParked = false;

  void gate.reached.then(() => {
    isParked = true;
  });
  await vi.advanceTimersByTimeAsync(1100);
  expect(isParked).toBe(true);
  const removing = stage.session.remove(SCHEMA_X.id);

  gate.go();

  return { removing };
}

/** No file of the schemas names X, project.json does not, and the files of others are `rest`. */
async function expectRemoved(
  stage: Stage,
  { place, rest }: { place: LateSave['place']; rest: object },
) {
  expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();
  const files = await stage.world.snap();

  for (const [name, content] of Object.entries(files)) {
    if (name.startsWith('schemas/')) {
      expect(content, name).not.toContain('"sch_x"');
    }
  }

  expect(await restOf(stage, place)).toEqual(rest);
}

describe('S-18, S-37 X is removed in this window: the late save does not bring it back', () => {
  it.each<LateSave>([
    { label: 'the save waits', place: 'gone', edit: 'field' },
    { label: 'the refusal', place: 'gone', edit: 'reversal', at: [MANIFEST, 'readText'] },
    { label: 'the schema', place: 'twin', edit: 'field', at: ['schemas/x-2.json', 'writeText'] },
    {
      label: 'the contracts after it',
      place: 'twin',
      edit: 'reversal',
      at: ['schemas/x-2.contracts.json', 'writeText'],
    },
    {
      label: 'the contracts',
      place: 'whole',
      edit: 'reversal',
      at: [CONTRACTS_PATH_X, 'writeText'],
    },
    { label: 'S-37 the save waits', place: 'x.json stays', edit: 'sheet' },
    {
      label: 'S-37 x.json',
      place: 'x.json stays',
      edit: 'sheet',
      at: [SCHEMA_X.file, 'writeText'],
    },
    {
      label: 'S-37 the contracts',
      place: 'x.json stays',
      edit: 'sheet',
      at: [CONTRACTS_PATH_X, 'writeText'],
    },
  ])('$label, X is $place, $edit', async ({ place, edit, at }) => {
    const stage = await edited({ autosave: true });

    await loseAt(stage, place);
    const rest = await restOf(stage, place);
    const session = stage.open();

    vi.useFakeTimers();
    EDITS[edit](stage);

    const { removing } = await startRemoval(stage, at);

    await vi.advanceTimersByTimeAsync(500);
    await removing;
    await vi.advanceTimersByTimeAsync(100);
    expect(stage.open()).not.toBe(session);
    expect(stage.open().schemaId).not.toBe(SCHEMA_X.id);
    await expectRemoved(stage, { place, rest });
    await vi.advanceTimersByTimeAsync(2000);
    await expectRemoved(stage, { place, rest });
    vi.useRealTimers();
    await leaveQuietly(stage);
    await expectRemoved(stage, { place, rest });
  });
});

type Gate = ReturnType<typeof park>;

/** The window closes only when the parked write is through, "Don't save" or not. */
async function expectClosedAfterWrite(
  stage: Stage,
  { gate, isAutosaveOn }: { gate: Gate; isAutosaveOn: boolean },
) {
  const { guard, close } = guardOf(stage, { isAutosaveOn });
  const closing = close();
  let isClosed = false;

  void closing.done.then(() => {
    isClosed = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(isClosed).toBe(false);

  // the question may come at once or after the write; the answer is the same
  if (guard.getState().open) {
    guard.answer('discard');
  }

  gate.go();
  await until(() => {
    if (guard.getState().open) {
      guard.answer('discard');
    }

    expect(isClosed).toBe(true);
  });
  expect(closing.stopped()).toBe(false);
}

/** Leaving for the projects or for Z goes through after the parked write, without a question. */
async function expectLeftAfterWrite(
  stage: Stage,
  { gate, way }: { gate: Gate; way: 'leave' | 'select' },
) {
  if (way === 'leave') {
    stage.session.leave();
  } else {
    stage.session.select(SCHEMA_Z.id);
  }

  gate.go();
  await until(() =>
    way === 'leave'
      ? expect(stage.onLeave).toHaveBeenCalledTimes(1)
      : expect(stage.open().schemaId).toBe(SCHEMA_Z.id),
  );
  expect(stage.question()).toBeNull();
}

describe('S-19 a way out in the middle of the return waits for both parts', () => {
  it.each<[boolean, Edit, 'leave' | 'close' | 'select']>([
    [false, 'reversal', 'leave'],
    [false, 'field', 'close'],
    [false, 'sheet', 'close'],
    [true, 'sheet', 'select'],
  ])('autosave %s, %s, %s', async (autosave, edit, way) => {
    const stage = await edited({ autosave });

    await takeOut(stage);
    EDITS[edit](stage);
    const gate = park(stage, SCHEMA_X.file);
    const saving = stage.save();

    await parkedIn(gate, saving);

    if (way === 'close') {
      await expectClosedAfterWrite(stage, { gate, isAutosaveOn: autosave });
    } else {
      await expectLeftAfterWrite(stage, { gate, way });
    }

    await saving;
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await pairAt(stage, SCHEMA_X.file)).toEqual(edit === 'reversal' ? REVERSED : FORWARD);

    if (edit === 'field') {
      expect(await stage.titleOnDisk()).toBe('work');
    }
  });
});

describe('S-20 what is known of X says nothing of Z', () => {
  const CONTRACTS_PATH_Z = OF_SCHEMA_Z[1];
  const atSchemaZ = async () => {
    const stage = await edited();

    await takeOut(stage);
    stage.storage.break('writeText', SCHEMA_X.file);
    stage.move(40);
    await stage.save();
    expect(stage.status()).toBe('error');
    await discardBy.select(stage);
    stage.storage.mend();
    await stage.open().contracts.enter();
    stage.retitle('of Z');
    await stage.save();
    expectSaved(stage);
    stage.storage.log = [];

    return stage;
  };

  const expectNoFilesOfX = async (stage: Stage) => {
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();
    expect((await stage.world.names()).filter((name) => name.startsWith('x'))).toEqual([]);
  };

  it('the sheet of Z is edited: its contracts are not written', async () => {
    const stage = await atSchemaZ();

    stage.move(70);
    await stage.save();
    expectSaved(stage);
    expect(writesOf(stage, CONTRACTS_PATH_Z)).toBe(0);
    await expectNoFilesOfX(stage);
  });
  it('an edge of Z is reversed and its contracts are refused: z.json is as it was', async () => {
    const stage = await atSchemaZ();
    const before = await stage.world.get(SCHEMA_Z.file);

    stage.storage.break('writeText', CONTRACTS_PATH_Z);
    stage.reverse();
    await stage.save();
    expectRefused(stage, 'io', CONTRACTS_PATH_Z);
    expect(await stage.world.get(SCHEMA_Z.file)).toBe(before);
    await expectNoFilesOfX(stage);
  });
  it('Z is taken out too and its sheet is edited: it comes back with its contracts, X does not', async () => {
    const stage = await atSchemaZ();

    await stage.world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_Z.id));
    await stage.world.remove(SCHEMA_Z.file);
    await stage.world.remove(CONTRACTS_PATH_Z);
    stage.move(70);
    await stage.save();
    expectSaved(stage);
    expect(await stage.world.fileOf(SCHEMA_Z.id)).toBe(SCHEMA_Z.file);
    expect(await jsonAt(stage, CONTRACTS_PATH_Z)).toEqual(docOf(stage));
    await expectNoFilesOfX(stage);
  });
});

describe('S-24 the contracts of X stayed: no half after any refusal (G-26)', () => {
  it.each(['the contracts', 'x.json', 'project.json'] as const)('%s refuse(s)', async (what) => {
    const stage = await createStage();

    await takeOut(stage, [SCHEMA_X.file]);
    await stage.open().contracts.enter();
    expect(stage.editor().contracts.kind).toBe('ready');
    const old = await stage.world.get(CONTRACTS_PATH_X);

    stage.storage.break(
      'writeText',
      { 'the contracts': CONTRACTS_PATH_X, 'x.json': SCHEMA_X.file, 'project.json': MANIFEST }[
        what
      ],
    );
    stage.reverse();
    await stage.save();
    expect(stage.status()).toBe('error');

    if (what === 'project.json') {
      expect(await pairAt(stage, SCHEMA_X.file)).toEqual(REVERSED);
    } else {
      expect(await stage.world.has(SCHEMA_X.file)).toBe(false);
    }

    if (what === 'the contracts') {
      expect(await stage.world.get(CONTRACTS_PATH_X)).toBe(old);
    }

    // the contracts are turned and there is no schema beside them
    const isHalf = what === 'x.json';

    if (isHalf) {
      expect((await jsonAt(stage, CONTRACTS_PATH_X)).edges.e_1[0]!.responsibility).toEqual({
        to: 'A',
      });
    }

    expect((await stage.leave()).hasHalfSavedLink ?? false).toBe(isHalf);
    await cancelQuestion(stage);
    stage.storage.mend();
    await stage.save();
    expectSaved(stage);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await pairAt(stage, SCHEMA_X.file)).toEqual(REVERSED);
    expect(await stage.copies()).toEqual([]);
  });

  it('a field is edited, the contracts land and x.json is refused: not saved, and the project opened anew keeps them', async () => {
    const stage = await edited();

    await takeOut(stage, [SCHEMA_X.file]);
    stage.storage.break('writeText', SCHEMA_X.file);
    stage.retitle('work');
    await stage.save();
    expectRefused(stage, 'io', SCHEMA_X.file);
    expect(await stage.titleOnDisk()).toBe('work');
    expect(stage.open().persistence.hasUnsavedChanges()).toBe(true);
    // another window opens the folder meanwhile: what it takes for an orphan is not lost
    await (await stage.world.open()).loadContracts(SCHEMA_Z.id);
    stage.storage.mend();
    await stage.save();
    expectSaved(stage);
    expect(await stage.titleOnDisk()).toBe('work');
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    await stage.world.healthy();
    expect(await stage.titleOnDisk()).toBe('work');
  });
});

it.each<[Place, 'leave' | 'close']>([
  ['gone', 'leave'],
  ['twin', 'close'],
])(
  'S-25 the reversal wrote only the schema, project.json is never written (%s): "Don’t save" by %s',
  async (place, way) => {
    const stage = await edited();

    await lose(stage, place);
    const [manifest, rest] = [await stage.world.get(MANIFEST), await others(stage, place)];

    stage.storage.break('writeText', MANIFEST);
    stage.reverse();
    await stage.save();
    expectRefused(stage, 'io', MANIFEST);
    expect(await stage.world.has(NEW_FILE[place])).toBe(true);
    expect(await stage.world.has(contractsFileOf(NEW_FILE[place]))).toBe(false);
    await discardBy[way](stage);
    expect(await stage.world.get(MANIFEST)).toBe(manifest);
    expect(await others(stage, place)).toEqual(rest);
  },
);

interface Change {
  files: string[];
  there: (now: string) => string | null;
  outcome: string;
  what: string;
}

describe('S-26, S-36 contracts nobody changed here, and their file beside the record that comes back (FR-3, G-28)', () => {
  const NEWER = mine('later', { formatVersion: 99 });
  const SCHEMA_Z_THERE = toJsonText(contractsOf(SCHEMA_Z.id, '/put there'));

  /** The same contracts, the keys turned round and other indents. */
  const turned = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return value.map(turned);
    }

    if (typeof value !== 'object' || value === null) {
      return value;
    }

    return Object.fromEntries(
      Object.entries(value)
        .reverse()
        .map(([key, item]) => [key, turned(item)]),
    );
  };

  it.each<[string, Change]>([
    ['erased', { files: [], there: () => null, outcome: 'saved', what: 'made' }],
    ['equal', { files: [], there: (now) => now, outcome: 'saved', what: 'kept' }],
    [
      'written another way',
      {
        files: [],
        there: (now) => JSON.stringify(turned(JSON.parse(now)), null, 7),
        outcome: 'saved',
        what: 'kept',
      },
    ],
    [
      'changed outside',
      { files: [], there: () => mine('theirs'), outcome: 'saved', what: 'copied' },
    ],
    [
      'of a newer version',
      { files: [], there: () => NEWER, outcome: 'newer_version', what: 'kept' },
    ],
    [
      'of the live Z',
      { files: [], there: () => SCHEMA_Z_THERE, outcome: 'schema_mismatch', what: 'kept' },
    ],
    ['S-26 equal', { files: [SCHEMA_X.file], there: (now) => now, outcome: 'saved', what: 'kept' }],
    [
      'S-26 changed outside',
      { files: [SCHEMA_X.file], there: () => mine('theirs'), outcome: 'saved', what: 'copied' },
    ],
  ])('%s', async (_label, { files, there, outcome, what }) => {
    const stage = await edited();

    await takeOut(stage, files);
    const content = there(await stage.world.get(CONTRACTS_PATH_X));

    if (content === null) {
      await stage.world.remove(CONTRACTS_PATH_X);
    } else {
      await stage.world.put(CONTRACTS_PATH_X, content);
    }

    for (const [i, x] of [40, 50].entries()) {
      const from = stage.storage.log.length;

      stage.move(x);
      await stage.save();

      if (outcome === 'saved') {
        expectSaved(stage);
      } else {
        expectRefused(stage, outcome, CONTRACTS_PATH_X);
      }

      expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
      expect((await stage.nodeOnDisk()).x).toBe(x);
      expect(writesOf(stage, CONTRACTS_PATH_X, from)).toBe(i === 0 && what !== 'kept' ? 1 : 0);
    }

    if (what === 'kept') {
      expect(await stage.world.get(CONTRACTS_PATH_X)).toBe(content);
    } else {
      expect(await jsonAt(stage, CONTRACTS_PATH_X)).toEqual(docOf(stage));
    }

    const copies = await stage.copies();

    expect(copies).toHaveLength(what === 'copied' ? 1 : 0);
    const { notice } = stage.session.getSnapshot();

    if (what === 'copied') {
      expect(await stage.world.get(`schemas/${copies[0]}`)).toBe(content);
      expect(notice).toEqual({
        kind: 'contractsAside',
        path: stage.world.path(`schemas/${copies[0]}`),
      });
    } else {
      expect(notice).toBeNull();
    }
  });

  it('refused once by the disk, their edit is still copied by the next save', async () => {
    const stage = await edited();

    await stage.dropEntry();
    await stage.world.put(CONTRACTS_PATH_X, mine('theirs'));
    stage.storage.break('writeText', CONTRACTS_PATH_X);
    stage.move(40);
    await stage.save();
    expectRefused(stage, 'io', CONTRACTS_PATH_X);
    stage.storage.mend();
    await stage.save();
    expectSaved(stage);
    const copies = await stage.copies();

    expect(await Promise.all(copies.map((copy) => stage.world.get(`schemas/${copy}`)))).toEqual([
      mine('theirs'),
    ]);
    expect(await stage.titleOnDisk()).toBe('loaded');
  });

  it.each<[string, (stage: Stage) => void, (doc: string) => void]>([
    ['a field is edited', (stage) => stage.retitle('work'), (doc) => expect(doc).toContain('work')],
    [
      'the last contract is removed',
      (stage) => stage.dispatch({ type: 'removeContract', edgeId: 'e_1', contractId: 'c_1' }),
      (doc) => expect(JSON.parse(doc).edges.e_1 ?? []).toEqual([]),
    ],
  ])(
    'refused, then %s here and their file changes: a copy of theirs, the edit is written',
    async (_, act, check) => {
      const stage = await edited();

      await stage.dropEntry();
      await stage.world.remove(CONTRACTS_PATH_X);
      stage.storage.break('writeText', CONTRACTS_PATH_X);
      stage.move(40);
      await stage.save();
      expectRefused(stage, 'io', CONTRACTS_PATH_X);
      stage.storage.mend();
      await stage.world.put(CONTRACTS_PATH_X, mine('theirs'));
      act(stage);
      await stage.save();
      expectSaved(stage);
      const copies = await stage.copies();

      expect(await Promise.all(copies.map((copy) => stage.world.get(`schemas/${copy}`)))).toEqual([
        mine('theirs'),
      ]);
      check(await stage.world.get(CONTRACTS_PATH_X));
    },
  );
});

it('S-34 the contracts are erased once and x.json is refused: a half, as in С-27', async () => {
  const stage = await edited();
  const sheet = await stage.world.get(SCHEMA_X.file);

  stage.afterWrite(async () => {
    await takeOut(stage, [CONTRACTS_PATH_X]);
    stage.storage.break('writeText', SCHEMA_X.file);
  });
  stage.reverse();
  await stage.save();
  expect(stage.status()).toBe('error');
  expect(await stage.world.get(SCHEMA_X.file)).toBe(sheet);
  expect((await jsonAt(stage, CONTRACTS_PATH_X)).edges.e_1[0]!.responsibility).toEqual({ to: 'A' });
  expect((await stage.leave()).hasHalfSavedLink).toBe(true);
  await cancelQuestion(stage);
  stage.storage.mend();
  await stage.save();
  expectSaved(stage);
  expect(await pairAt(stage, SCHEMA_X.file)).toEqual(REVERSED);
});

it('S-38 the record came back and the contracts are refused: the next save writes only them', async () => {
  const stage = await edited();

  await takeOut(stage, [CONTRACTS_PATH_X]);
  stage.storage.break('writeText', CONTRACTS_PATH_X);
  stage.move(40);
  await stage.save();
  expectRefused(stage, 'io', CONTRACTS_PATH_X);
  expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
  expect((await stage.leave()).hasHalfSavedLink ?? false).toBe(false);
  await cancelQuestion(stage);
  stage.storage.mend();
  const from = stage.storage.log.length;

  await stage.save();
  expectSaved(stage);
  expect(await jsonAt(stage, CONTRACTS_PATH_X)).toEqual(docOf(stage));
  expect(writesOf(stage, SCHEMA_X.file, from)).toBe(0);
});

describe('S-42 nothing to write beside the record that came back: no file and no read', () => {
  it.each<[string, boolean, number]>([
    ['the view was never opened', false, 0],
    ['the document is empty', true, 1],
  ])('%s', async (_label, open, reads) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stage = await createStage();

    if (open) {
      await stage.world.put(
        CONTRACTS_PATH_X,
        toJsonText({ formatVersion: 1, schemaId: SCHEMA_X.id, edges: {} }),
      );
      await stage.open().contracts.enter();
      await stage.save();
      expectSaved(stage);
    }

    await takeOut(stage, [CONTRACTS_PATH_X]);
    const from = stage.storage.log.length;

    stage.move(40);
    await stage.save();
    expectSaved(stage);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
    const read = stage
      .calls(from)
      .filter((call) => call.startsWith('read') && call.endsWith(CONTRACTS_PATH_X));

    expect(read.length).toBeLessThanOrEqual(reads);
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('S-44 the former file of X itself is put in the place of the written one (G-42)', () => {
  it('the former contracts: the edit is on the disk, no copies', async () => {
    const stage = await edited();
    const old = await stage.world.get(CONTRACTS_PATH_X);

    stage.afterWrite(async () => {
      await stage.dropEntry();
      await stage.world.put(CONTRACTS_PATH_X, old);
    });
    stage.retitle('work');
    await stage.save();
    expectSaved(stage);
    expect(await stage.titleOnDisk()).toBe('work');
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await stage.copies()).toEqual([]);
  });
  it('contracts of X of a newer version: refused, the edit stays in the window', async () => {
    const stage = await edited();
    const newer = mine('later', { formatVersion: 99 });

    stage.afterWrite(async () => {
      await stage.dropEntry();
      await stage.world.put(CONTRACTS_PATH_X, newer);
    });
    stage.retitle('work');
    await stage.save();
    expectRefused(stage, 'newer_version', CONTRACTS_PATH_X);
    expect(await stage.world.get(CONTRACTS_PATH_X)).toBe(newer);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();
    expect(JSON.stringify(docOf(stage))).toContain('work');
    expect(stage.open().persistence.hasUnsavedChanges()).toBe(true);
  });
});

describe('S-45 the path of X was given to Y and back, a file of another beside it (G-43)', () => {
  it.each<[string, string, boolean]>([
    ['a schema that is not in the project', toJsonText(contractsOf('sch_gone', '/gone')), true],
    ['the live Z', toJsonText(contractsOf(SCHEMA_Z.id, '/z')), false],
  ])('%s', async (_label, there, shouldPass) => {
    const stage = await edited();

    // x.json is still of X, only the entry is of Y
    await stage.world.edit((all) =>
      all.map((entry) =>
        entry.id === SCHEMA_X.id ? { id: 'sch_y', file: SCHEMA_X.file, name: 'y' } : entry,
      ),
    );
    stage.retitle('work');
    await stage.save();
    expectRefused(stage, 'contracts_path_conflict');
    await stage.world.edit((all) =>
      all.map((entry) =>
        entry.id === 'sch_y' ? { id: SCHEMA_X.id, file: SCHEMA_X.file, name: 'x' } : entry,
      ),
    );
    await stage.world.put(CONTRACTS_PATH_X, there);
    await stage.save();
    const copies = await stage.copies();

    if (shouldPass) {
      expectSaved(stage);
      expect(await stage.titleOnDisk()).toBe('work');
      expect(await Promise.all(copies.map((copy) => stage.world.get(`schemas/${copy}`)))).toEqual([
        there,
      ]);
      expect(stage.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: stage.world.path(`schemas/${copies[0]}`),
        other: 'unknown',
      });
    } else {
      expectRefused(stage, 'schema_mismatch');
      expect(await stage.world.get(CONTRACTS_PATH_X)).toBe(there);
      expect(copies).toEqual([]);
    }
  });
});
