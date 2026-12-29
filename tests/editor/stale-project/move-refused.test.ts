// @vitest-environment node
// SSD-798, stage B (tester), through the session: a part of X that is gone from the project is refused, removed in this
// very window, or lies beside the file of another. S-8 to S-12, S-18 to S-20, S-24 to S-26, the third row of S-34, S-36
// to S-38, S-42, S-44, S-45 of the ticket. The files are read past the application.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contractsFileOf } from '../../../src/storage/projects';
import { X, Z, contractsOf, schemaOf, text } from '../../storage/stale-project/support';
import { XC, edited, stage, until } from './stage';
import type { Stage } from './stage';
import {
  FORWARD,
  MANIFEST,
  NEW_FILE,
  OF_Z,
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

const saved = (s: Stage) => {
  expect(s.error()).toBeUndefined();
  expect(s.status()).toBe('saved');
  expect(s.open().persistence.hasUnsavedChanges()).toBe(false);
};

const refused = (s: Stage, code: string, file?: string) => {
  expect(s.status()).toBe('error');
  expect(s.error()).toMatchObject({ code, ...(file ? { path: s.w.path(file) } : {}) });
};

const EDITS = {
  sheet: (s: Stage) => s.move(40),
  field: (s: Stage) => s.retitle('work'),
  reversal: (s: Stage) => s.reverse(),
};

type Edit = keyof typeof EDITS;

describe('S-8 X came back and the contracts are refused: the next save writes only them', () => {
  it.each<[Place, Edit, string]>([
    ['gone', 'field', 'nothing'],
    ['twin', 'sheet', 'nothing'],
    ['twin', 'sheet', 'leaves the view'],
    ['gone', 'reversal', 'nothing'],
  ])('%s, %s, meanwhile %s', async (place, edit, meanwhile) => {
    const s = await edited();

    await lose(s, place);
    const file = NEW_FILE[place];

    s.st.break('writeText', contractsFileOf(file));
    EDITS[edit](s);
    await s.save();
    refused(s, 'io', contractsFileOf(file));
    expect(await s.w.fileOf(X.id)).toBe(file);
    expect(await s.w.has(contractsFileOf(file))).toBe(false);
    await s.leave();
    await cancelQuestion(s);

    if (meanwhile !== 'nothing') {
      s.open().contracts.leave();
    }

    s.st.mend();
    const from = s.st.log.length;
    const doc = docOf(s);

    await s.save();
    saved(s);
    expect(await jsonAt(s, contractsFileOf(file))).toEqual(doc);
    expect(await pairAt(s, file)).toEqual(edit === 'reversal' ? REVERSED : FORWARD);
    expect(writesOf(s, file, from)).toBe(0);
  });
});

it.each<[Edit, keyof typeof discardBy]>([
  ['reversal', 'leave'],
  ['field', 'close'],
  ['sheet', 'select'],
])(
  'S-9 X came back without contracts, %s: "Don’t save" lets the user out (%s)',
  async (edit, way) => {
    const s = await edited();

    await takeOut(s);
    s.st.break('writeText', XC);
    EDITS[edit](s);
    await s.save();
    refused(s, 'io', XC);
    const from = s.st.log.length;

    await discardBy[way](s);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(allWrites(s, from)).toEqual([]);
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(await s.w.has(XC)).toBe(false);
    const schema = await jsonAt(s, X.file);

    expect(schema.edges[0]!.from.node).toBe(edit === 'reversal' ? 'n_2' : 'n_1');

    if (edit === 'sheet') {
      expect(schema.layout.nodes.n_1.x).toBe(40);
    }

    // the view of the contracts of the project opened anew says that the file is not there
    expect((await reopened(s)).contracts).toMatchObject({ ok: true, value: { kind: 'absent' } });
  },
);

describe('S-10 the schema is in the project and the contracts are refused: the reversal writes no schema', () => {
  it.each<[string, (s: Stage) => unknown, string]>([
    ['no room for the contracts', (s) => s.st.break('writeText', XC), 'io'],
    [
      'a live Y has the same contracts file',
      (s) => s.w.edit((all) => [...all, { id: 'sch_y', file: 'schemas/X.json', name: 'y' }]),
      'contracts_path_conflict',
    ],
    [
      'x.json has the id of another',
      (s) => s.w.put(X.file, text(schemaOf('sch_other', 'other'))),
      'schema_mismatch',
    ],
    ['project.json cannot be read', (s) => s.st.break('readText', MANIFEST), 'manifest_unreadable'],
  ])('%s', async (_label, arrange, code) => {
    const s = await edited();

    await arrange(s);
    const before = await s.w.snap();

    s.reverse();
    await s.save();
    refused(s, code);
    await s.save();
    refused(s, code);
    expect(writesOf(s, X.file)).toBe(0);
    expect(await s.w.snap()).toEqual(before);
    await discardBy.leave(s);
    expect(await s.w.snap()).toEqual(before);
  });
});

it('S-11 X is put back before the repeat: the answer of now decides the order, not the memory', async () => {
  const s = await edited();
  const [sheet, contracts] = [await s.w.get(X.file), await s.w.get(XC)];

  await takeOut(s);
  s.st.break('writeText', X.file);
  s.reverse();
  await s.save();
  refused(s, 'io', X.file);
  await s.w.put(X.file, sheet);
  await s.w.put(XC, contracts);
  await s.w.edit((all) => [...all, { id: X.id, file: X.file, name: 'x' }]);
  s.st.mend();
  s.st.break('writeText', XC);
  await s.save();
  expect(s.status()).toBe('error');
  expect([await s.w.get(X.file), await s.w.get(XC)]).toEqual([sheet, contracts]);
  s.st.mend();
  const from = s.st.log.length;

  await s.save();
  saved(s);
  expect(await pairAt(s, X.file)).toEqual(REVERSED);
  const calls = s.calls(from);

  expect(calls.indexOf(`writeText ${X.file}`)).toBeGreaterThan(calls.indexOf(`writeText ${XC}`));
});

it.each<[Place, Edit]>([
  ['gone', 'field'],
  ['twin', 'field'],
  ['gone', 'reversal'],
  ['twin', 'sheet'],
])(
  'S-12 %s, %s: the schema cannot be written, so no contracts, and its reason is told',
  async (place, edit) => {
    const s = await edited();

    await lose(s, place);
    const before = await s.w.snap();

    s.st.break('writeText', NEW_FILE[place]);
    EDITS[edit](s);
    await s.save();
    refused(s, 'io', NEW_FILE[place]);
    expect(await s.w.snap()).toEqual(before);
    expect(writesOf(s, NEW_FILE[place])).toBe(1);
    expect(s.calls().filter((c) => c.startsWith('writeText') && c.includes('.contracts.'))).toEqual(
      [],
    );
    expect(s.open().persistence.hasUnsavedChanges()).toBe(true);

    if (edit === 'field') {
      expect(JSON.stringify(docOf(s))).toContain('work');
    }

    await discardBy.leave(s);
    expect(await s.w.snap()).toEqual(before);
  },
);

describe('S-18, S-37 X is removed in this window: the late save does not bring it back', () => {
  interface Row {
    label: string;
    place: Place | 'whole' | 'x.json stays';
    edit: Edit;
    /** The call that is under way when the user removes X; none: the save waits for its second. */
    at?: [string, 'writeText' | 'readText'];
  }
  it.each<Row>([
    { label: 'the save waits', place: 'gone', edit: 'field' },
    { label: 'the refusal', place: 'gone', edit: 'reversal', at: [MANIFEST, 'readText'] },
    { label: 'the schema', place: 'twin', edit: 'field', at: ['schemas/x-2.json', 'writeText'] },
    {
      label: 'the contracts after it',
      place: 'twin',
      edit: 'reversal',
      at: ['schemas/x-2.contracts.json', 'writeText'],
    },
    { label: 'the contracts', place: 'whole', edit: 'reversal', at: [XC, 'writeText'] },
    { label: 'S-37 the save waits', place: 'x.json stays', edit: 'sheet' },
    { label: 'S-37 x.json', place: 'x.json stays', edit: 'sheet', at: [X.file, 'writeText'] },
    { label: 'S-37 the contracts', place: 'x.json stays', edit: 'sheet', at: [XC, 'writeText'] },
  ])('$label, X is $place, $edit', async ({ place, edit, at }) => {
    const s = await edited({ autosave: true });

    if (place === 'x.json stays') {
      await takeOut(s, [XC]);
    } else if (place !== 'whole') {
      await lose(s, place);
    }

    const rest = await others(s, place === 'twin' ? 'twin' : 'gone');
    const session = s.open();

    vi.useFakeTimers();
    EDITS[edit](s);
    let removing: Promise<unknown>;

    if (at === undefined) {
      await vi.advanceTimersByTimeAsync(300);
      removing = s.session.remove(X.id);
    } else {
      const gate = park(s, at[0], 1, at[1]);
      let parked = false;

      void gate.reached.then(() => (parked = true));
      await vi.advanceTimersByTimeAsync(1100);
      expect(parked).toBe(true);
      removing = s.session.remove(X.id);
      gate.go();
    }

    const check = async () => {
      expect(await s.w.fileOf(X.id)).toBeUndefined();
      const files = await s.w.snap();

      for (const [name, content] of Object.entries(files)) {
        if (name.startsWith('schemas/')) {
          expect(content, name).not.toContain('"sch_x"');
        }
      }

      expect(await others(s, place === 'twin' ? 'twin' : 'gone')).toEqual(rest);
    };

    await vi.advanceTimersByTimeAsync(500);
    await removing;
    await vi.advanceTimersByTimeAsync(100);
    expect(s.open()).not.toBe(session);
    expect(s.open().schemaId).not.toBe(X.id);
    await check();
    await vi.advanceTimersByTimeAsync(2000);
    await check();
    vi.useRealTimers();
    await leaveQuietly(s);
    await check();
  });
});

describe('S-19 a way out in the middle of the return waits for both parts', () => {
  it.each<[boolean, Edit, 'leave' | 'close' | 'select']>([
    [false, 'reversal', 'leave'],
    [false, 'field', 'close'],
    [false, 'sheet', 'close'],
    [true, 'sheet', 'select'],
  ])('autosave %s, %s, %s', async (autosave, edit, way) => {
    const s = await edited({ autosave });

    await takeOut(s);
    EDITS[edit](s);
    const gate = park(s, X.file);
    const saving = s.save();

    await parkedIn(gate, saving);

    if (way === 'close') {
      const { guard, close } = guardOf(s, autosave);
      const closing = close();
      let closed = false;

      void closing.done.then(() => (closed = true));
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(closed).toBe(false);

      // the question may come at once or after the write; the answer is the same
      if (guard.getState().open) {
        guard.answer('discard');
      }

      gate.go();
      await until(() => {
        if (guard.getState().open) {
          guard.answer('discard');
        }

        expect(closed).toBe(true);
      });
      expect(closing.stopped()).toBe(false);
    } else {
      if (way === 'leave') {
        s.session.leave();
      } else {
        s.session.select(Z.id);
      }

      gate.go();
      await until(() =>
        way === 'leave'
          ? expect(s.onLeave).toHaveBeenCalledTimes(1)
          : expect(s.open().schemaId).toBe(Z.id),
      );
      expect(s.question()).toBeNull();
    }

    await saving;
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(await pairAt(s, X.file)).toEqual(edit === 'reversal' ? REVERSED : FORWARD);

    if (edit === 'field') {
      expect(await s.titleOnDisk()).toBe('work');
    }
  });
});

describe('S-20 what is known of X says nothing of Z', () => {
  const ZC = OF_Z[1];
  const atZ = async () => {
    const s = await edited();

    await takeOut(s);
    s.st.break('writeText', X.file);
    s.move(40);
    await s.save();
    expect(s.status()).toBe('error');
    await discardBy.select(s);
    s.st.mend();
    await s.open().contracts.enter();
    s.retitle('of Z');
    await s.save();
    saved(s);
    s.st.log = [];

    return s;
  };

  const noX = async (s: Stage) => {
    expect(await s.w.fileOf(X.id)).toBeUndefined();
    expect((await s.w.names()).filter((n) => n.startsWith('x'))).toEqual([]);
  };

  it('the sheet of Z is edited: its contracts are not written', async () => {
    const s = await atZ();

    s.move(70);
    await s.save();
    saved(s);
    expect(writesOf(s, ZC)).toBe(0);
    await noX(s);
  });
  it('an edge of Z is reversed and its contracts are refused: z.json is as it was', async () => {
    const s = await atZ();
    const before = await s.w.get(Z.file);

    s.st.break('writeText', ZC);
    s.reverse();
    await s.save();
    refused(s, 'io', ZC);
    expect(await s.w.get(Z.file)).toBe(before);
    await noX(s);
  });
  it('Z is taken out too and its sheet is edited: it comes back with its contracts, X does not', async () => {
    const s = await atZ();

    await s.w.edit((all) => all.filter((e) => e.id !== Z.id));
    await s.w.remove(Z.file);
    await s.w.remove(ZC);
    s.move(70);
    await s.save();
    saved(s);
    expect(await s.w.fileOf(Z.id)).toBe(Z.file);
    expect(await jsonAt(s, ZC)).toEqual(docOf(s));
    await noX(s);
  });
});

describe('S-24 the contracts of X stayed: no half after any refusal (G-26)', () => {
  it.each(['the contracts', 'x.json', 'project.json'] as const)('%s refuse(s)', async (what) => {
    const s = await stage();

    await takeOut(s, [X.file]);
    await s.open().contracts.enter();
    expect(s.editor().contracts.kind).toBe('ready');
    const old = await s.w.get(XC);

    s.st.break(
      'writeText',
      { 'the contracts': XC, 'x.json': X.file, 'project.json': MANIFEST }[what],
    );
    s.reverse();
    await s.save();
    expect(s.status()).toBe('error');

    if (what === 'project.json') {
      expect(await pairAt(s, X.file)).toEqual(REVERSED);
    } else {
      expect(await s.w.has(X.file)).toBe(false);
    }

    if (what === 'the contracts') {
      expect(await s.w.get(XC)).toBe(old);
    }

    // the contracts are turned and there is no schema beside them: С-27
    const half = what === 'x.json';

    if (half) {
      expect((await jsonAt(s, XC)).edges.e_1[0]!.responsibility).toEqual({ to: 'A' });
    }

    expect((await s.leave()).linkedHalfSaved ?? false).toBe(half);
    await cancelQuestion(s);
    s.st.mend();
    await s.save();
    saved(s);
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(await pairAt(s, X.file)).toEqual(REVERSED);
    expect(await s.copies()).toEqual([]);
  });

  it('a field is edited, the contracts land and x.json is refused: not saved, and the project opened anew keeps them', async () => {
    const s = await edited();

    await takeOut(s, [X.file]);
    s.st.break('writeText', X.file);
    s.retitle('work');
    await s.save();
    refused(s, 'io', X.file);
    expect(await s.titleOnDisk()).toBe('work');
    expect(s.open().persistence.hasUnsavedChanges()).toBe(true);
    // another window opens the folder meanwhile: what it takes for an orphan is not lost
    await (await s.w.open()).loadContracts(Z.id);
    s.st.mend();
    await s.save();
    saved(s);
    expect(await s.titleOnDisk()).toBe('work');
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    await s.w.healthy();
    expect(await s.titleOnDisk()).toBe('work');
  });
});

it.each<[Place, 'leave' | 'close']>([
  ['gone', 'leave'],
  ['twin', 'close'],
])(
  'S-25 the reversal wrote only the schema, project.json is never written (%s): "Don’t save" by %s',
  async (place, way) => {
    const s = await edited();

    await lose(s, place);
    const [manifest, rest] = [await s.w.get(MANIFEST), await others(s, place)];

    s.st.break('writeText', MANIFEST);
    s.reverse();
    await s.save();
    refused(s, 'io', MANIFEST);
    expect(await s.w.has(NEW_FILE[place])).toBe(true);
    expect(await s.w.has(contractsFileOf(NEW_FILE[place]))).toBe(false);
    await discardBy[way](s);
    expect(await s.w.get(MANIFEST)).toBe(manifest);
    expect(await others(s, place)).toEqual(rest);
  },
);

describe('S-26, S-36 contracts nobody changed here, and their file beside the record that comes back (FR-3, G-28)', () => {
  const NEWER = mine('later', { formatVersion: 99 });
  const Z_THERE = text(contractsOf(Z.id, '/put there'));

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
        .map(([k, v]) => [k, turned(v)]),
    );
  };

  type Row = [string, string[], (now: string) => string | null, string, 'kept' | 'copied' | 'made'];
  it.each<Row>([
    ['erased', [], () => null, 'saved', 'made'],
    ['equal', [], (now) => now, 'saved', 'kept'],
    [
      'written another way',
      [],
      (now) => JSON.stringify(turned(JSON.parse(now)), null, 7),
      'saved',
      'kept',
    ],
    ['changed outside', [], () => mine('theirs'), 'saved', 'copied'],
    ['of a newer version', [], () => NEWER, 'newer_version', 'kept'],
    ['of the live Z', [], () => Z_THERE, 'schema_mismatch', 'kept'],
    ['S-26 equal', [X.file], (now) => now, 'saved', 'kept'],
    ['S-26 changed outside', [X.file], () => mine('theirs'), 'saved', 'copied'],
  ])('%s', async (_label, files, there, outcome, what) => {
    const s = await edited();

    await takeOut(s, files);
    const content = there(await s.w.get(XC));

    if (content === null) {
      await s.w.remove(XC);
    } else {
      await s.w.put(XC, content);
    }

    for (const [i, x] of [40, 50].entries()) {
      const from = s.st.log.length;

      s.move(x);
      await s.save();

      if (outcome === 'saved') {
        saved(s);
      } else {
        refused(s, outcome, XC);
      }

      expect(await s.w.fileOf(X.id)).toBe(X.file);
      expect((await s.nodeOnDisk()).x).toBe(x);
      expect(writesOf(s, XC, from)).toBe(i === 0 && what !== 'kept' ? 1 : 0);
    }

    if (what === 'kept') {
      expect(await s.w.get(XC)).toBe(content);
    } else {
      expect(await jsonAt(s, XC)).toEqual(docOf(s));
    }

    const copies = await s.copies();

    expect(copies).toHaveLength(what === 'copied' ? 1 : 0);
    const { notice } = s.session.getSnapshot();

    if (what === 'copied') {
      expect(await s.w.get(`schemas/${copies[0]}`)).toBe(content);
      expect(notice).toEqual({ kind: 'contractsAside', path: s.w.path(`schemas/${copies[0]}`) });
    } else {
      expect(notice).toBeNull();
    }
  });

  it('refused once by the disk, their edit is still copied by the next save', async () => {
    const s = await edited();

    await s.dropEntry();
    await s.w.put(XC, mine('theirs'));
    s.st.break('writeText', XC);
    s.move(40);
    await s.save();
    refused(s, 'io', XC);
    s.st.mend();
    await s.save();
    saved(s);
    const copies = await s.copies();

    expect(await Promise.all(copies.map((n) => s.w.get(`schemas/${n}`)))).toEqual([mine('theirs')]);
    expect(await s.titleOnDisk()).toBe('loaded');
  });

  it.each<[string, (s: Stage) => void, (doc: string) => void]>([
    ['a field is edited', (s) => s.retitle('work'), (doc) => expect(doc).toContain('work')],
    [
      'the last contract is removed',
      (s) => s.dispatch({ type: 'removeContract', edgeId: 'e_1', contractId: 'c_1' }),
      (doc) => expect(JSON.parse(doc).edges.e_1 ?? []).toEqual([]),
    ],
  ])(
    'refused, then %s here and their file changes: a copy of theirs, the edit is written',
    async (_l, act, check) => {
      const s = await edited();

      await s.dropEntry();
      await s.w.remove(XC);
      s.st.break('writeText', XC);
      s.move(40);
      await s.save();
      refused(s, 'io', XC);
      s.st.mend();
      await s.w.put(XC, mine('theirs'));
      act(s);
      await s.save();
      saved(s);
      const copies = await s.copies();

      expect(await Promise.all(copies.map((n) => s.w.get(`schemas/${n}`)))).toEqual([
        mine('theirs'),
      ]);
      check(await s.w.get(XC));
    },
  );
});

it('S-34 the contracts are erased once and x.json is refused: a half, as in С-27', async () => {
  const s = await edited();
  const sheet = await s.w.get(X.file);

  s.afterWrite(async () => {
    await takeOut(s, [XC]);
    s.st.break('writeText', X.file);
  });
  s.reverse();
  await s.save();
  expect(s.status()).toBe('error');
  expect(await s.w.get(X.file)).toBe(sheet);
  expect((await jsonAt(s, XC)).edges.e_1[0]!.responsibility).toEqual({ to: 'A' });
  expect((await s.leave()).linkedHalfSaved).toBe(true);
  await cancelQuestion(s);
  s.st.mend();
  await s.save();
  saved(s);
  expect(await pairAt(s, X.file)).toEqual(REVERSED);
});

it('S-38 the record came back and the contracts are refused: the next save writes only them', async () => {
  const s = await edited();

  await takeOut(s, [XC]);
  s.st.break('writeText', XC);
  s.move(40);
  await s.save();
  refused(s, 'io', XC);
  expect(await s.w.fileOf(X.id)).toBe(X.file);
  expect((await s.leave()).linkedHalfSaved ?? false).toBe(false);
  await cancelQuestion(s);
  s.st.mend();
  const from = s.st.log.length;

  await s.save();
  saved(s);
  expect(await jsonAt(s, XC)).toEqual(docOf(s));
  expect(writesOf(s, X.file, from)).toBe(0);
});

describe('S-42 nothing to write beside the record that came back: no file and no read', () => {
  it.each<[string, boolean, number]>([
    ['the view was never opened', false, 0],
    ['the document is empty', true, 1],
  ])('%s', async (_label, open, reads) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = await stage();

    if (open) {
      await s.w.put(XC, text({ formatVersion: 1, schemaId: X.id, edges: {} }));
      await s.open().contracts.enter();
      await s.save();
      saved(s);
    }

    await takeOut(s, [XC]);
    const from = s.st.log.length;

    s.move(40);
    await s.save();
    saved(s);
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(await s.w.has(XC)).toBe(false);
    const read = s.calls(from).filter((c) => c.startsWith('read') && c.endsWith(XC));

    expect(read.length).toBeLessThanOrEqual(reads);
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('S-44 the former file of X itself is put in the place of the written one (G-42)', () => {
  it('the former contracts: the edit is on the disk, no copies', async () => {
    const s = await edited();
    const old = await s.w.get(XC);

    s.afterWrite(async () => {
      await s.dropEntry();
      await s.w.put(XC, old);
    });
    s.retitle('work');
    await s.save();
    saved(s);
    expect(await s.titleOnDisk()).toBe('work');
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(await s.copies()).toEqual([]);
  });
  it('contracts of X of a newer version: refused, the edit stays in the window', async () => {
    const s = await edited();
    const newer = mine('later', { formatVersion: 99 });

    s.afterWrite(async () => {
      await s.dropEntry();
      await s.w.put(XC, newer);
    });
    s.retitle('work');
    await s.save();
    refused(s, 'newer_version', XC);
    expect(await s.w.get(XC)).toBe(newer);
    expect(await s.w.fileOf(X.id)).toBeUndefined();
    expect(JSON.stringify(docOf(s))).toContain('work');
    expect(s.open().persistence.hasUnsavedChanges()).toBe(true);
  });
});

describe('S-45 the path of X was given to Y and back, a file of another beside it (G-43)', () => {
  it.each<[string, string, boolean]>([
    ['a schema that is not in the project', text(contractsOf('sch_gone', '/gone')), true],
    ['the live Z', text(contractsOf(Z.id, '/z')), false],
  ])('%s', async (_label, there, passes) => {
    const s = await edited();

    // x.json is still of X, only the entry is of Y
    await s.w.edit((all) =>
      all.map((e) => (e.id === X.id ? { id: 'sch_y', file: X.file, name: 'y' } : e)),
    );
    s.retitle('work');
    await s.save();
    refused(s, 'contracts_path_conflict');
    await s.w.edit((all) =>
      all.map((e) => (e.id === 'sch_y' ? { id: X.id, file: X.file, name: 'x' } : e)),
    );
    await s.w.put(XC, there);
    await s.save();
    const copies = await s.copies();

    if (passes) {
      saved(s);
      expect(await s.titleOnDisk()).toBe('work');
      expect(await Promise.all(copies.map((n) => s.w.get(`schemas/${n}`)))).toEqual([there]);
      expect(s.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: s.w.path(`schemas/${copies[0]}`),
        other: 'unknown',
      });
    } else {
      refused(s, 'schema_mismatch');
      expect(await s.w.get(XC)).toBe(there);
      expect(copies).toEqual([]);
    }
  });
});
