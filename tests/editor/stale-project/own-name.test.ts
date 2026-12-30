// @vitest-environment node
// Y took the file of X, and no free name could be looked for. One save puts X with its contracts under the name of its
// id; the files of others stay byte for byte.
import { describe, expect, it } from 'vitest';
import {
  SCHEMA_X,
  SCHEMA_Z,
  namesake,
  part,
  schemaOf,
  toJsonText,
  without,
} from '@tests/storage/stale-project/support';
import { edited, waitUntil } from './stage';
import type { Stage } from './stage';
import { MANIFEST, OF_SCHEMA_Z, allWrites, docOf } from './move';
import {
  MARKS,
  OWN,
  OWN_CONTRACTS_PATH,
  THIRD,
  THIRD_CONTRACTS,
  failOnce,
  fileInWindow,
  filesOfY,
  expectSavedWhole,
  expectWholeOnDisk,
  mishap,
  expectOpensAnew,
} from './whole';

const NEXT = 'schemas/x-sch-x-2.json';
const NEXT_CONTRACTS_PATH = 'schemas/x-sch-x-2.contracts.json';
const TWO = 'schemas/x-2.json';

interface Saving {
  isAutosaveOn: boolean;
  edit: (stage: Stage) => unknown;
  save: (stage: Stage) => Promise<unknown>;
}

describe('S-1 one save puts the lost schema with its contracts', () => {
  it.each<[string, Saving]>([
    [
      'a field, "Save"',
      { isAutosaveOn: false, edit: (stage) => stage.retitle('f'), save: (stage) => stage.save() },
    ],
    [
      'a reversal, "Save"',
      { isAutosaveOn: false, edit: (stage) => stage.reverse(), save: (stage) => stage.save() },
    ],
    [
      'a sheet, "Save"',
      { isAutosaveOn: false, edit: (stage) => stage.move(40), save: (stage) => stage.save() },
    ],
    [
      'a field, the autosave',
      {
        isAutosaveOn: true,
        edit: (stage) => stage.retitle('f'),
        save: (stage) => waitUntil(() => expect(stage.status()).toBe('saved')),
      },
    ],
  ])('%s', async (_label, { isAutosaveOn, edit, save }) => {
    const { stage, yours } = await mishap({ autosave: isAutosaveOn });

    edit(stage);
    expect(stage.status()).not.toBe('saved');
    await save(stage);
    await expectSavedWhole(stage, OWN);
    expect(await filesOfY(stage)).toEqual(yours);
    await expectOpensAnew(stage);
  });

  it('the folder is read: the name is x-2.json, as before', async () => {
    const { stage, yours } = await mishap({ trouble: 'none' });

    stage.retitle('f');
    await stage.save();
    await expectSavedWhole(stage, TWO);
    expect(await filesOfY(stage)).toEqual(yours);
  });
});

it.each<[string, Record<string, string>]>([
  ['the x-sch-x.json of a third schema', { [OWN]: THIRD }],
  ['x-sch-x.json with merge marks', { [OWN]: MARKS }],
  ['only the x-sch-x.contracts.json of a third schema', { [OWN_CONTRACTS_PATH]: THIRD_CONTRACTS }],
])('S-6 there lies %s: X goes under the next name', async (_label, lying) => {
  const { stage } = await mishap({ lying });
  const ours = [NEXT, NEXT_CONTRACTS_PATH, MANIFEST];
  const before = without(await stage.world.snap(), ...ours);

  stage.retitle('f');
  await stage.save();
  await expectSavedWhole(stage, NEXT);
  expect(without(await stage.world.snap(), ...ours)).toEqual(before);
  await expectOpensAnew(stage);
});

it.each<[string, string, boolean]>([
  ['of a third schema, never read', THIRD, true],
  [
    'of X itself, of a newer version',
    toJsonText({ ...schemaOf(SCHEMA_X.id, 'x'), formatVersion: 99 }),
    false,
  ],
])('S-7 x-2.json is %s, the trouble stays', async (_label, content, isBroken) => {
  const stage = await edited();

  await namesake(stage.world);
  await stage.world.put(TWO, content);

  if (isBroken) {
    stage.storage.break('readBytes', TWO);
  }

  const yours = await filesOfY(stage);

  await stage.session.rename(SCHEMA_Z.id, 'New');
  stage.retitle('f');
  await stage.save();
  await expectSavedWhole(stage, OWN);
  expect(await stage.world.get(TWO)).toBe(content);
  expect(await filesOfY(stage)).toEqual(yours);
});

it('S-8 the folder is not read for several writes: the name does not grow, the save passes', async () => {
  const { stage, yours } = await mishap({ trouble: 'forever' });

  for (const name of ['Two', 'Three']) {
    await stage.session.rename(SCHEMA_Z.id, name);
    expect(fileInWindow(stage)).toBe(OWN);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();
  }

  stage.retitle('f');
  await stage.save();
  await expectSavedWhole(stage, OWN);
  expect(await filesOfY(stage)).toEqual(yours);
  await expectOpensAnew(stage);
});

it('S-9 X is brought back from outside under another name: the save goes there', async () => {
  const { stage, yours } = await mishap();

  await stage.world.put('schemas/x-9.json', toJsonText(stage.editor().schema));
  await stage.world.put('schemas/x-9.contracts.json', toJsonText(docOf(stage)));
  await stage.world.edit((all) => [
    ...all,
    { id: SCHEMA_X.id, file: 'schemas/x-9.json', name: 'x' },
  ]);
  stage.retitle('f');
  await stage.save();
  await expectSavedWhole(stage, 'schemas/x-9.json');
  expect([await stage.world.has(OWN), await stage.world.has(OWN_CONTRACTS_PATH)]).toEqual([
    false,
    false,
  ]);
  expect(await filesOfY(stage)).toEqual(yours);
});

it('S-10 project.json is erased while X is lost: the next rename makes a project that opens', async () => {
  const { stage, yours } = await mishap();

  // The window learnt of Y by the rename
  await stage.world.remove(MANIFEST);
  expect(await stage.session.rename(SCHEMA_Z.id, 'Newer')).toEqual({ ok: true });
  await expectSavedWhole(stage, OWN);
  const files = (await stage.world.places()).map(([, file]) => file.toLowerCase());

  expect(files).toHaveLength(3);
  expect(new Set(files).size).toBe(3);
  expect(await filesOfY(stage)).toEqual(yours);
  await expectOpensAnew(stage);
  await stage.world.healthy();
});

describe('S-17 the contracts were never loaded: the window speaks of X, not of Y', () => {
  it.each<[string, (stage: Stage) => Promise<unknown>]>([
    [
      'the view is entered',
      async (stage) => {
        await stage.open().contracts.enter();

        return stage.editor().contracts;
      },
    ],
    ['an export with contracts', (stage) => stage.open().contracts.readForExport()],
  ])('%s', async (_label, act) => {
    const { stage } = await mishap({ isLoaded: false });
    const before = await stage.world.snap();
    const from = stage.storage.log.length;
    const said = JSON.stringify(await act(stage));

    expect(said).toMatch(/"missing"|"not_found"/);
    expect(said).toContain('x-sch-x.contracts.json');
    expect(said).not.toContain('/y');
    expect(said).not.toContain('schemas/x.contracts.json');
    expect(allWrites(stage, from)).toEqual([]);
    expect(await stage.world.snap()).toEqual(before);
  });
});

it('S-18 the file under the name of the id is not read at the save: refused, the next save passes', async () => {
  const { stage, yours } = await mishap({ lying: { [OWN]: THIRD } });
  const before = await stage.world.snap();

  stage.retitle('f');
  stage.storage.break('readBytes', OWN);
  await stage.save();
  expect(stage.status()).toBe('error');
  expect(stage.error()?.code).toBe('io');
  expect(await stage.world.snap()).toEqual(before);
  expect(docOf(stage)!.edges.e_1![0]).toMatchObject({ title: 'f' });
  stage.storage.mend();
  await stage.save();
  await expectSavedWhole(stage, NEXT);
  expect(await stage.world.get(OWN)).toBe(THIRD);
  expect(await filesOfY(stage)).toEqual(yours);
});

const HANDS: [string, (stage: Stage) => unknown][] = [
  ['a field', (stage) => stage.retitle('f')],
  ['a reversal', (stage) => stage.reverse()],
  ['the sheet', (stage) => stage.move(40)],
];

it.each(HANDS)(
  'S-19 the file under the name of the id is not read, %s: no entry without a file, one save puts both',
  async (_, edit) => {
    const { stage, yours } = await mishap();

    failOnce(stage, 'readBytes', OWN);
    await stage.session.rename(SCHEMA_Z.id, 'Newer');
    // Nobody knows what lies there: the entry waits in the window, under the same name
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();
    expect(fileInWindow(stage)).toBe(OWN);
    edit(stage);
    await stage.save();
    await expectSavedWhole(stage, OWN);
    expect(await filesOfY(stage)).toEqual(yours);
    await expectOpensAnew(stage);
  },
);

it.each(HANDS)(
  'S-19 another program put the entry in project.json before the file: %s, one save puts both',
  async (_, edit) => {
    const { stage, yours } = await mishap();

    await stage.world.edit((all) => [...all, { id: SCHEMA_X.id, file: OWN, name: 'x' }]);
    edit(stage);
    await stage.save();
    await expectSavedWhole(stage, OWN);
    expect(await filesOfY(stage)).toEqual(yours);
    await expectOpensAnew(stage);
  },
);

describe('AC-10 a file of another, or of nobody known, lies under the name of the id', () => {
  const LYING: [string, Record<string, string>][] = [
    ['a third schema', { [OWN]: THIRD, [OWN_CONTRACTS_PATH]: THIRD_CONTRACTS }],
    ['merge marks', { [OWN]: MARKS, [OWN_CONTRACTS_PATH]: MARKS }],
  ];

  it.each(LYING)('%s, project.json is erased, X is deleted: both files stay', async (_, lying) => {
    const { stage } = await mishap({ lying });

    await stage.world.remove(MANIFEST);
    expect(await stage.session.remove(SCHEMA_X.id)).toEqual({ ok: true });
    expect(part(await stage.world.snap(), [OWN, OWN_CONTRACTS_PATH])).toEqual(lying);
    expect((await stage.world.places()).map(([id]) => id)).not.toContain(SCHEMA_X.id);
  });

  it.each(
    LYING.flatMap(([label, lying]) =>
      HANDS.map(([hand, edit]) => [label, hand, { lying, edit }] as const),
    ),
  )(
    '%s, Z is renamed once more, then %s of X is saved: the next name, X opens',
    async (_label, _hand, { lying, edit }) => {
      const { stage, yours } = await mishap({ lying });

      expect(await stage.session.rename(SCHEMA_Z.id, 'Newer')).toEqual({ ok: true });
      expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();
      expect(fileInWindow(stage)).toBe(NEXT);
      edit(stage);
      await stage.save();
      await expectSavedWhole(stage, NEXT);
      expect(part(await stage.world.snap(), [OWN, OWN_CONTRACTS_PATH])).toEqual(lying);
      expect(await filesOfY(stage)).toEqual(yours);
      await expectOpensAnew(stage);
    },
  );

  it.each(LYING)(
    '%s, neither the folder nor the file is read by the next write: nothing is taken',
    async (_, lying) => {
      const { stage, yours } = await mishap({ lying });

      stage.storage.break('list', 'schemas');
      stage.storage.break('readBytes', OWN);
      expect(await stage.session.rename(SCHEMA_Z.id, 'Newer')).toEqual({ ok: true });
      expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();
      expect(fileInWindow(stage)).toBe(OWN);
      stage.retitle('f');
      await stage.save();
      expect(stage.status()).toBe('error');
      expect(part(await stage.world.snap(), [OWN, OWN_CONTRACTS_PATH])).toEqual(lying);
      stage.storage.mend();
      await stage.save();
      await expectSavedWhole(stage, NEXT);
      expect(part(await stage.world.snap(), [OWN, OWN_CONTRACTS_PATH])).toEqual(lying);
      expect(await filesOfY(stage)).toEqual(yours);
      await expectOpensAnew(stage);
    },
  );
});

it('the ordinary loss, both ways to save, leaves Z alone', async () => {
  const { stage } = await mishap();
  const ofSchemaZ = await stage.world.get(OF_SCHEMA_Z[1]);

  stage.reverse();
  stage.move(12);
  await stage.save();
  await expectWholeOnDisk(stage, OWN);
  expect(await stage.world.get(OF_SCHEMA_Z[1])).toBe(ofSchemaZ);
});
