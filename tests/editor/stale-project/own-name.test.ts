// @vitest-environment node
// SSD-877 (tester), scenarios S-1, S-6 to S-10 and S-17 to S-19: Y took the file of X, and no free name could be looked
// for. One save puts X with its contracts under the name of its id; the files of others stay byte for byte.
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
import { edited, until } from './stage';
import type { Stage } from './stage';
import { MANIFEST, OF_Z, allWrites, docOf } from './move';
import {
  MARKS,
  OWN,
  OWN_C,
  THIRD,
  THIRD_C,
  failOnce,
  fileInWindow,
  filesOfY,
  isWhole,
  liesWhole,
  mishap,
  opensAnew,
} from './whole';

const NEXT = 'schemas/x-sch-x-2.json';
const NEXT_C = 'schemas/x-sch-x-2.contracts.json';
const TWO = 'schemas/x-2.json';

describe('S-1 one save puts the lost schema with its contracts', () => {
  it.each<[string, boolean, (stage: Stage) => unknown, (stage: Stage) => Promise<unknown>]>([
    ['a field, "Save"', false, (stage) => stage.retitle('f'), (stage) => stage.save()],
    ['a reversal, "Save"', false, (stage) => stage.reverse(), (stage) => stage.save()],
    ['a sheet, "Save"', false, (stage) => stage.move(40), (stage) => stage.save()],
    [
      'a field, the autosave',
      true,
      (stage) => stage.retitle('f'),
      (stage) => until(() => expect(stage.status()).toBe('saved')),
    ],
  ])('%s', async (_label, autosave, edit, save) => {
    const { s, yours } = await mishap({ autosave });

    edit(s);
    expect(s.status()).not.toBe('saved');
    await save(s);
    await isWhole(s, OWN);
    expect(await filesOfY(s)).toEqual(yours);
    await opensAnew(s);
  });

  it('the folder is read: the name is x-2.json, as before', async () => {
    const { s, yours } = await mishap({ trouble: 'none' });

    s.retitle('f');
    await s.save();
    await isWhole(s, TWO);
    expect(await filesOfY(s)).toEqual(yours);
  });
});

it.each<[string, Record<string, string>]>([
  ['the x-sch-x.json of a third schema', { [OWN]: THIRD }],
  ['x-sch-x.json with merge marks', { [OWN]: MARKS }],
  ['only the x-sch-x.contracts.json of a third schema', { [OWN_C]: THIRD_C }],
])('S-6 there lies %s: X goes under the next name', async (_label, lying) => {
  const { s } = await mishap({ lying });
  const ours = [NEXT, NEXT_C, MANIFEST];
  const before = without(await s.w.snap(), ...ours);

  s.retitle('f');
  await s.save();
  await isWhole(s, NEXT);
  expect(without(await s.w.snap(), ...ours)).toEqual(before);
  await opensAnew(s);
});

it.each<[string, string, boolean]>([
  ['of a third schema, never read', THIRD, true],
  [
    'of X itself, of a newer version',
    toJsonText({ ...schemaOf(SCHEMA_X.id, 'x'), formatVersion: 99 }),
    false,
  ],
])('S-7 x-2.json is %s, the trouble stays', async (_label, content, broken) => {
  const stage = await edited();

  await namesake(stage.w);
  await stage.w.put(TWO, content);

  if (broken) {
    stage.st.break('readBytes', TWO);
  }

  const yours = await filesOfY(stage);

  await stage.session.rename(SCHEMA_Z.id, 'New');
  stage.retitle('f');
  await stage.save();
  await isWhole(stage, OWN);
  expect(await stage.w.get(TWO)).toBe(content);
  expect(await filesOfY(stage)).toEqual(yours);
});

it('S-8 the folder is not read for several writes: the name does not grow, the save passes', async () => {
  const { s, yours } = await mishap({ trouble: 'forever' });

  for (const name of ['Two', 'Three']) {
    await s.session.rename(SCHEMA_Z.id, name);
    expect(fileInWindow(s)).toBe(OWN);
    expect(await s.w.fileOf(SCHEMA_X.id)).toBeUndefined();
  }

  s.retitle('f');
  await s.save();
  await isWhole(s, OWN);
  expect(await filesOfY(s)).toEqual(yours);
  await opensAnew(s);
});

it('S-9 X is brought back from outside under another name: the save goes there', async () => {
  const { s, yours } = await mishap();

  await s.w.put('schemas/x-9.json', toJsonText(s.editor().schema));
  await s.w.put('schemas/x-9.contracts.json', toJsonText(docOf(s)));
  await s.w.edit((all) => [...all, { id: SCHEMA_X.id, file: 'schemas/x-9.json', name: 'x' }]);
  s.retitle('f');
  await s.save();
  await isWhole(s, 'schemas/x-9.json');
  expect([await s.w.has(OWN), await s.w.has(OWN_C)]).toEqual([false, false]);
  expect(await filesOfY(s)).toEqual(yours);
});

it('S-10 project.json is erased while X is lost: the next rename makes a project that opens', async () => {
  const { s, yours } = await mishap();

  // the window learnt of Y by the rename
  await s.w.remove(MANIFEST);
  expect(await s.session.rename(SCHEMA_Z.id, 'Newer')).toEqual({ ok: true });
  await isWhole(s, OWN);
  const files = (await s.w.places()).map(([, file]) => file.toLowerCase());

  expect(files).toHaveLength(3);
  expect(new Set(files).size).toBe(3);
  expect(await filesOfY(s)).toEqual(yours);
  await opensAnew(s);
  await s.w.healthy();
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
    const { s } = await mishap({ loaded: false });
    const before = await s.w.snap();
    const from = s.st.log.length;
    const said = JSON.stringify(await act(s));

    expect(said).toMatch(/"missing"|"not_found"/);
    expect(said).toContain('x-sch-x.contracts.json');
    expect(said).not.toContain('/y');
    expect(said).not.toContain('schemas/x.contracts.json');
    expect(allWrites(s, from)).toEqual([]);
    expect(await s.w.snap()).toEqual(before);
  });
});

it('S-18 the file under the name of the id is not read at the save: refused, the next save passes', async () => {
  const { s, yours } = await mishap({ lying: { [OWN]: THIRD } });
  const before = await s.w.snap();

  s.retitle('f');
  s.st.break('readBytes', OWN);
  await s.save();
  expect(s.status()).toBe('error');
  expect(s.error()?.code).toBe('io');
  expect(await s.w.snap()).toEqual(before);
  expect(docOf(s)!.edges.e_1![0]).toMatchObject({ title: 'f' });
  s.st.mend();
  await s.save();
  await isWhole(s, NEXT);
  expect(await s.w.get(OWN)).toBe(THIRD);
  expect(await filesOfY(s)).toEqual(yours);
});

const HANDS: [string, (stage: Stage) => unknown][] = [
  ['a field', (stage) => stage.retitle('f')],
  ['a reversal', (stage) => stage.reverse()],
  ['the sheet', (stage) => stage.move(40)],
];

it.each(HANDS)(
  'S-19 the file under the name of the id is not read, %s: no entry without a file, one save puts both',
  async (_l, edit) => {
    const { s, yours } = await mishap();

    failOnce(s, 'readBytes', OWN);
    await s.session.rename(SCHEMA_Z.id, 'Newer');
    // nobody knows what lies there: the entry waits in the window, under the same name
    expect(await s.w.fileOf(SCHEMA_X.id)).toBeUndefined();
    expect(fileInWindow(s)).toBe(OWN);
    edit(s);
    await s.save();
    await isWhole(s, OWN);
    expect(await filesOfY(s)).toEqual(yours);
    await opensAnew(s);
  },
);

it.each(HANDS)(
  'S-19 another program put the entry in project.json before the file: %s, one save puts both',
  async (_l, edit) => {
    const { s, yours } = await mishap();

    await s.w.edit((all) => [...all, { id: SCHEMA_X.id, file: OWN, name: 'x' }]);
    edit(s);
    await s.save();
    await isWhole(s, OWN);
    expect(await filesOfY(s)).toEqual(yours);
    await opensAnew(s);
  },
);

describe('AC-10 a file of another, or of nobody known, lies under the name of the id', () => {
  const LYING: [string, Record<string, string>][] = [
    ['a third schema', { [OWN]: THIRD, [OWN_C]: THIRD_C }],
    ['merge marks', { [OWN]: MARKS, [OWN_C]: MARKS }],
  ];

  it.each(LYING)('%s, project.json is erased, X is deleted: both files stay', async (_l, lying) => {
    const { s } = await mishap({ lying });

    await s.w.remove(MANIFEST);
    expect(await s.session.remove(SCHEMA_X.id)).toEqual({ ok: true });
    expect(part(await s.w.snap(), [OWN, OWN_C])).toEqual(lying);
    expect((await s.w.places()).map(([id]) => id)).not.toContain(SCHEMA_X.id);
  });

  it.each(
    LYING.flatMap(([label, lying]) =>
      HANDS.map(([hand, edit]) => [label, hand, lying, edit] as const),
    ),
  )(
    '%s, Z is renamed once more, then %s of X is saved: the next name, X opens',
    async (_l, _h, lying, edit) => {
      const { s, yours } = await mishap({ lying });

      expect(await s.session.rename(SCHEMA_Z.id, 'Newer')).toEqual({ ok: true });
      expect(await s.w.fileOf(SCHEMA_X.id)).toBeUndefined();
      expect(fileInWindow(s)).toBe(NEXT);
      edit(s);
      await s.save();
      await isWhole(s, NEXT);
      expect(part(await s.w.snap(), [OWN, OWN_C])).toEqual(lying);
      expect(await filesOfY(s)).toEqual(yours);
      await opensAnew(s);
    },
  );

  it.each(LYING)(
    '%s, neither the folder nor the file is read by the next write: nothing is taken',
    async (_l, lying) => {
      const { s, yours } = await mishap({ lying });

      s.st.break('list', 'schemas');
      s.st.break('readBytes', OWN);
      expect(await s.session.rename(SCHEMA_Z.id, 'Newer')).toEqual({ ok: true });
      expect(await s.w.fileOf(SCHEMA_X.id)).toBeUndefined();
      expect(fileInWindow(s)).toBe(OWN);
      s.retitle('f');
      await s.save();
      expect(s.status()).toBe('error');
      expect(part(await s.w.snap(), [OWN, OWN_C])).toEqual(lying);
      s.st.mend();
      await s.save();
      await isWhole(s, NEXT);
      expect(part(await s.w.snap(), [OWN, OWN_C])).toEqual(lying);
      expect(await filesOfY(s)).toEqual(yours);
      await opensAnew(s);
    },
  );
});

it('the ordinary loss, both ways to save, leaves Z alone', async () => {
  const { s } = await mishap();
  const ofZ = await s.w.get(OF_Z[1]);

  s.reverse();
  s.move(12);
  await s.save();
  await liesWhole(s, OWN);
  expect(await s.w.get(OF_Z[1])).toBe(ofZ);
});
