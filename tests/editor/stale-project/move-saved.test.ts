// @vitest-environment node
// SSD-798, stage B (tester), through the session: X is gone from the project, and one save of any edit of it puts the
// schema and its contracts on the disk. S-3 to S-7, S-13 to S-17, S-21, S-27, S-28, S-40, S-43 of the ticket. The files
// are read past the application.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contractsFileOf } from '../../../src/storage/projects';
import { X, contractsOf, text } from '../../storage/stale-project/support';
import { XC, edited, stage, until } from './stage';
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
const written = async (s: Stage, autosave: boolean) => {
  if (autosave) {
    await vi.advanceTimersByTimeAsync(1500);
  } else {
    await s.save();
  }
};

const saved = (s: Stage) => {
  expect(s.error()).toBeUndefined();
  expect(s.status()).toBe('saved');
  expect(s.open().persistence.hasUnsavedChanges()).toBe(false);
};

const addContract = (s: Stage) =>
  s.dispatch({
    type: 'addContract',
    edgeId: 'e_1',
    contract: { id: 'c_2', form: 'http', method: 'GET', path: '/n' },
  });
/** X opens in the project opened anew, with the contracts of the window. */
const opensAgain = async (s: Stage, file: string) => {
  const { project, schema, contracts } = await reopened(s);

  expect(project.manifest.schemas.find((e) => e.id === X.id)).toMatchObject({ file, name: 'x' });
  expect(schema.ok).toBe(true);
  expect(contracts).toMatchObject({ ok: true, value: { kind: 'ours', doc: docOf(s) } });
};

describe('S-3 an edit of the contracts alone brings X back with its contracts', () => {
  it.each<[Place, boolean, string]>([
    ['gone', true, 'a field'],
    ['twin', true, 'a field'],
    ['gone', false, 'a field'],
    ['twin', false, 'a field'],
    ['twin', true, 'one contract more'],
  ])('%s, autosave %s, %s', async (place, autosave, what) => {
    const s = await edited({ autosave });

    await lose(s, place);
    const rest = await others(s, place);

    if (autosave) {
      vi.useFakeTimers();
    }

    const seen = statuses(s);

    if (what === 'a field') {
      s.retitle('work');
    } else {
      addContract(s);
    }

    await written(s, autosave);
    saved(s);
    expect(seen).not.toContain('error');
    const file = NEW_FILE[place];

    expect((await s.w.entries()).find((e) => e.id === X.id)).toMatchObject({ file, name: 'x' });
    const doc = await jsonAt(s, contractsFileOf(file));

    if (what === 'a field') {
      expect(doc.edges.e_1[0]!.title).toBe('work');
    } else {
      expect(doc.edges.e_1.map((c: { id: string }) => c.id)).toEqual(['c_1', 'c_2']);
    }

    expect(await others(s, place)).toEqual(rest);
    expect(await s.copies()).toEqual([]);
    await opensAgain(s, file);
  });
});

describe('S-4 a reversal, its undo and its redo are saved with both parts', () => {
  const REVERSE = async (s: Stage) => {
    s.reverse();
    await s.save();
  };

  it.each<[string, Place, (s: Stage) => Promise<void>, (s: Stage) => void, object]>([
    ['reverses', 'gone', async () => {}, (s) => s.reverse(), REVERSED],
    ['reverses', 'twin', async () => {}, (s) => s.reverse(), REVERSED],
    ['undoes', 'gone', REVERSE, (s) => s.editor().undo(), FORWARD],
    ['undoes', 'twin', REVERSE, (s) => s.editor().undo(), FORWARD],
    [
      'redoes',
      'twin',
      async (s) => {
        await REVERSE(s);
        s.editor().undo();
        await s.save();
      },
      (s) => s.editor().redo(),
      REVERSED,
    ],
  ])('%s, %s', async (_label, place, before, act, pair) => {
    const s = await edited();

    await before(s);
    saved(s);
    await lose(s, place);
    const rest = await others(s, place);

    act(s);
    await s.save();
    saved(s);
    expect(await s.w.fileOf(X.id)).toBe(NEW_FILE[place]);
    expect(await pairAt(s, NEW_FILE[place])).toEqual(pair);
    expect(await others(s, place)).toEqual(rest);
    await opensAgain(s, NEW_FILE[place]);
  });
});

it.each(PLACES)(
  'S-5 an edit of the sheet brings back contracts nobody changed: %s',
  async (place) => {
    const s = await edited();

    await lose(s, place);
    const file = NEW_FILE[place];

    s.move(40);
    await s.save();
    saved(s);
    expect(await jsonAt(s, contractsFileOf(file))).toEqual(docOf(s));
    expect((await s.nodeOnDisk(file)).x).toBe(40);
    await opensAgain(s, file);
    const from = s.st.log.length;

    s.move(50);
    await s.save();
    saved(s);
    expect(writesOf(s, contractsFileOf(file), from)).toBe(0);
    expect((await s.nodeOnDisk(file)).x).toBe(50);
  },
);

describe('S-6 a contracts file appears only when there is something to write', () => {
  const blank = async (extra: object = {}) => {
    const s = await stage();

    await s.w.put(XC, text({ formatVersion: 1, schemaId: X.id, edges: {}, ...extra }));
    await s.open().contracts.enter();
    await s.save();
    expect(docOf(s)!.edges.e_1 ?? []).toEqual([]);

    return s;
  };

  it.each<[string, () => Promise<Stage>, (s: Stage) => void, boolean]>([
    ['the document is empty', () => blank(), () => {}, false],
    ['the view was never opened', () => stage(), () => {}, false],
    [
      'the file was not found',
      async () => {
        const s = await stage();

        await s.w.remove(XC);
        await s.open().contracts.enter();
        expect(s.editor().contracts.kind).toBe('blocked');

        return s;
      },
      () => {},
      false,
    ],
    [
      'the last contract was removed and that is not saved',
      () => edited(),
      (s) => s.dispatch({ type: 'removeContract', edgeId: 'e_1', contractId: 'c_1' }),
      true,
    ],
    // G-30: a key this format does not know is kept, so such a document is not empty
    ['no contracts, but an unknown key', () => blank({ later: { a: 1 } }), () => {}, true],
  ])('%s', async (_label, make, act, there) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = await make();

    await takeOut(s);
    act(s);
    s.move(40);
    await s.save();
    saved(s);
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(await s.w.has(XC)).toBe(there);

    if (there) {
      expect((await jsonAt(s, XC)).edges.e_1 ?? []).toEqual([]);
    }

    expect(errors).not.toHaveBeenCalled();
  });
});

describe('S-7 the first return did not write project.json: the repeat brings the contracts', () => {
  it.each<[Place, string, (s: Stage) => void]>([
    ['gone', 'the sheet', (s) => s.move(40)],
    ['twin', 'the sheet', (s) => s.move(40)],
    ['gone', 'a field', (s) => s.retitle('work')],
    ['twin', 'a reversal', (s) => s.reverse()],
  ])('%s, %s', async (place, what, act) => {
    const s = await edited();

    await lose(s, place);
    const rest = await others(s, place);
    const file = NEW_FILE[place];

    act(s);
    s.st.break('writeText', MANIFEST);
    await s.save();
    expect(s.status()).toBe('error');
    expect(s.error()).toMatchObject({ code: 'io', path: s.w.path(MANIFEST) });
    expect(await s.w.has(file)).toBe(true);
    expect(await s.w.has(contractsFileOf(file))).toBe(false);
    s.st.mend();
    await s.save();
    saved(s);
    expect(await s.w.fileOf(X.id)).toBe(file);
    expect(await jsonAt(s, contractsFileOf(file))).toEqual(docOf(s));
    expect(await pairAt(s, file)).toEqual(what === 'a reversal' ? REVERSED : FORWARD);
    expect(await s.w.has('schemas/x-3.json')).toBe(false);
    expect(await s.copies()).toEqual([]);
    expect(await others(s, place)).toEqual(rest);
  });
});

describe('S-13 an edit undone before the save does not bring X back', () => {
  it.each<[boolean, string, (s: Stage) => void]>([
    [true, 'a field', (s) => s.retitle('work')],
    [true, 'a reversal', (s) => s.reverse()],
    [false, 'the sheet', (s) => s.move(40)],
  ])('autosave %s, %s', async (autosave, _what, act) => {
    const s = await edited({ autosave });

    await takeOut(s);
    vi.useFakeTimers();
    act(s);
    s.editor().undo();

    if (autosave) {
      await vi.advanceTimersByTimeAsync(2000);
    } else {
      await s.save();
    }

    expect(allWrites(s)).toEqual([]);
    expect(await s.w.fileOf(X.id)).toBeUndefined();
    expect(await s.w.names()).toEqual(['z.contracts.json', 'z.json']);
    vi.useRealTimers();
    await leaveQuietly(s);
  });
});

describe('S-14 an undo after the return leaves X in the project as it was before the edit', () => {
  it.each<[Place, string, (s: Stage) => void, (from: number, s: Stage, file: string) => void]>([
    [
      'gone',
      'a field',
      (s) => s.retitle('work'),
      (from, s, file) => expect(writesOf(s, file, from)).toBe(0),
    ],
    [
      'twin',
      'a reversal',
      (s) => s.reverse(),
      (from, s, file) => {
        const calls = s.calls(from);
        const [c, x] = [contractsFileOf(file), file].map((f) => calls.indexOf(`writeText ${f}`));

        expect(c).toBeGreaterThanOrEqual(0);
        expect(x).toBeGreaterThan(c!);
      },
    ],
    [
      'twin',
      'the sheet',
      (s) => s.move(40),
      (from, s, file) => expect(writesOf(s, contractsFileOf(file), from)).toBe(0),
    ],
  ])('%s, %s', async (place, _what, act, order) => {
    const s = await edited();
    const [schema, contracts] = [await jsonAt(s, X.file), await jsonAt(s, XC)];

    await lose(s, place);
    const file = NEW_FILE[place];

    act(s);
    await s.save();
    saved(s);
    const from = s.st.log.length;

    s.editor().undo();
    await s.save();
    saved(s);
    expect(await s.w.fileOf(X.id)).toBe(file);
    expect(await jsonAt(s, file)).toEqual(schema);
    expect(await jsonAt(s, contractsFileOf(file))).toEqual(contracts);
    expect(await pairAt(s, file)).toEqual(FORWARD);
    order(from, s, file);
  });
});

describe('S-15 an edit between the writes of the return: the disk has what the screen shows', () => {
  it.each<[string, (s: Stage) => void, string, string, (s: Stage) => void, object, string]>([
    [
      'a reversal',
      (s) => s.reverse(),
      X.file,
      'its undo',
      (s) => s.editor().undo(),
      FORWARD,
      'loaded',
    ],
    ['a reversal', (s) => s.reverse(), XC, 'its undo', (s) => s.editor().undo(), FORWARD, 'loaded'],
    ['a field', (s) => s.retitle('w'), X.file, 'a reversal', (s) => s.reverse(), REVERSED, 'w'],
    ['the sheet', (s) => s.move(4), X.file, 'a field', (s) => s.retitle('w'), FORWARD, 'w'],
  ])(
    '%s, and another edit during a write (row %#)',
    async (_a, first, file, _b, then, pair, title) => {
      const s = await edited();

      await takeOut(s);
      first(s);
      const gate = park(s, file);
      const saving = s.save();

      await parkedIn(gate, saving);
      then(s);
      gate.go();
      await saving;
      saved(s);
      expect(await s.w.fileOf(X.id)).toBe(X.file);
      expect(await pairAt(s, X.file)).toEqual(pair);
      expect(await s.titleOnDisk()).toBe(title);
      expect(await jsonAt(s, XC)).toEqual(docOf(s));
      expect(s.editor().schema.edges[0]!.from.node).toBe((pair as { from: string }).from);
    },
  );
});

it('S-16 the reversal is undone between the writes and x.json is written no more: no half can be kept', async () => {
  const s = await edited();

  await takeOut(s);
  s.reverse();
  const gate = park(s, X.file);
  const saving = s.save();

  await parkedIn(gate, saving);
  s.editor().undo();
  s.st.before('writeText', X.file, 1, () => s.st.break('writeText', X.file));
  gate.go();
  await saving;
  const question = await s.leave();
  const pair = await pairAt(s, X.file);
  const apart =
    pair !== null &&
    JSON.stringify(pair) !== JSON.stringify(FORWARD) &&
    JSON.stringify(pair) !== JSON.stringify(REVERSED);

  expect(question.linkedHalfSaved ?? false).toBe(apart);
  // the case is the one it is meant to be: the undone contracts beside the turned schema
  expect(apart).toBe(true);
  s.st.mend();
  s.session.answerLeave('save');
  await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
  expect(await pairAt(s, X.file)).toEqual(FORWARD);
});

it('S-28 the reversal is undone while the contracts wait for their refusal: no reversed view on the disk', async () => {
  const s = await edited();

  await takeOut(s);
  s.reverse();
  const gate = park(s, MANIFEST, 1, 'readText');
  const saving = s.save();

  await parkedIn(gate, saving);
  s.editor().undo();
  gate.go();
  await saving;
  saved(s);

  if ((await s.w.fileOf(X.id)) === undefined) {
    expect(await s.w.names()).toEqual(['z.contracts.json', 'z.json']);
  } else {
    expect(await pairAt(s, X.file)).toEqual(FORWARD);
  }
});

it('S-17 X is taken out again and again: one pass a save', async () => {
  const s = await edited();

  await takeOut(s);
  // right after X came to project.json: before the next read of it
  const again = (): void =>
    s.st.before('writeText', MANIFEST, 1, () =>
      s.st.before('readText', MANIFEST, 1, async () => {
        await s.dropEntry();
        await s.w.remove(X.file);
        again();
      }),
    );

  again();
  s.reverse();
  await s.save();
  expect(s.status()).toBe('error');
  expect(s.error()).toMatchObject({ code: 'schema_not_found' });
  expect(writesOf(s, X.file)).toBe(1);
  expect(writesOf(s, XC)).toBe(0);
  expect(s.open().persistence.contractsSettled()).toBe(false);
  s.st.forget();
  await s.save();
  saved(s);
  expect(await s.w.fileOf(X.id)).toBe(X.file);
  expect(await pairAt(s, X.file)).toEqual(REVERSED);
});

it.each<[Place, 'leave' | 'close']>([
  ['twin', 'leave'],
  ['gone', 'close'],
])('S-21 the reversal in a schema of another window: %s, then %s', async (place, way) => {
  const s = await edited();

  await lose(s, place);
  const rest = await others(s, place);

  s.reverse();
  await s.save();
  saved(s);
  expect(await pairAt(s, NEW_FILE[place])).toEqual(REVERSED);
  expect(await others(s, place)).toEqual(rest);
  expect(await s.copies()).toEqual([]);
  const before = await s.w.snap();

  if (way === 'leave') {
    await leaveQuietly(s);
  } else {
    const { guard, close } = guardOf(s);
    const closing = close();

    await closing.done;
    expect(guard.getState().open).toBe(false);
    expect(closing.stopped()).toBe(false);
  }

  expect(await s.w.snap()).toEqual(before);
});

describe('S-27 the entry is gone and x.json has the marks of a merge: the edit loses no part (G-29)', () => {
  const JUNK = '<<<<<<< HEAD\n{"id":"sch_x"}\n=======\n';

  it.each<[string, (s: Stage) => void]>([
    ['the sheet', (s) => s.move(40)],
    ['a field', (s) => s.retitle('work')],
    ['a reversal', (s) => s.reverse()],
  ])('%s', async (_what, act) => {
    const s = await edited();

    await s.dropEntry();
    await s.w.put(X.file, JUNK);
    const old = await s.w.get(XC);

    act(s);
    await s.save();
    saved(s);
    expect(await s.w.fileOf(X.id)).toBe('schemas/x-2.json');
    expect(await s.w.get(X.file)).toBe(JUNK);
    expect(await s.w.get(XC)).toBe(old);
    expect(await jsonAt(s, 'schemas/x-2.contracts.json')).toEqual(docOf(s));
    await opensAgain(s, 'schemas/x-2.json');
  });
});

describe('S-40 the entry and x.json go after the contracts were written: both parts come back in one save', () => {
  it.each<[string, (s: Stage) => void, string, string[], object, string]>([
    ['a field', (s) => s.retitle('w'), 'all of X', [X.file, XC], FORWARD, 'w'],
    ['a reversal', (s) => s.reverse(), 'all of X', [X.file, XC], REVERSED, 'loaded'],
    ['a field', (s) => s.retitle('w'), 'the entry and x.json', [X.file], FORWARD, 'w'],
    ['a reversal', (s) => s.reverse(), 'the entry and x.json', [X.file], REVERSED, 'loaded'],
  ])('%s, %s, %s', async (...row) => {
    const [, act, , files, pair, title] = row;
    const bare: string[] = [];
    const s = await edited({ wrap: (st, w) => watched(st, w, bare) });
    const seen = statuses(s);

    s.afterWrite(() => takeOut(s, files));
    act(s);
    await s.save();
    saved(s);
    expect(seen).not.toContain('error');
    expect(bare).toEqual([]);
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(await pairAt(s, X.file)).toEqual(pair);
    expect(await s.titleOnDisk()).toBe(title);
    expect(await s.copies()).toEqual([]);
  });
});

describe('S-43 a reversal, the contracts are erased once: the repeat and the schema pass in one save', () => {
  it.each([
    [false, 'reverses', REVERSED],
    [true, 'undoes a saved reversal', FORWARD],
  ])('autosave %s, %s', async (autosave, what, pair) => {
    const s = await edited({ autosave });

    if (what !== 'reverses') {
      s.reverse();
      await s.save();
      saved(s);
    }

    vi.useFakeTimers();
    s.st.log = [];
    s.afterWrite(() => takeOut(s, [XC]));

    if (what === 'reverses') {
      s.reverse();
    } else {
      s.editor().undo();
    }

    await written(s, autosave);
    saved(s);
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(await pairAt(s, X.file)).toEqual(pair);
    expect(s.calls().filter((c) => /^writeText schemas/.test(c))).toEqual([
      `writeText ${XC}`,
      `writeText ${XC}`,
      `writeText ${X.file}`,
    ]);
    vi.useRealTimers();
    await leaveQuietly(s);
  });
});

it('control: the pair of the fixture is forward, and the contracts of X are its own', async () => {
  const s = await edited();

  expect(await pairAt(s, X.file)).toEqual(FORWARD);
  expect((await jsonAt(s, XC)).schemaId).toBe(contractsOf(X.id).schemaId);
});
