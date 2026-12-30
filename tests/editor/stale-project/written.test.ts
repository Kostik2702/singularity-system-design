// SSD-864 (tester): the screen after a save of contracts whose repeat was refused. The files are read past the
// application; the way an edge and its contracts must agree is that of `move.ts` (FORWARD, REVERSED).
import { expect, describe, it, vi } from 'vitest';
import { X, Z, contractsOf, text } from '@tests/storage/stale-project/support';
import { XC, edited, stage, until } from './stage';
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
const MC = 'schemas/moved.contracts.json';
const AGAIN = 'schemas/again.json';
const JUNK = '<<<<<<< HEAD';

const point = (s: Stage, file: string) =>
  s.w.edit((all) => all.map((e) => (e.id === X.id ? { ...e, file } : e)));

async function movePair(s: Stage, from = X.file, to = MOVED) {
  await s.w.move(from, to);
  await s.w.move(from.replace('.json', '.contracts.json'), to.replace('.json', '.contracts.json'));
  await point(s, to);
}

async function moveSchema(s: Stage) {
  await s.w.move(X.file, MOVED);
  await point(s, MOVED);
}

/** Takes the entry and the schema file of X; gives what puts both back. */
async function takeSchema(s: Stage) {
  const [raw, sheet] = [await s.w.get(MANIFEST), await s.w.get(X.file)];

  await s.dropEntry();
  await s.w.remove(X.file);

  return async () => {
    await s.w.put(X.file, sheet);
    await s.w.put(MANIFEST, raw);
  };
}

/** Right after the next write of the contracts, whatever is written before them. */
const afterContracts = (s: Stage, act: () => Promise<unknown>) =>
  s.st.before('writeText', XC, 1, () =>
    s.st.before('readText', MANIFEST, 1, async () => void (await act())),
  );

/** The next save writes the contracts, the files move, and the repeat cannot write. */
function refuseMoved(s: Stage) {
  s.st.break('writeText', MC);
  s.afterWrite(() => movePair(s));
}

interface Told {
  kind: string;
  path?: string;
}

/** Every message about a copy from now on, each once. */
function messages(s: Stage): Told[] {
  const seen: Told[] = [];
  let was: unknown = s.session.getSnapshot().notice;

  s.session.subscribe(() => {
    const { notice } = s.session.getSnapshot();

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

const full = (s: Stage, name: string) => s.w.path(`schemas/${name}`);
const theOnlyCopy = async (s: Stage) => {
  const copies = await s.copies();

  expect(copies).toHaveLength(1);

  return copies[0]!;
};

describe('S-6 the edit is undone after the refusal', () => {
  it('autosave off: "saved" only after "Save" has put the former text there', async () => {
    const s = await edited();

    s.retitle('undone');
    refuseMoved(s);
    await s.save();
    expect(s.status()).toBe('error');
    s.st.mend();
    s.editor().undo();
    expect(s.status()).not.toBe('saved');
    expect(await s.titleOnDisk(MC)).toBe('undone');
    await s.save();
    expect(s.status()).toBe('saved');
    expect(await s.titleOnDisk(MC)).toBe('loaded');
    expect(await s.w.has(XC)).toBe(false);
    expect(await s.copies()).toEqual([]);
  });

  it('autosave on: it writes the former text by itself', async () => {
    const s = await edited({ autosave: true });

    refuseMoved(s);
    s.retitle('undone');
    await s.save();
    expect(s.status()).toBe('error');
    s.st.mend();
    s.editor().undo();
    expect(s.status()).not.toBe('saved');
    expect(await s.titleOnDisk(MC)).toBe('undone');
    await until(() => expect(s.status()).toBe('saved'));
    expect(await s.titleOnDisk(MC)).toBe('loaded');
    expect(await s.w.has(XC)).toBe(false);
    expect(await s.copies()).toEqual([]);
  });
});

const REFUSALS: Record<string, { file: string; arm: (s: Stage) => void }> = {
  'the repeat cannot write': { file: MOVED, arm: refuseMoved },
  'project.json cannot be read on the repeat': {
    file: MOVED,
    arm(s) {
      s.afterWrite(() => movePair(s));
      s.st.before('readText', MANIFEST, 3, () => s.st.break('readText', MANIFEST));
    },
  },
  'the files move again after the repeat wrote': {
    file: AGAIN,
    arm(s) {
      s.afterWrite(() => movePair(s));
      s.afterWrite(() => movePair(s, MOVED, AGAIN), 2);
      // the schema is written after the contracts in one save: it must not hide the half
      s.st.break('writeText', AGAIN);
    },
  },
};
/** Asks to go; the question must have no "Don't save", and the answer given past the screen does not let out. */
const WAYS: Record<string, (s: Stage) => Promise<void>> = {
  async 'leaves for the projects'(s) {
    expect((await s.leave()).hasHalfSavedLink).toBe(true);
    s.session.answerLeave('discard');
    await vi.waitFor(() => expect(s.onLeave).not.toHaveBeenCalled());
    await cancelQuestion(s);
    expect(s.onLeave).not.toHaveBeenCalled();
  },
  async 'closes the window'(s) {
    const { guard, close } = guardOf(s);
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
  async 'opens the schema Z'(s) {
    s.session.select(Z.id);
    await until(() => expect(s.question()).not.toBeNull());
    expect(s.question()!.hasHalfSavedLink).toBe(true);
    s.session.answerLeave('discard');
    expect(s.open().schemaId).toBe(X.id);
    await cancelQuestion(s);
    expect(s.open().schemaId).toBe(X.id);
  },
};

describe('S-8 a half of the reversal under the new name: no way out has "Don\'t save"', () => {
  it.each(Object.keys(REFUSALS).flatMap((r) => Object.keys(WAYS).map((way) => [r, way] as const)))(
    '%s; the person %s',
    async (refusal, way) => {
      const s = await edited();
      const { file, arm } = REFUSALS[refusal]!;

      s.reverse();
      arm(s);
      await s.save();
      expect(s.status()).toBe('error');
      expect(await pairAt(s, file)).toEqual({ from: FORWARD.from, side: REVERSED.side });
      await WAYS[way]!(s);
      s.st.mend();
      await s.save();
      expect(s.status()).toBe('saved');
      expect(await pairAt(s, file)).toEqual(REVERSED);
      expect(await s.copies()).toEqual([]);
      await leaveQuietly(s);
    },
  );
});

it('S-9 only the schema is under the new name: no half there, "Don\'t save" lets out', async () => {
  const s = await edited();

  s.reverse();
  s.st.break('writeText', MC);
  s.st.break('writeText', MOVED);
  s.afterWrite(() => moveSchema(s));
  const sheet = await s.w.get(X.file);

  await s.save();
  expect(s.status()).toBe('error');
  expect((await s.leave()).hasHalfSavedLink ?? false).toBe(false);
  const mark = s.st.log.length;

  s.session.answerLeave('discard');
  await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
  expect(allWrites(s, mark)).toEqual([]);
  expect(await s.w.get(MOVED)).toBe(sheet);
  expect(await s.w.has(MC)).toBe(false);
});

it.each(Object.keys(WAYS))(
  'S-10 the entry and the schema file went and came back: the half is seen all the time; the person %s',
  async (way) => {
    const s = await edited();

    s.reverse();
    let back = async () => {};

    s.afterWrite(async () => {
      back = await takeSchema(s);
      s.st.break('writeText', XC);
      s.st.break('writeText', X.file);
    });
    await s.save();
    expect(s.status()).toBe('error');
    await back();
    expect(await pairAt(s, X.file)).toEqual({ from: FORWARD.from, side: REVERSED.side });
    await WAYS[way]!(s);
    s.st.mend();
    await s.save();
    expect(s.status()).toBe('saved');
    expect(await pairAt(s, X.file)).toEqual(REVERSED);
    await leaveQuietly(s);
  },
);

it.each<[string, (s: Stage) => void, typeof FORWARD | typeof REVERSED]>([
  ['undoes the reversal', (s) => s.editor().undo(), FORWARD],
  [
    'undoes the reversal and reverses the edge anew',
    (s) => {
      s.editor().undo();
      s.reverse();
    },
    REVERSED,
  ],
])('S-11 the person %s: a write ends the half, not the undo', async (_what, act, end) => {
  const s = await edited();

  s.reverse();
  refuseMoved(s);
  await s.save();
  s.st.mend();
  act(s);
  expect((await s.leave()).hasHalfSavedLink).toBe(true);
  await cancelQuestion(s);
  await s.save();
  expect(s.status()).toBe('saved');
  expect(await pairAt(s, MOVED)).toEqual(end);
  await leaveQuietly(s);
});

async function corrupt(): Promise<Stage> {
  const s = await stage();

  await s.w.put(XC, JUNK);
  await s.open().contracts.enter();
  expect(s.editor().contracts.kind).toBe('blocked');

  return s;
}

describe('"Start over" whose repeat was refused', () => {
  it.each<[string, (s: Stage) => void]>([
    ['the files moved, the repeat cannot write', refuseMoved],
    [
      'the files moved, project.json cannot be read on the repeat',
      REFUSALS['project.json cannot be read on the repeat']!.arm,
    ],
    ['the entry and the schema file went', (s) => s.afterWrite(() => takeSchema(s))],
  ])('S-12 the empty file lies there: done; %s', async (_what, meddle) => {
    const s = await corrupt();
    const told = messages(s);

    meddle(s);
    const answer = await s.open().contracts.startOver();

    expect(docOf(s)).toEqual({ formatVersion: 1, schemaId: X.id, edges: {} });
    // the repeat may copy what the first pass wrote (G-40, G-44): the one named is of the former file
    const copies = await s.copies();

    expect(told).toHaveLength(1);
    const { path } = told[0]!;

    expect(told).toEqual([{ kind: 'contractsStartedOver', path }]);
    expect(answer).toEqual({ copy: path });
    expect(await s.w.inner.readText(path!)).toBe(JUNK);
    const mark = s.st.log.length;

    expect(await s.open().contracts.startOver()).toBeNull();
    expect(s.calls(mark)).toEqual([]);
    expect(await s.copies()).toEqual(copies);
  });

  it('S-13 the corrupt file is under the new name: not done', async () => {
    const s = await corrupt();
    const told = messages(s);

    s.st.break('writeText', MC);
    s.afterWrite(async () => {
      await moveSchema(s);
      await s.w.put(MC, JUNK);
    });
    const before = s.editor().contracts;

    expect(await s.open().contracts.startOver()).toBeNull();
    expect(s.editor().contracts).toEqual(before);
    expect(told).toEqual([]);
    expect(await s.w.get(MC)).toBe(JUNK);
  });

  it('S-5 the empty file cannot be read: not done, the screen is the former one', async () => {
    const s = await corrupt();
    const told = messages(s);

    s.afterWrite(async () => {
      await movePair(s);
      s.st.break('readBytes', MC);
    });
    const before = s.editor().contracts;

    expect(await s.open().contracts.startOver()).toBeNull();
    expect(s.editor().contracts).toEqual(before);
    expect(told).toEqual([]);
  });

  it('S-14 the entry and the schema file went: the next edit returns the whole pair', async () => {
    const s = await corrupt();

    s.afterWrite(() => takeSchema(s));
    await s.open().contracts.startOver();
    const copies = await s.copies();

    expect(await s.w.fileOf(X.id)).toBeUndefined();
    s.dispatch({
      type: 'addContract',
      edgeId: 'e_1',
      contract: { id: 'c_new', form: 'http', method: 'GET', path: '/new' },
    });
    await s.save();
    expect(s.status()).toBe('saved');
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect((await jsonAt(s, X.file)).id).toBe(X.id);
    expect((await jsonAt(s, XC)).edges.e_1.map((c) => c.id)).toEqual(['c_new']);
    expect(await s.copies()).toEqual(copies);
    expect(await reopened(s)).toMatchObject({
      schema: { ok: true },
      contracts: { ok: true, value: { kind: 'ours', doc: { edges: { e_1: [{ id: 'c_new' }] } } } },
    });
  });
});

/** The view of X is ready with no contracts on the disk, a file of another program came since. */
async function junkCame(): Promise<Stage> {
  const s = await stage();
  const sheet = JSON.parse(await s.w.get(X.file)) as { edges: { contractCount?: number }[] };

  for (const edge of sheet.edges) {
    delete edge.contractCount;
  }

  s.session.select(Z.id);
  await until(() => expect(s.open().schemaId).toBe(Z.id));
  await s.w.put(X.file, text(sheet));
  await s.w.remove(XC);
  await openX(s);
  await s.w.put(XC, JUNK);
  s.st.log = [];

  return s;
}

/** And a contract was added. */
async function appeared(): Promise<Stage> {
  const s = await junkCame();

  add(s, 'c_1');

  return s;
}

async function openX(s: Stage) {
  s.session.select(X.id);
  await until(() => expect(s.open().schemaId).toBe(X.id));
  await s.open().contracts.enter();
  expect(docOf(s)).not.toBeNull();
}

const add = (s: Stage, id: string) =>
  s.dispatch({
    type: 'addContract',
    edgeId: 'e_1',
    contract: { id, form: 'http', method: 'GET', path: `/${id}` },
  });

/** The save made a copy and was answered "not written": the schema alone moved, the repeat could not write. */
async function untold(): Promise<{ s: Stage; told: Told[]; copy: string }> {
  const s = await appeared();
  const told = messages(s);

  s.st.break('writeText', MC);
  s.st.break('writeText', MOVED);
  afterContracts(s, () => moveSchema(s));
  await s.save();
  expect(s.open().persistence.lastError).toMatchObject({ hasWrittenContracts: false });
  expect(told).toEqual([]);
  const copy = await theOnlyCopy(s);

  expect(await s.w.get(`schemas/${copy}`)).toBe(JUNK);
  s.st.mend();

  return { s, told, copy };
}

const appearedAs = (s: Stage, copy: string) => ({
  kind: 'contractsAside',
  path: full(s, copy),
  other: 'unknown',
});

describe('the copy of the first pass is named once (FR-5, G-16)', () => {
  it('S-15 the text lies under the new name: named after the refusal, and not again', async () => {
    const s = await appeared();
    const told = messages(s);

    s.st.break('writeText', MC);
    afterContracts(s, () => movePair(s));
    await s.save();
    expect(s.open().persistence.lastError).toMatchObject({ hasWrittenContracts: true });
    const copies = await s.copies();

    expect(told).toHaveLength(1);
    const copy = told[0]!.path!.slice(full(s, '').length);

    expect(told).toEqual([appearedAs(s, copy)]);
    expect(await s.w.get(`schemas/${copy}`)).toBe(JUNK);
    s.st.mend();
    await s.save();
    expect(s.status()).toBe('saved');
    expect(told).toHaveLength(1);
    expect(await s.copies()).toEqual(copies);
    expect((await jsonAt(s, MC)).edges.e_1.map((c) => c.id)).toEqual(['c_1']);
  });

  it('not written: the next save that passes names it, the one after does not', async () => {
    const { s, told, copy } = await untold();

    await s.save();
    expect(s.status()).toBe('saved');
    expect(told).toEqual([appearedAs(s, copy)]);
    add(s, 'c_2');
    await s.save();
    expect(s.status()).toBe('saved');
    expect(told).toHaveLength(1);
    expect(await s.copies()).toEqual([copy]);
  });

  it('not written: the next save fails at project.json only and names it, the one after does not', async () => {
    const { s, told, copy } = await untold();

    s.st.break('writeText', MANIFEST);
    await s.save();
    expect(s.open().persistence.lastError).toMatchObject({ hasWrittenContracts: true });
    expect(told).toEqual([appearedAs(s, copy)]);
    s.st.mend();
    await s.save();
    expect(s.status()).toBe('saved');
    expect(told).toHaveLength(1);
    expect(await s.copies()).toEqual([copy]);
  });

  it('not written twice: the save that passes at last names it', async () => {
    const { s, told, copy } = await untold();

    s.st.break('writeText', MC);
    await s.save();
    expect(s.open().persistence.lastError).toMatchObject({ hasWrittenContracts: false });
    expect(told).toEqual([]);
    s.st.mend();
    await s.save();
    expect(s.status()).toBe('saved');
    expect(told).toEqual([appearedAs(s, copy)]);
    expect(await s.copies()).toEqual([copy]);
  });

  it('not written, and the same bytes lie there again: the next save takes that copy and names it once', async () => {
    const s = await appeared();
    const told = messages(s);
    let back = async () => {};

    afterContracts(s, async () => {
      back = await takeSchema(s);
      await s.w.put(XC, JUNK);
      s.st.break('writeText', XC);
      s.st.break('writeText', X.file);
    });
    await s.save();
    expect(s.open().persistence.lastError).toMatchObject({ hasWrittenContracts: false });
    const copy = await theOnlyCopy(s);

    expect(told).toEqual([]);
    await back();
    s.st.mend();
    await s.save();
    expect(s.status()).toBe('saved');
    expect(told).toEqual([appearedAs(s, copy)]);
    expect(await s.copies()).toEqual([copy]);
  });

  it('"Start over" not done after a copy: the next one names it, once', async () => {
    const s = await corrupt();
    const told = messages(s);
    let back = async () => {};

    afterContracts(s, async () => {
      back = await takeSchema(s);
      await s.w.remove(XC);
    });
    expect(await s.open().contracts.startOver()).toBeNull();
    expect(told).toEqual([]);
    const copy = await theOnlyCopy(s);

    await back();
    expect(await s.open().contracts.startOver()).toEqual({ copy: full(s, copy) });
    expect(told).toEqual([{ kind: 'contractsStartedOver', path: full(s, copy) }]);
    add(s, 'c_2');
    await s.save();
    expect(s.status()).toBe('saved');
    expect(told).toHaveLength(1);
    expect(await s.copies()).toEqual([copy]);
  });

  it('the edit is undone, the view left and entered again: the next save names the copy that is there', async () => {
    const { s, told, copy } = await untold();

    s.editor().undo();
    s.open().contracts.leave();
    await s.open().contracts.enter();
    expect(docOf(s)).not.toBeNull();
    add(s, 'c_2');
    await s.save();
    expect(s.status()).toBe('saved');
    expect(told).toEqual([appearedAs(s, copy)]);
    expect(await s.w.get(`schemas/${copy}`)).toBe(JUNK);
  });
});

// SSD-946: Z opens only after the write of X, so the copy that write made or found is named, by its full path, over Z
describe('X is saved while Z is read: Z opens after that write, and the copy is named', () => {
  it.each<[string, string, () => Promise<{ s: Stage; told: Told[] }>]>([
    [
      'the write made the copy itself',
      XC,
      async () => {
        const s = await junkCame();

        return { s, told: messages(s) };
      },
    ],
    [
      'the copy was made before, and no message named it',
      MC,
      async () => {
        const { s, told } = await untold();

        s.editor().undo();
        // the contracts are what they were, so the sheet alone is written
        await s.save();
        expect([s.status(), told]).toEqual(['saved', []]);

        return { s, told };
      },
    ],
  ])('%s', async (_what, file, prepare) => {
    const { s, told } = await prepare();
    const x = s.open();
    // Z is still being read: X is on the screen and takes an edit
    const reading = park(s, Z.file, 1, 'readText');

    s.session.select(Z.id);
    await reading.reached;
    expect(s.open()).toBe(x);
    add(s, 'c_late');
    const writing = park(s, file);
    const saving = x.persistence.save();

    await parkedIn(writing, saving);
    reading.go();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(s.open()).toBe(x);
    writing.go();
    await saving;
    await until(() => expect(s.open().schemaId).toBe(Z.id));
    // the write did land, and its copy is there
    expect((await jsonAt(s, file)).edges.e_1.map((c) => c.id)).toEqual(['c_late']);
    const copy = await theOnlyCopy(s);

    expect(await s.w.get(`schemas/${copy}`)).toBe(JUNK);
    expect(told).toEqual([appearedAs(s, copy)]);
    expect(s.session.getSnapshot().notice).toEqual(appearedAs(s, copy));
  });
});

describe('S-16 a file of another put at the path after "written"', () => {
  it.each<[string, string, string | null]>([
    ['the contracts of the live Z', text(contractsOf(Z.id)), 'schema_mismatch'],
    ['a newer version', text({ ...contractsOf(X.id), formatVersion: 99 }), 'newer_version'],
    ['not JSON', JUNK, null],
  ])('%s', async (_what, theirs, code) => {
    const s = await edited();
    const told = messages(s);

    s.retitle('mine');
    let back = async () => {};

    s.afterWrite(async () => {
      back = await takeSchema(s);
      s.st.break('writeText', XC);
      s.st.break('writeText', X.file);
    });
    await s.save();
    expect(s.open().persistence.lastError).toMatchObject({ hasWrittenContracts: true });
    await back();
    await s.w.put(XC, theirs);
    s.st.mend();
    await s.save();

    if (code !== null) {
      expect(s.status()).toBe('error');
      expect(s.error()?.code).toBe(code);
      expect(await s.w.get(XC)).toBe(theirs);
      expect(docOf(s)!.edges.e_1![0]).toMatchObject({ title: 'mine' });
      expect(await s.copies()).toEqual([]);
    } else {
      expect(s.status()).toBe('saved');
      expect(await s.titleOnDisk()).toBe('mine');
      const copy = await theOnlyCopy(s);

      expect(await s.w.get(`schemas/${copy}`)).toBe(theirs);
      expect(told).toEqual([appearedAs(s, copy)]);
    }
  });

  it.each<[string, string, string | null]>([
    ['the contracts of the live Z', text(contractsOf(Z.id)), 'schema_mismatch'],
    ['a newer version', text({ ...contractsOf(X.id), formatVersion: 99 }), 'newer_version'],
    ['not JSON', '{oops', null],
  ])('the same after "Start over": %s', async (_what, theirs, code) => {
    const s = await corrupt();
    let back = async () => {};

    s.afterWrite(async () => {
      back = await takeSchema(s);
    });
    expect(await s.open().contracts.startOver()).not.toBeNull();
    const copies = await s.copies();

    await back();
    await s.w.put(XC, theirs);
    add(s, 'c_2');
    await s.save();

    if (code !== null) {
      expect(s.error()?.code).toBe(code);
      expect(await s.w.get(XC)).toBe(theirs);
      expect(await s.copies()).toEqual(copies);
    } else {
      expect(s.status()).toBe('saved');
      const more = (await s.copies()).filter((name) => !copies.includes(name));

      expect(await Promise.all(more.map((name) => s.w.get(`schemas/${name}`)))).toEqual([theirs]);
    }
  });
});
