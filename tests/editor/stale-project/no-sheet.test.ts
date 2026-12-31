// @vitest-environment node
// The schema file of the open X is not on the disk. "Saved" means that both files are there, on every way a save may go
// and whatever call fails; project.json alone erased costs little.
import { describe, expect, it } from 'vitest';
import {
  SCHEMA_X,
  SCHEMA_Z,
  schemaOf,
  toJsonText,
  without,
} from '@tests/storage/stale-project/support';
import type { Seed } from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X, edited, createStage, waitUntil } from './stage';
import type { Stage } from './stage';
import {
  MANIFEST,
  OF_SCHEMA_Z,
  allWrites,
  discardBy,
  docOf,
  guardOf,
  jsonAt,
  leaveQuietly,
} from './move';
import { counted, erase, expectSavedWhole, expectWholeOnDisk, expectOpensAnew } from './whole';

const NONE = {
  x: [SCHEMA_X.file],
  both: [SCHEMA_X.file, CONTRACTS_PATH_X],
  all: [MANIFEST, SCHEMA_X.file, CONTRACTS_PATH_X],
  pjx: [MANIFEST, SCHEMA_X.file],
};
const EDITS: Record<string, (stage: Stage) => unknown> = {
  field: (stage) => stage.retitle('f'),
  reversal: (stage) => stage.reverse(),
  sheet: (stage) => stage.move(40),
};

/** Every file but those of X and project.json. */
async function rest(stage: Stage) {
  return without(await stage.world.snap(), MANIFEST, SCHEMA_X.file, CONTRACTS_PATH_X);
}

describe('the sheet is in its place: the price and the refusal', () => {
  const schemaY: Seed = { id: 'sch_y', name: 'y', file: 'schemas/y.json' };

  it.each(['field', 'reversal'])(
    'X has x.json and Y X.json, a %s: refused without a call, as before',
    async (edit) => {
      const stage = await edited({ seeds: [SCHEMA_X, schemaY, SCHEMA_Z] });

      await stage.world.move(schemaY.file, 'schemas/X.json');
      await stage.world.edit((all) =>
        all.map((entry) =>
          entry.id === schemaY.id ? { ...entry, file: 'schemas/X.json' } : entry,
        ),
      );
      await stage.session.rename(SCHEMA_Z.id, 'New');
      const before = await stage.world.snap();

      stage.storage.log = [];
      EDITS[edit]!(stage);
      await stage.save();
      expect(stage.status()).toBe('error');
      expect(stage.error()?.code).toBe('contracts_path_conflict');
      expect(stage.calls()).toEqual([]);
      expect(await stage.world.snap()).toEqual(before);
    },
  );

  // `marks`: a write of the contracts asks before it and after it, a look that leaves the file as it is asks once
  it.each<[string, { most: number; marks: number; act: (stage: Stage) => Promise<unknown> }]>([
    [
      'a field',
      {
        most: 7,
        marks: 2,
        act: (stage) => {
          stage.retitle('f');

          return stage.save();
        },
      },
    ],
    [
      'a reversal',
      {
        most: 12,
        marks: 2,
        act: (stage) => {
          stage.reverse();

          return stage.save();
        },
      },
    ],
    [
      'the sheet',
      {
        most: 9,
        marks: 1,
        act: (stage) => {
          stage.move(40);

          return stage.save();
        },
      },
    ],
    [
      'a rename of Z',
      { most: 9, marks: 1, act: (stage) => stage.session.rename(SCHEMA_Z.id, 'New') },
    ],
  ])('project.json alone is erased, %s: no more calls than it needs', async (label, row) => {
    const stage = await edited();

    await stage.world.remove(MANIFEST);
    await row.act(stage);
    const calls = stage.calls();

    expect(calls.length).toBeLessThanOrEqual(row.most);
    expect(calls.filter((call) => call === `fileMark ${CONTRACTS_PATH_X}`)).toHaveLength(row.marks);
    const own = allWrites(stage).filter((write) => write.endsWith(CONTRACTS_PATH_X));

    expect(own).toHaveLength(['a field', 'a reversal'].includes(label) ? 1 : 0);
    await expectSavedWhole(stage);
    expect((await stage.world.places()).map(([id]) => id)).toEqual([SCHEMA_X.id, SCHEMA_Z.id]);
  });
});

it.each<[string, string, readonly string[]]>([
  ['x.json', 'field', NONE.x],
  ['x.json', 'reversal', NONE.x],
  ['x.json', 'sheet', NONE.x],
  ['both files', 'field', NONE.both],
  ['both files', 'reversal', NONE.both],
  ['both files', 'sheet', NONE.both],
  ['project.json and x.json', 'field', NONE.pjx],
  ['project.json and both files', 'field', NONE.all],
  ['project.json and both files', 'reversal', NONE.all],
  ['project.json and x.contracts.json', 'sheet', [MANIFEST, CONTRACTS_PATH_X]],
  ['project.json and both files', 'sheet', NONE.all],
])('%s erased, edited: %s: one save puts the pair', async (_label, edit, gone) => {
  const stage = await edited();

  await erase(stage, gone);
  const others = await rest(stage);

  EDITS[edit]!(stage);
  await stage.save();
  await expectSavedWhole(stage);
  expect(await rest(stage)).toEqual(others);

  if (!gone.includes(MANIFEST)) {
    expect(await stage.world.places()).toHaveLength(2);
  }

  await expectOpensAnew(stage);
});

it('iCloud took x.json away: the sheet of the window lies beside, its file is not touched', async () => {
  const stage = await edited();

  await erase(stage, NONE.x);
  const cloud = toJsonText(schemaOf(SCHEMA_X.id, 'x', 'from another computer'));

  await stage.world.put('schemas/.x.json.icloud', cloud);
  stage.retitle('f');
  await stage.save();
  await expectSavedWhole(stage);
  expect(await stage.world.get('schemas/.x.json.icloud')).toBe(cloud);
});

function autosaved(stage: Stage) {
  return waitUntil(() => expect(stage.status()).toBe('saved'));
}

async function openSchemaZ(stage: Stage) {
  stage.session.select(SCHEMA_Z.id);
  await waitUntil(() => expect(stage.session.getSnapshot().session!.schemaId).toBe(SCHEMA_Z.id));
}

async function disposeScreen(stage: Stage) {
  stage.session.dispose();
  await waitUntil(async () => expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(true));
}

async function leaveAndSave(stage: Stage) {
  await stage.leave();
  stage.session.answerLeave('save');
  await waitUntil(() => expect(stage.onLeave).toHaveBeenCalledTimes(1));
}

async function closeAndSave(stage: Stage) {
  const { guard, close } = guardOf(stage);
  const closing = close();

  await waitUntil(() => expect(guard.getState().open).toBe(true));
  guard.answer('save');
  await closing.done;
  expect(closing.stopped()).toBe(false);
}

describe('the pair is there on every way out', () => {
  it.each<[string, boolean, (stage: Stage) => Promise<unknown>]>([
    ['the autosave', true, autosaved],
    ['the person opens Z', true, openSchemaZ],
    ['leaves for the projects', true, leaveQuietly],
    ['the screen goes away', true, disposeScreen],
    ['leaves for the projects and answers "Save"', false, leaveAndSave],
    ['closes the window and answers "Save"', false, closeAndSave],
  ])('%s, autosave %s', async (_label, autosave, go) => {
    const stage = await edited({ autosave });
    const before = stage.open();

    await erase(stage, NONE.both);
    stage.retitle('f');
    await go(stage);
    const { schema, contracts } = before.store.getState();
    const sheet = await jsonAt(stage, SCHEMA_X.file);

    expect({ id: sheet.id, from: sheet.edges[0]!.from }).toEqual({
      id: SCHEMA_X.id,
      from: schema.edges[0]!.from,
    });
    expect((await jsonAt(stage, CONTRACTS_PATH_X)).edges.e_1[0]).toMatchObject({ title: 'f' });

    if (contracts.kind === 'ready') {
      expect(await jsonAt(stage, CONTRACTS_PATH_X)).toEqual(contracts.doc);
    }

    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    await stage.world.healthy();
  });
});

it('"Don’t save" puts neither file', async () => {
  const stage = await edited();

  await erase(stage, NONE.both);
  const before = await stage.world.snap();

  stage.retitle('f');
  await discardBy.leave(stage);
  expect(allWrites(stage)).toEqual([]);
  expect(await stage.world.snap()).toEqual(before);
});

describe('any one call fails: "saved" only over the whole pair, the next save makes it whole', () => {
  it.each(
    Object.entries({ x: NONE.x, both: NONE.both, all: NONE.all }).flatMap(([label, gone]) =>
      Object.keys(EDITS).map((edit) => [label, edit, gone] as const),
    ),
  )('erased: %s, edited: %s', async (_label, edit, gone) => {
    let refused = 0;
    let count = 0;

    for (;;) {
      count += 1;
      const { stage, meddler } = await counted();

      await erase(stage, gone);
      EDITS[edit]!(stage);
      meddler.arm([], [count]);
      const from = meddler.events.length;

      await stage.save();
      const hasFailed = meddler.events.slice(from).some((event) => event.hasFailed);

      meddler.arm([], []);

      if (stage.status() === 'saved') {
        await expectWholeOnDisk(stage);
      } else {
        refused += 1;
        expect(stage.status()).toBe('error');
        await stage.save();
      }

      await expectSavedWhole(stage);
      await expectOpensAnew(stage);

      if (!hasFailed) {
        break;
      }
    }

    // The loop went through every call of the save
    expect(count - 1).toBeGreaterThanOrEqual(8);
    expect(refused).toBeGreaterThanOrEqual(7);
  });
});

describe('the sheet of a reversal lies there, the rest does not', () => {
  it.each<[string, readonly string[], string]>([
    ['the contracts are never written', NONE.both, CONTRACTS_PATH_X],
    ['project.json is never written', NONE.all, MANIFEST],
  ])('%s: "Don’t save" is open and lets out', async (_label, gone, file) => {
    const stage = await edited();

    await erase(stage, gone);
    stage.storage.break('writeText', file);
    stage.reverse();
    await stage.save();
    expect(stage.status()).toBe('error');
    expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
    await discardBy.leave(stage);
  });
});

it.each([
  ['x.json', NONE.x],
  ['project.json and x.json', NONE.pjx],
])(
  '"Start over" with %s erased: refused, nothing written; after a save it passes',
  async (_, gone) => {
    const stage = await createStage();

    await stage.world.put(CONTRACTS_PATH_X, '{ broken');
    await stage.open().contracts.enter();
    expect(stage.editor().contracts.kind).toBe('blocked');
    await erase(stage, gone);
    const before = await stage.world.snap();

    expect(await stage.open().contracts.startOver()).toBeNull();
    expect(await stage.world.snap()).toEqual(before);
    expect(await stage.copies()).toEqual([]);
    stage.move(40);
    await stage.save();
    const node = await stage.nodeOnDisk();

    expect({ status: stage.status(), x: node.x }).toEqual({ status: 'saved', x: 40 });
    expect(await stage.world.get(CONTRACTS_PATH_X)).toBe('{ broken');
    const done = await stage.open().contracts.startOver();

    expect(done?.copy).toMatch(/\.bak\.json$/);
    expect((await jsonAt(stage, CONTRACTS_PATH_X)).edges).toEqual({});
    const copies = await stage.copies();

    expect(copies).toHaveLength(1);
    expect(await stage.world.get(`schemas/${copies[0]}`)).toBe('{ broken');
  },
);

it('an edited sheet is not written unasked by a rename of Z', async () => {
  const stage = await edited();

  stage.move(40);
  await erase(stage, NONE.all);
  await stage.session.rename(SCHEMA_Z.id, 'New');
  expect(await stage.world.has(SCHEMA_X.file)).toBe(false);
  expect(stage.status()).not.toBe('saved');
  expect(stage.editor().schema.layout.nodes.n_1!.x).toBe(40);
  await stage.save();
  await expectSavedWhole(stage);
  expect((await stage.nodeOnDisk()).x).toBe(40);
});

it.each<[string, (stage: Stage) => Promise<unknown>]>([
  ['renames Z', (stage) => stage.session.rename(SCHEMA_Z.id, 'New')],
  ['deletes Z', (stage) => stage.session.remove(SCHEMA_Z.id)],
])('project.json and both files erased, the person %s: X is whole', async (_label, act) => {
  const stage = await edited();

  await erase(stage, NONE.all);
  expect(await act(stage)).toEqual({ ok: true });
  await expectSavedWhole(stage);
  await expectOpensAnew(stage);
});

it('X moves in the middle of a write of the contracts, no sheet there: the pair lies there', async () => {
  const stage = await edited();

  stage.retitle('f');
  stage.afterWrite(() =>
    stage.world.edit((all) =>
      all.map((entry) =>
        entry.id === SCHEMA_X.id ? { ...entry, file: 'schemas/new.json' } : entry,
      ),
    ),
  );
  await stage.save();
  await expectSavedWhole(stage, 'schemas/new.json');
  expect((await jsonAt(stage, 'schemas/new.contracts.json')).edges.e_1[0]).toMatchObject({
    title: 'f',
  });
  await expectOpensAnew(stage);
});

describe('project.json alone is erased and another schema is touched: nothing beside it is written', () => {
  const TOUCH: Record<string, (stage: Stage) => Promise<unknown>> = {
    rename: (stage) => stage.session.rename(SCHEMA_Z.id, 'New'),
    remove: (stage) => stage.session.remove(SCHEMA_Z.id),
  };
  const HANDS = ['nothing', 'field', 'sheet', 'reversal'] as const;

  it.each(
    Object.keys(TOUCH).flatMap((touch) =>
      HANDS.flatMap((hand) => [true, false].map((autosave) => [touch, hand, autosave] as const)),
    ),
  )('%s of Z, edited: %s, autosave %s', async (touch, hand, autosave) => {
    const stage = await edited({ autosave });
    const notices: unknown[] = [];

    stage.session.subscribe(() => {
      const { notice } = stage.session.getSnapshot();

      if (notice !== null) {
        notices.push(notice);
      }
    });

    const before = [await stage.world.get(SCHEMA_X.file), await stage.world.get(CONTRACTS_PATH_X)];

    if (hand !== 'nothing') {
      EDITS[hand]!(stage);
    }

    await stage.world.remove(MANIFEST);
    expect(await TOUCH[touch]!(stage)).toEqual({ ok: true });

    if (autosave || hand === 'nothing') {
      await waitUntil(() => expect(stage.status()).toBe('saved'));
      await expectSavedWhole(stage);
    } else {
      // The edit waits for the person: neither file is written unasked
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(stage.status()).not.toBe('saved');
      expect([
        await stage.world.get(SCHEMA_X.file),
        await stage.world.get(CONTRACTS_PATH_X),
      ]).toEqual(before);
      expect(allWrites(stage).filter((write) => write.includes('schemas/x'))).toEqual([]);
    }

    const mine = allWrites(stage).filter((write) => write.includes('schemas/x'));
    const due = {
      nothing: [],
      field: [CONTRACTS_PATH_X],
      sheet: [SCHEMA_X.file],
      reversal: [CONTRACTS_PATH_X, SCHEMA_X.file],
    }[hand];

    expect(mine).toEqual(autosave ? due.map((file) => `writeText ${file}`) : []);
    expect(await stage.copies()).toEqual([]);
    expect(notices).toEqual([]);
    expect((await stage.world.places()).map(([id]) => id)).toContain(SCHEMA_X.id);
    await stage.save();
    await expectSavedWhole(stage);
  });

  it('a new schema is refused, as before: X and its files are left alone', async () => {
    const stage = await edited();

    await stage.world.remove(MANIFEST);
    const before = await stage.world.snap();

    expect(await stage.session.create('new')).not.toEqual({ ok: true });
    expect(await stage.world.snap()).toEqual(before);
    expect(stage.open().schemaId).toBe(SCHEMA_X.id);
    stage.retitle('f');
    await stage.save();
    await expectSavedWhole(stage);
  });
});

describe('a schema without contracts', () => {
  it.each([
    ['the view was opened', true],
    ['the view was not opened', false],
  ])('%s: the sheet is put back, no contracts file is made', async (_label, isViewOpened) => {
    const stage = await createStage();
    const bare = JSON.parse(await stage.world.get(SCHEMA_X.file)) as {
      edges: { contractCount?: number }[];
    };

    for (const edge of bare.edges) {
      delete edge.contractCount;
    }

    await stage.world.put(SCHEMA_X.file, toJsonText(bare));
    await stage.world.remove(CONTRACTS_PATH_X);
    stage.session.select(SCHEMA_Z.id);
    await waitUntil(() => expect(stage.open().schemaId).toBe(SCHEMA_Z.id));
    stage.session.select(SCHEMA_X.id);
    await waitUntil(() => expect(stage.open().schemaId).toBe(SCHEMA_X.id));

    if (isViewOpened) {
      await stage.open().contracts.enter();
      expect(docOf(stage)?.edges).toEqual({});
    }

    await stage.world.remove(SCHEMA_X.file);
    stage.move(40);
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect((await stage.nodeOnDisk()).x).toBe(40);
    expect(await stage.world.names()).toEqual(
      ['x.json', ...OF_SCHEMA_Z.map((name) => name.slice(8))].sort(),
    );
  });
});
