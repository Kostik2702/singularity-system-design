// SSD-864 (tester): the screen after a save of contracts whose repeat was refused. The files are read past the
// application; the way an edge and its contracts must agree is that of `move.ts` (FORWARD, REVERSED).
import { expect, describe, it, vi } from 'vitest';
import { SCHEMA_X, SCHEMA_Z, contractsOf, toJsonText } from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X, edited, createStage, until } from './stage';
import type { Stage } from './stage';
import {
  FORWARD,
  MANIFEST,
  REVERSED,
  allWrites,
  cancelQuestion,
  docOf,
  guardOf,
  jsonAt,
  leaveQuietly,
  pairAt,
  park,
  parkedIn,
  reopened,
} from './move';

const MOVED = 'schemas/moved.json';
const MOVED_CONTRACTS = 'schemas/moved.contracts.json';
const AGAIN = 'schemas/again.json';
const JUNK = '<<<<<<< HEAD';

function point(stage: Stage, file: string) {
  return stage.world.edit((all) =>
    all.map((entry) => (entry.id === SCHEMA_X.id ? { ...entry, file } : entry)),
  );
}

async function movePair(stage: Stage, from = SCHEMA_X.file, to = MOVED) {
  await stage.world.move(from, to);
  await stage.world.move(
    from.replace('.json', '.contracts.json'),
    to.replace('.json', '.contracts.json'),
  );
  await point(stage, to);
}

async function moveSchema(stage: Stage) {
  await stage.world.move(SCHEMA_X.file, MOVED);
  await point(stage, MOVED);
}

/** Takes the entry and the schema file of X; gives what puts both back. */
async function takeSchema(stage: Stage) {
  const [raw, sheet] = [await stage.world.get(MANIFEST), await stage.world.get(SCHEMA_X.file)];

  await stage.dropEntry();
  await stage.world.remove(SCHEMA_X.file);

  return async () => {
    await stage.world.put(SCHEMA_X.file, sheet);
    await stage.world.put(MANIFEST, raw);
  };
}

/** Right after the next write of the contracts, whatever is written before them. */
function afterContracts(stage: Stage, act: () => Promise<unknown>) {
  stage.storage.before({ op: 'writeText', ends: CONTRACTS_PATH_X, nth: 1 }, () =>
    stage.storage.before({ op: 'readText', ends: MANIFEST, nth: 1 }, async () => {
      await act();
    }),
  );
}

/** The next save writes the contracts, the files move, and the repeat cannot write. */
function refuseMoved(stage: Stage) {
  stage.storage.break('writeText', MOVED_CONTRACTS);
  stage.afterWrite(() => movePair(stage));
}

interface Told {
  kind: string;
  path?: string;
}

/** Every message about a copy from now on, each once. */
function messages(stage: Stage): Told[] {
  const seen: Told[] = [];
  let was: unknown = stage.session.getSnapshot().notice;

  stage.session.subscribe(() => {
    const { notice } = stage.session.getSnapshot();

    if (notice === was) {
      return;
    }

    was = notice;

    if (notice?.kind === 'contractsAside' || notice?.kind === 'contractsStartedOver') {
      seen.push(notice as Told);
    }
  });

  return seen;
}

function full(stage: Stage, name: string) {
  return stage.world.path(`schemas/${name}`);
}

async function theOnlyCopy(stage: Stage) {
  const copies = await stage.copies();

  expect(copies).toHaveLength(1);

  return copies[0]!;
}

describe('S-6 the edit is undone after the refusal', () => {
  it('autosave off: "saved" only after "Save" has put the former text there', async () => {
    const stage = await edited();

    stage.retitle('undone');
    refuseMoved(stage);
    await stage.save();
    expect(stage.status()).toBe('error');
    stage.storage.mend();
    stage.editor().undo();
    expect(stage.status()).not.toBe('saved');
    expect(await stage.titleOnDisk(MOVED_CONTRACTS)).toBe('undone');
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(await stage.titleOnDisk(MOVED_CONTRACTS)).toBe('loaded');
    expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
    expect(await stage.copies()).toEqual([]);
  });

  it('autosave on: it writes the former text by itself', async () => {
    const stage = await edited({ autosave: true });

    refuseMoved(stage);
    stage.retitle('undone');
    await stage.save();
    expect(stage.status()).toBe('error');
    stage.storage.mend();
    stage.editor().undo();
    expect(stage.status()).not.toBe('saved');
    expect(await stage.titleOnDisk(MOVED_CONTRACTS)).toBe('undone');
    await until(() => expect(stage.status()).toBe('saved'));
    expect(await stage.titleOnDisk(MOVED_CONTRACTS)).toBe('loaded');
    expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
    expect(await stage.copies()).toEqual([]);
  });
});

const REFUSALS: Record<string, { file: string; arm: (stage: Stage) => void }> = {
  'the repeat cannot write': { file: MOVED, arm: refuseMoved },
  'project.json cannot be read on the repeat': {
    file: MOVED,
    arm(stage) {
      stage.afterWrite(() => movePair(stage));
      stage.storage.before({ op: 'readText', ends: MANIFEST, nth: 3 }, () =>
        stage.storage.break('readText', MANIFEST),
      );
    },
  },
  'the files move again after the repeat wrote': {
    file: AGAIN,
    arm(stage) {
      stage.afterWrite(() => movePair(stage));
      stage.afterWrite(() => movePair(stage, MOVED, AGAIN), 2);
      // the schema is written after the contracts in one save: it must not hide the half
      stage.storage.break('writeText', AGAIN);
    },
  },
};
/** Asks to go; the question must have no "Don't save", and the answer given past the screen does not let out. */
const WAYS: Record<string, (stage: Stage) => Promise<void>> = {
  async 'leaves for the projects'(stage) {
    expect((await stage.leave()).hasHalfSavedLink).toBe(true);
    stage.session.answerLeave('discard');
    await vi.waitFor(() => expect(stage.onLeave).not.toHaveBeenCalled());
    await cancelQuestion(stage);
    expect(stage.onLeave).not.toHaveBeenCalled();
  },
  async 'closes the window'(stage) {
    const { guard, close } = guardOf(stage);
    const closing = close();

    await until(() => expect(guard.getState().open).toBe(true));
    expect(guard.getState().hasHalfSavedLink).toBe(true);
    guard.answer('discard');

    if (guard.getState().open) {
      guard.answer('cancel');
    }

    await closing.done;
    expect(closing.stopped()).toBe(true);
  },
  async 'opens the schema Z'(stage) {
    stage.session.select(SCHEMA_Z.id);
    await until(() => expect(stage.question()).not.toBeNull());
    expect(stage.question()!.hasHalfSavedLink).toBe(true);
    stage.session.answerLeave('discard');
    expect(stage.open().schemaId).toBe(SCHEMA_X.id);
    await cancelQuestion(stage);
    expect(stage.open().schemaId).toBe(SCHEMA_X.id);
  },
};

describe('S-8 a half of the reversal under the new name: no way out has "Don\'t save"', () => {
  it.each(
    Object.keys(REFUSALS).flatMap((key) => Object.keys(WAYS).map((way) => [key, way] as const)),
  )('%s; the person %s', async (refusal, way) => {
    const stage = await edited();
    const { file, arm } = REFUSALS[refusal]!;

    stage.reverse();
    arm(stage);
    await stage.save();
    expect(stage.status()).toBe('error');
    expect(await pairAt(stage, file)).toEqual({ from: FORWARD.from, side: REVERSED.side });
    await WAYS[way]!(stage);
    stage.storage.mend();
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(await pairAt(stage, file)).toEqual(REVERSED);
    expect(await stage.copies()).toEqual([]);
    await leaveQuietly(stage);
  });
});

it('S-9 only the schema is under the new name: no half there, "Don\'t save" lets out', async () => {
  const stage = await edited();

  stage.reverse();
  stage.storage.break('writeText', MOVED_CONTRACTS);
  stage.storage.break('writeText', MOVED);
  stage.afterWrite(() => moveSchema(stage));
  const sheet = await stage.world.get(SCHEMA_X.file);

  await stage.save();
  expect(stage.status()).toBe('error');
  expect((await stage.leave()).hasHalfSavedLink ?? false).toBe(false);
  const mark = stage.storage.log.length;

  stage.session.answerLeave('discard');
  await until(() => expect(stage.onLeave).toHaveBeenCalledTimes(1));
  expect(allWrites(stage, mark)).toEqual([]);
  expect(await stage.world.get(MOVED)).toBe(sheet);
  expect(await stage.world.has(MOVED_CONTRACTS)).toBe(false);
});

it.each(Object.keys(WAYS))(
  'S-10 the entry and the schema file went and came back: the half is seen all the time; the person %s',
  async (way) => {
    const stage = await edited();

    stage.reverse();
    let back = async () => {};

    stage.afterWrite(async () => {
      back = await takeSchema(stage);
      stage.storage.break('writeText', CONTRACTS_PATH_X);
      stage.storage.break('writeText', SCHEMA_X.file);
    });
    await stage.save();
    expect(stage.status()).toBe('error');
    await back();
    expect(await pairAt(stage, SCHEMA_X.file)).toEqual({ from: FORWARD.from, side: REVERSED.side });
    await WAYS[way]!(stage);
    stage.storage.mend();
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(await pairAt(stage, SCHEMA_X.file)).toEqual(REVERSED);
    await leaveQuietly(stage);
  },
);

it.each<[string, (stage: Stage) => void, typeof FORWARD | typeof REVERSED]>([
  ['undoes the reversal', (stage) => stage.editor().undo(), FORWARD],
  [
    'undoes the reversal and reverses the edge anew',
    (stage) => {
      stage.editor().undo();
      stage.reverse();
    },
    REVERSED,
  ],
])('S-11 the person %s: a write ends the half, not the undo', async (_what, act, end) => {
  const stage = await edited();

  stage.reverse();
  refuseMoved(stage);
  await stage.save();
  stage.storage.mend();
  act(stage);
  expect((await stage.leave()).hasHalfSavedLink).toBe(true);
  await cancelQuestion(stage);
  await stage.save();
  expect(stage.status()).toBe('saved');
  expect(await pairAt(stage, MOVED)).toEqual(end);
  await leaveQuietly(stage);
});

async function corrupt(): Promise<Stage> {
  const stage = await createStage();

  await stage.world.put(CONTRACTS_PATH_X, JUNK);
  await stage.open().contracts.enter();
  expect(stage.editor().contracts.kind).toBe('blocked');

  return stage;
}

describe('"Start over" whose repeat was refused', () => {
  it.each<[string, (stage: Stage) => void]>([
    ['the files moved, the repeat cannot write', refuseMoved],
    [
      'the files moved, project.json cannot be read on the repeat',
      REFUSALS['project.json cannot be read on the repeat']!.arm,
    ],
    ['the entry and the schema file went', (stage) => stage.afterWrite(() => takeSchema(stage))],
  ])('S-12 the empty file lies there: done; %s', async (_what, meddle) => {
    const stage = await corrupt();
    const told = messages(stage);

    meddle(stage);
    const answer = await stage.open().contracts.startOver();

    expect(docOf(stage)).toEqual({ formatVersion: 1, schemaId: SCHEMA_X.id, edges: {} });
    // the repeat may copy what the first pass wrote (G-40, G-44): the one named is of the former file
    const copies = await stage.copies();

    expect(told).toHaveLength(1);
    const { path } = told[0]!;

    expect(told).toEqual([{ kind: 'contractsStartedOver', path }]);
    expect(answer).toEqual({ copy: path });
    expect(await stage.world.inner.readText(path!)).toBe(JUNK);
    const mark = stage.storage.log.length;

    expect(await stage.open().contracts.startOver()).toBeNull();
    expect(stage.calls(mark)).toEqual([]);
    expect(await stage.copies()).toEqual(copies);
  });

  it('S-13 the corrupt file is under the new name: not done', async () => {
    const stage = await corrupt();
    const told = messages(stage);

    stage.storage.break('writeText', MOVED_CONTRACTS);
    stage.afterWrite(async () => {
      await moveSchema(stage);
      await stage.world.put(MOVED_CONTRACTS, JUNK);
    });
    const before = stage.editor().contracts;

    expect(await stage.open().contracts.startOver()).toBeNull();
    expect(stage.editor().contracts).toEqual(before);
    expect(told).toEqual([]);
    expect(await stage.world.get(MOVED_CONTRACTS)).toBe(JUNK);
  });

  it('S-5 the empty file cannot be read: not done, the screen is the former one', async () => {
    const stage = await corrupt();
    const told = messages(stage);

    stage.afterWrite(async () => {
      await movePair(stage);
      stage.storage.break('readBytes', MOVED_CONTRACTS);
    });
    const before = stage.editor().contracts;

    expect(await stage.open().contracts.startOver()).toBeNull();
    expect(stage.editor().contracts).toEqual(before);
    expect(told).toEqual([]);
  });

  it('S-14 the entry and the schema file went: the next edit returns the whole pair', async () => {
    const stage = await corrupt();

    stage.afterWrite(() => takeSchema(stage));
    await stage.open().contracts.startOver();
    const copies = await stage.copies();

    expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();
    stage.dispatch({
      type: 'addContract',
      edgeId: 'e_1',
      contract: { id: 'c_new', form: 'http', method: 'GET', path: '/new' },
    });
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect((await jsonAt(stage, SCHEMA_X.file)).id).toBe(SCHEMA_X.id);
    expect(
      (await jsonAt(stage, CONTRACTS_PATH_X)).edges.e_1.map((contract) => contract.id),
    ).toEqual(['c_new']);
    expect(await stage.copies()).toEqual(copies);
    expect(await reopened(stage)).toMatchObject({
      schema: { ok: true },
      contracts: { ok: true, value: { kind: 'ours', doc: { edges: { e_1: [{ id: 'c_new' }] } } } },
    });
  });
});

/** The view of X is ready with no contracts on the disk, a file of another program came since. */
async function junkCame(): Promise<Stage> {
  const stage = await createStage();
  const sheet = JSON.parse(await stage.world.get(SCHEMA_X.file)) as {
    edges: { contractCount?: number }[];
  };

  for (const edge of sheet.edges) {
    delete edge.contractCount;
  }

  stage.session.select(SCHEMA_Z.id);
  await until(() => expect(stage.open().schemaId).toBe(SCHEMA_Z.id));
  await stage.world.put(SCHEMA_X.file, toJsonText(sheet));
  await stage.world.remove(CONTRACTS_PATH_X);
  await openX(stage);
  await stage.world.put(CONTRACTS_PATH_X, JUNK);
  stage.storage.log = [];

  return stage;
}

/** And a contract was added. */
async function appeared(): Promise<Stage> {
  const stage = await junkCame();

  add(stage, 'c_1');

  return stage;
}

async function openX(stage: Stage) {
  stage.session.select(SCHEMA_X.id);
  await until(() => expect(stage.open().schemaId).toBe(SCHEMA_X.id));
  await stage.open().contracts.enter();
  expect(docOf(stage)).not.toBeNull();
}

function add(stage: Stage, id: string) {
  stage.dispatch({
    type: 'addContract',
    edgeId: 'e_1',
    contract: { id, form: 'http', method: 'GET', path: `/${id}` },
  });
}

/** The save made a copy and was answered "not written": the schema alone moved, the repeat could not write. */
async function untold(): Promise<{ stage: Stage; told: Told[]; copy: string }> {
  const stage = await appeared();
  const told = messages(stage);

  stage.storage.break('writeText', MOVED_CONTRACTS);
  stage.storage.break('writeText', MOVED);
  afterContracts(stage, () => moveSchema(stage));
  await stage.save();
  expect(stage.open().persistence.lastError).toMatchObject({ hasWrittenContracts: false });
  expect(told).toEqual([]);
  const copy = await theOnlyCopy(stage);

  expect(await stage.world.get(`schemas/${copy}`)).toBe(JUNK);
  stage.storage.mend();

  return { stage, told, copy };
}

function appearedAs(stage: Stage, copy: string) {
  return {
    kind: 'contractsAside',
    path: full(stage, copy),
    other: 'unknown',
  };
}

describe('the copy of the first pass is named once (FR-5, G-16)', () => {
  it('S-15 the text lies under the new name: named after the refusal, and not again', async () => {
    const stage = await appeared();
    const told = messages(stage);

    stage.storage.break('writeText', MOVED_CONTRACTS);
    afterContracts(stage, () => movePair(stage));
    await stage.save();
    expect(stage.open().persistence.lastError).toMatchObject({ hasWrittenContracts: true });
    const copies = await stage.copies();

    expect(told).toHaveLength(1);
    const copy = told[0]!.path!.slice(full(stage, '').length);

    expect(told).toEqual([appearedAs(stage, copy)]);
    expect(await stage.world.get(`schemas/${copy}`)).toBe(JUNK);
    stage.storage.mend();
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(told).toHaveLength(1);
    expect(await stage.copies()).toEqual(copies);
    expect((await jsonAt(stage, MOVED_CONTRACTS)).edges.e_1.map((contract) => contract.id)).toEqual(
      ['c_1'],
    );
  });

  it('not written: the next save that passes names it, the one after does not', async () => {
    const { stage, told, copy } = await untold();

    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(told).toEqual([appearedAs(stage, copy)]);
    add(stage, 'c_2');
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(told).toHaveLength(1);
    expect(await stage.copies()).toEqual([copy]);
  });

  it('not written: the next save fails at project.json only and names it, the one after does not', async () => {
    const { stage, told, copy } = await untold();

    stage.storage.break('writeText', MANIFEST);
    await stage.save();
    expect(stage.open().persistence.lastError).toMatchObject({ hasWrittenContracts: true });
    expect(told).toEqual([appearedAs(stage, copy)]);
    stage.storage.mend();
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(told).toHaveLength(1);
    expect(await stage.copies()).toEqual([copy]);
  });

  it('not written twice: the save that passes at last names it', async () => {
    const { stage, told, copy } = await untold();

    stage.storage.break('writeText', MOVED_CONTRACTS);
    await stage.save();
    expect(stage.open().persistence.lastError).toMatchObject({ hasWrittenContracts: false });
    expect(told).toEqual([]);
    stage.storage.mend();
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(told).toEqual([appearedAs(stage, copy)]);
    expect(await stage.copies()).toEqual([copy]);
  });

  it('not written, and the same bytes lie there again: the next save takes that copy and names it once', async () => {
    const stage = await appeared();
    const told = messages(stage);
    let back = async () => {};

    afterContracts(stage, async () => {
      back = await takeSchema(stage);
      await stage.world.put(CONTRACTS_PATH_X, JUNK);
      stage.storage.break('writeText', CONTRACTS_PATH_X);
      stage.storage.break('writeText', SCHEMA_X.file);
    });
    await stage.save();
    expect(stage.open().persistence.lastError).toMatchObject({ hasWrittenContracts: false });
    const copy = await theOnlyCopy(stage);

    expect(told).toEqual([]);
    await back();
    stage.storage.mend();
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(told).toEqual([appearedAs(stage, copy)]);
    expect(await stage.copies()).toEqual([copy]);
  });

  it('"Start over" not done after a copy: the next one names it, once', async () => {
    const stage = await corrupt();
    const told = messages(stage);
    let back = async () => {};

    afterContracts(stage, async () => {
      back = await takeSchema(stage);
      await stage.world.remove(CONTRACTS_PATH_X);
    });
    expect(await stage.open().contracts.startOver()).toBeNull();
    expect(told).toEqual([]);
    const copy = await theOnlyCopy(stage);

    await back();
    expect(await stage.open().contracts.startOver()).toEqual({ copy: full(stage, copy) });
    expect(told).toEqual([{ kind: 'contractsStartedOver', path: full(stage, copy) }]);
    add(stage, 'c_2');
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(told).toHaveLength(1);
    expect(await stage.copies()).toEqual([copy]);
  });

  it('the edit is undone, the view left and entered again: the next save names the copy that is there', async () => {
    const { stage, told, copy } = await untold();

    stage.editor().undo();
    stage.open().contracts.leave();
    await stage.open().contracts.enter();
    expect(docOf(stage)).not.toBeNull();
    add(stage, 'c_2');
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(told).toEqual([appearedAs(stage, copy)]);
    expect(await stage.world.get(`schemas/${copy}`)).toBe(JUNK);
  });
});

// SSD-946: Z opens only after the write of X, so the copy that write made or found is named, by its full path, over Z
describe('X is saved while Z is read: Z opens after that write, and the copy is named', () => {
  it.each<[string, string, () => Promise<{ stage: Stage; told: Told[] }>]>([
    [
      'the write made the copy itself',
      CONTRACTS_PATH_X,
      async () => {
        const stage = await junkCame();

        return { stage, told: messages(stage) };
      },
    ],
    [
      'the copy was made before, and no message named it',
      MOVED_CONTRACTS,
      async () => {
        const { stage, told } = await untold();

        stage.editor().undo();
        // the contracts are what they were, so the sheet alone is written
        await stage.save();
        expect([stage.status(), told]).toEqual(['saved', []]);

        return { stage, told };
      },
    ],
  ])('%s', async (_what, file, prepare) => {
    const { stage, told } = await prepare();
    const opened = stage.open();
    // Z is still being read: X is on the screen and takes an edit
    const reading = park(stage, SCHEMA_Z.file, { nth: 1, op: 'readText' });

    stage.session.select(SCHEMA_Z.id);
    await reading.reached;
    expect(stage.open()).toBe(opened);
    add(stage, 'c_late');
    const writing = park(stage, file);
    const saving = opened.persistence.save();

    await parkedIn(writing, saving);
    reading.go();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(stage.open()).toBe(opened);
    writing.go();
    await saving;
    await until(() => expect(stage.open().schemaId).toBe(SCHEMA_Z.id));
    // the write did land, and its copy is there
    expect((await jsonAt(stage, file)).edges.e_1.map((contract) => contract.id)).toEqual([
      'c_late',
    ]);
    const copy = await theOnlyCopy(stage);

    expect(await stage.world.get(`schemas/${copy}`)).toBe(JUNK);
    expect(told).toEqual([appearedAs(stage, copy)]);
    expect(stage.session.getSnapshot().notice).toEqual(appearedAs(stage, copy));
  });
});

describe('S-16 a file of another put at the path after "written"', () => {
  it.each<[string, string, string | null]>([
    ['the contracts of the live Z', toJsonText(contractsOf(SCHEMA_Z.id)), 'schema_mismatch'],
    [
      'a newer version',
      toJsonText({ ...contractsOf(SCHEMA_X.id), formatVersion: 99 }),
      'newer_version',
    ],
    ['not JSON', JUNK, null],
  ])('%s', async (_what, theirs, code) => {
    const stage = await edited();
    const told = messages(stage);

    stage.retitle('mine');
    let back = async () => {};

    stage.afterWrite(async () => {
      back = await takeSchema(stage);
      stage.storage.break('writeText', CONTRACTS_PATH_X);
      stage.storage.break('writeText', SCHEMA_X.file);
    });
    await stage.save();
    expect(stage.open().persistence.lastError).toMatchObject({ hasWrittenContracts: true });
    await back();
    await stage.world.put(CONTRACTS_PATH_X, theirs);
    stage.storage.mend();
    await stage.save();

    if (code !== null) {
      expect(stage.status()).toBe('error');
      expect(stage.error()?.code).toBe(code);
      expect(await stage.world.get(CONTRACTS_PATH_X)).toBe(theirs);
      expect(docOf(stage)!.edges.e_1![0]).toMatchObject({ title: 'mine' });
      expect(await stage.copies()).toEqual([]);
    } else {
      expect(stage.status()).toBe('saved');
      expect(await stage.titleOnDisk()).toBe('mine');
      const copy = await theOnlyCopy(stage);

      expect(await stage.world.get(`schemas/${copy}`)).toBe(theirs);
      expect(told).toEqual([appearedAs(stage, copy)]);
    }
  });

  it.each<[string, string, string | null]>([
    ['the contracts of the live Z', toJsonText(contractsOf(SCHEMA_Z.id)), 'schema_mismatch'],
    [
      'a newer version',
      toJsonText({ ...contractsOf(SCHEMA_X.id), formatVersion: 99 }),
      'newer_version',
    ],
    ['not JSON', '{oops', null],
  ])('the same after "Start over": %s', async (_what, theirs, code) => {
    const stage = await corrupt();
    let back = async () => {};

    stage.afterWrite(async () => {
      back = await takeSchema(stage);
    });
    expect(await stage.open().contracts.startOver()).not.toBeNull();
    const copies = await stage.copies();

    await back();
    await stage.world.put(CONTRACTS_PATH_X, theirs);
    add(stage, 'c_2');
    await stage.save();

    if (code !== null) {
      expect(stage.error()?.code).toBe(code);
      expect(await stage.world.get(CONTRACTS_PATH_X)).toBe(theirs);
      expect(await stage.copies()).toEqual(copies);
    } else {
      expect(stage.status()).toBe('saved');
      const more = (await stage.copies()).filter((name) => !copies.includes(name));

      expect(await Promise.all(more.map((name) => stage.world.get(`schemas/${name}`)))).toEqual([
        theirs,
      ]);
    }
  });
});
