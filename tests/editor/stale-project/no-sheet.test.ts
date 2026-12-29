// @vitest-environment node
// SSD-877 (tester), scenarios S-11 and S-20 to S-30: the schema file of the open X is not on the disk. "Saved" means that
// both files are there, on every way a save may go and whatever call fails; project.json alone erased costs little.
import { describe, expect, it } from 'vitest';
import { X, Z, schemaOf, text, without } from '@tests/storage/stale-project/support';
import type { Seed } from '@tests/storage/stale-project/support';
import { XC, edited, stage, until } from './stage';
import type { Stage } from './stage';
import { MANIFEST, OF_Z, allWrites, discardBy, docOf, guardOf, jsonAt, leaveQuietly } from './move';
import { counted, erase, isWhole, liesWhole, opensAnew } from './whole';

const NONE = {
  x: [X.file],
  both: [X.file, XC],
  all: [MANIFEST, X.file, XC],
  pjx: [MANIFEST, X.file],
};
const EDITS: Record<string, (s: Stage) => unknown> = {
  field: (s) => s.retitle('f'),
  reversal: (s) => s.reverse(),
  sheet: (s) => s.move(40),
};
/** Every file but those of X and project.json. */
const rest = async (s: Stage) => without(await s.w.snap(), MANIFEST, X.file, XC);

describe('S-11 the sheet is in its place: the price and the refusal', () => {
  const Y: Seed = { id: 'sch_y', name: 'y', file: 'schemas/y.json' };

  it.each(['field', 'reversal'])(
    'X has x.json and Y X.json, a %s: refused without a call, as before',
    async (edit) => {
      const s = await edited({ seeds: [X, Y, Z] });

      await s.w.move(Y.file, 'schemas/X.json');
      await s.w.edit((all) =>
        all.map((e) => (e.id === Y.id ? { ...e, file: 'schemas/X.json' } : e)),
      );
      await s.session.rename(Z.id, 'New');
      const before = await s.w.snap();

      s.st.log = [];
      EDITS[edit]!(s);
      await s.save();
      expect(s.status()).toBe('error');
      expect(s.error()?.code).toBe('contracts_path_conflict');
      expect(s.calls()).toEqual([]);
      expect(await s.w.snap()).toEqual(before);
    },
  );

  it.each<[string, number, (s: Stage) => Promise<unknown>]>([
    ['a field', 5, (s) => (s.retitle('f'), s.save())],
    ['a reversal', 10, (s) => (s.reverse(), s.save())],
    ['the sheet', 8, (s) => (s.move(40), s.save())],
    ['a rename of Z', 8, (s) => s.session.rename(Z.id, 'New')],
  ])('project.json alone is erased, %s: at most %i calls', async (label, most, act) => {
    const s = await edited();

    await s.w.remove(MANIFEST);
    await act(s);
    expect(s.calls().length).toBeLessThanOrEqual(most);
    const own = allWrites(s).filter((c) => c.endsWith(XC));

    expect(own).toHaveLength(['a field', 'a reversal'].includes(label) ? 1 : 0);
    await isWhole(s);
    expect((await s.w.places()).map(([id]) => id)).toEqual([X.id, Z.id]);
  });
});

it.each<[string, string, readonly string[]]>([
  ['x.json', 'field', NONE.x],
  ['x.json', 'reversal', NONE.x],
  ['x.json', 'sheet', NONE.x],
  ['both files', 'field', NONE.both],
  ['both files', 'reversal', NONE.both],
  ['both files (S-21)', 'sheet', NONE.both],
  ['project.json and x.json', 'field', NONE.pjx],
  ['project.json and both files', 'field', NONE.all],
  ['project.json and both files', 'reversal', NONE.all],
  ['project.json and x.contracts.json (S-29)', 'sheet', [MANIFEST, XC]],
  ['project.json and both files', 'sheet', NONE.all],
])('S-20 %s erased, edited: %s: one save puts the pair', async (_label, edit, gone) => {
  const s = await edited();

  await erase(s, gone);
  const others = await rest(s);

  EDITS[edit]!(s);
  await s.save();
  await isWhole(s);
  expect(await rest(s)).toEqual(others);

  if (!gone.includes(MANIFEST)) {
    expect(await s.w.places()).toHaveLength(2);
  }

  await opensAnew(s);
});

it('S-20 iCloud took x.json away: the sheet of the window lies beside, its file is not touched', async () => {
  const s = await edited();

  await erase(s, NONE.x);
  const cloud = text(schemaOf(X.id, 'x', 'from another computer'));

  await s.w.put('schemas/.x.json.icloud', cloud);
  s.retitle('f');
  await s.save();
  await isWhole(s);
  expect(await s.w.get('schemas/.x.json.icloud')).toBe(cloud);
});

describe('S-22 the pair is there on every way out', () => {
  it.each<[string, boolean, (s: Stage) => Promise<unknown>]>([
    ['the autosave', true, (s) => until(() => expect(s.status()).toBe('saved'))],
    [
      'the person opens Z',
      true,
      async (s) => {
        s.session.select(Z.id);
        await until(() => expect(s.session.getSnapshot().session!.schemaId).toBe(Z.id));
      },
    ],
    ['leaves for the projects', true, leaveQuietly],
    [
      'the screen goes away',
      true,
      async (s) => {
        s.session.dispose();
        await until(async () => expect(await s.w.has(XC)).toBe(true));
      },
    ],
    [
      'leaves for the projects and answers "Save"',
      false,
      async (s) => {
        await s.leave();
        s.session.answerLeave('save');
        await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
      },
    ],
    [
      'closes the window and answers "Save"',
      false,
      async (s) => {
        const { guard, close } = guardOf(s);
        const closing = close();

        await until(() => expect(guard.getState().open).toBe(true));
        guard.answer('save');
        await closing.done;
        expect(closing.stopped()).toBe(false);
      },
    ],
  ])('%s, autosave %s', async (_label, autosave, go) => {
    const s = await edited({ autosave });
    const before = s.open();

    await erase(s, NONE.both);
    s.retitle('f');
    await go(s);
    const { schema, contracts } = before.store.getState();
    const sheet = await jsonAt(s, X.file);

    expect(sheet.id).toBe(X.id);
    expect(sheet.edges[0]!.from).toEqual(schema.edges[0]!.from);
    expect((await jsonAt(s, XC)).edges.e_1[0]).toMatchObject({ title: 'f' });

    if (contracts.kind === 'ready') {
      expect(await jsonAt(s, XC)).toEqual(contracts.doc);
    }

    expect(await s.w.fileOf(X.id)).toBe(X.file);
    await s.w.healthy();
  });
});

it('S-23 "Don’t save" puts neither file', async () => {
  const s = await edited();

  await erase(s, NONE.both);
  const before = await s.w.snap();

  s.retitle('f');
  await discardBy.leave(s);
  expect(allWrites(s)).toEqual([]);
  expect(await s.w.snap()).toEqual(before);
});

describe('S-24 any one call fails: "saved" only over the whole pair, the next save makes it whole', () => {
  it.each(
    Object.entries({ x: NONE.x, both: NONE.both, all: NONE.all }).flatMap(([label, gone]) =>
      Object.keys(EDITS).map((edit) => [label, edit, gone] as const),
    ),
  )('erased: %s, edited: %s', async (_label, edit, gone) => {
    let refused = 0;
    let n = 0;

    for (;;) {
      n += 1;
      const { s, m } = await counted();

      await erase(s, gone);
      EDITS[edit]!(s);
      m.arm([], [n]);
      const from = m.events.length;

      await s.save();
      const failed = m.events.slice(from).some((e) => e.failed);

      m.arm([], []);

      if (s.status() === 'saved') {
        await liesWhole(s);
      } else {
        refused += 1;
        expect(s.status()).toBe('error');
        await s.save();
      }

      await isWhole(s);
      await opensAnew(s);

      if (!failed) {
        break;
      }
    }

    // the loop went through every call of the save
    expect(n - 1).toBeGreaterThanOrEqual(8);
    expect(refused).toBeGreaterThanOrEqual(7);
  });
});

describe('S-25 the sheet of a reversal lies there, the rest does not', () => {
  it.each<[string, readonly string[], string]>([
    ['the contracts are never written', NONE.both, XC],
    ['project.json is never written', NONE.all, MANIFEST],
  ])('%s: "Don’t save" is open and lets out', async (_label, gone, file) => {
    const s = await edited();

    await erase(s, gone);
    s.st.break('writeText', file);
    s.reverse();
    await s.save();
    expect(s.status()).toBe('error');
    expect(await s.w.has(XC)).toBe(false);
    await discardBy.leave(s);
  });
});

it.each([
  ['x.json', NONE.x],
  ['project.json and x.json', NONE.pjx],
])(
  'S-27 "Start over" with %s erased: refused, nothing written; after a save it passes',
  async (_l, gone) => {
    const s = await stage();

    await s.w.put(XC, '{ broken');
    await s.open().contracts.enter();
    expect(s.editor().contracts.kind).toBe('blocked');
    await erase(s, gone);
    const before = await s.w.snap();

    expect(await s.open().contracts.startOver()).toBeNull();
    expect(await s.w.snap()).toEqual(before);
    expect(await s.copies()).toEqual([]);
    s.move(40);
    await s.save();
    expect(s.status()).toBe('saved');
    expect((await s.nodeOnDisk()).x).toBe(40);
    expect(await s.w.get(XC)).toBe('{ broken');
    const done = await s.open().contracts.startOver();

    expect(done?.copy).toMatch(/\.bak\.json$/);
    expect((await jsonAt(s, XC)).edges).toEqual({});
    const copies = await s.copies();

    expect(copies).toHaveLength(1);
    expect(await s.w.get(`schemas/${copies[0]}`)).toBe('{ broken');
  },
);

it('S-28 an edited sheet is not written unasked by a rename of Z', async () => {
  const s = await edited();

  s.move(40);
  await erase(s, NONE.all);
  await s.session.rename(Z.id, 'New');
  expect(await s.w.has(X.file)).toBe(false);
  expect(s.status()).not.toBe('saved');
  expect(s.editor().schema.layout.nodes.n_1!.x).toBe(40);
  await s.save();
  await isWhole(s);
  expect((await s.nodeOnDisk()).x).toBe(40);
});

it.each<[string, (s: Stage) => Promise<unknown>]>([
  ['renames Z', (s) => s.session.rename(Z.id, 'New')],
  ['deletes Z', (s) => s.session.remove(Z.id)],
])('S-29 project.json and both files erased, the person %s: X is whole', async (_label, act) => {
  const s = await edited();

  await erase(s, NONE.all);
  expect(await act(s)).toEqual({ ok: true });
  await isWhole(s);
  await opensAnew(s);
});

it('S-30 X moves in the middle of a write of the contracts, no sheet there: the pair lies there', async () => {
  const s = await edited();

  s.retitle('f');
  s.afterWrite(() =>
    s.w.edit((all) => all.map((e) => (e.id === X.id ? { ...e, file: 'schemas/new.json' } : e))),
  );
  await s.save();
  await isWhole(s, 'schemas/new.json');
  expect((await jsonAt(s, 'schemas/new.contracts.json')).edges.e_1[0]).toMatchObject({
    title: 'f',
  });
  await opensAnew(s);
});

describe('project.json alone is erased and another schema is touched: nothing beside it is written', () => {
  const TOUCH: Record<string, (s: Stage) => Promise<unknown>> = {
    rename: (s) => s.session.rename(Z.id, 'New'),
    remove: (s) => s.session.remove(Z.id),
  };
  const HANDS = ['nothing', 'field', 'sheet', 'reversal'] as const;

  it.each(
    Object.keys(TOUCH).flatMap((touch) =>
      HANDS.flatMap((hand) => [true, false].map((autosave) => [touch, hand, autosave] as const)),
    ),
  )('%s of Z, edited: %s, autosave %s', async (touch, hand, autosave) => {
    const s = await edited({ autosave });
    const notices: unknown[] = [];

    s.session.subscribe(() => {
      const { notice } = s.session.getSnapshot();

      if (notice !== null) {
        notices.push(notice);
      }
    });
    const before = [await s.w.get(X.file), await s.w.get(XC)];

    if (hand !== 'nothing') {
      EDITS[hand]!(s);
    }

    await s.w.remove(MANIFEST);
    expect(await TOUCH[touch]!(s)).toEqual({ ok: true });

    if (autosave || hand === 'nothing') {
      await until(() => expect(s.status()).toBe('saved'));
      await isWhole(s);
    } else {
      // the edit waits for the person: neither file is written unasked
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(s.status()).not.toBe('saved');
      expect([await s.w.get(X.file), await s.w.get(XC)]).toEqual(before);
      expect(allWrites(s).filter((c) => c.includes('schemas/x'))).toEqual([]);
    }

    const mine = allWrites(s).filter((c) => c.includes('schemas/x'));
    const due = { nothing: [], field: [XC], sheet: [X.file], reversal: [XC, X.file] }[hand];

    expect(mine).toEqual(autosave ? due.map((f) => `writeText ${f}`) : []);
    expect(await s.copies()).toEqual([]);
    expect(notices).toEqual([]);
    expect((await s.w.places()).map(([id]) => id)).toContain(X.id);
    await s.save();
    await isWhole(s);
  });

  it('a new schema is refused, as before: X and its files are left alone', async () => {
    const s = await edited();

    await s.w.remove(MANIFEST);
    const before = await s.w.snap();

    expect(await s.session.create('new')).not.toEqual({ ok: true });
    expect(await s.w.snap()).toEqual(before);
    expect(s.open().schemaId).toBe(X.id);
    s.retitle('f');
    await s.save();
    await isWhole(s);
  });
});

describe('a schema without contracts (SSD-855)', () => {
  it.each([
    ['the view was opened', true],
    ['the view was not opened', false],
  ])('%s: the sheet is put back, no contracts file is made', async (_label, enter) => {
    const t = await stage();
    const bare = JSON.parse(await t.w.get(X.file)) as { edges: { contractCount?: number }[] };

    for (const edge of bare.edges) {
      delete edge.contractCount;
    }

    await t.w.put(X.file, text(bare));
    await t.w.remove(XC);
    t.session.select(Z.id);
    await until(() => expect(t.open().schemaId).toBe(Z.id));
    t.session.select(X.id);
    await until(() => expect(t.open().schemaId).toBe(X.id));

    if (enter) {
      await t.open().contracts.enter();
      expect(docOf(t)?.edges).toEqual({});
    }

    await t.w.remove(X.file);
    t.move(40);
    await t.save();
    expect(t.status()).toBe('saved');
    expect((await t.nodeOnDisk()).x).toBe(40);
    expect(await t.w.names()).toEqual(['x.json', ...OF_Z.map((n) => n.slice(8))].sort());
  });
});
