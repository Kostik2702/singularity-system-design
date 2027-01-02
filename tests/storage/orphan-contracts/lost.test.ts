// @vitest-environment node
// The entry of A is gone from project.json while another window has A in memory: the contracts of another schema in
// place of the sheet of A do not bring the entry back, and every other file is judged as before.
import { describe, expect, it } from 'vitest';
import { isNamedByOwnId } from '@/storage/projects/contracts/sweep';
import { contracts, whole } from '@tests/storage/foreign-file/support';
import { contractsOf, ok, toJsonText, textAt } from '@tests/storage/stale-project/support';
import type { Window } from '@tests/storage/stale-project/support';
import { OWNERLESS, UNREADABLE, keys } from './contents';
import {
  MANIFEST,
  ORPHAN,
  SCHEMA_A,
  SCHEMA_B,
  SCHEMA_D,
  SCHEMA_E,
  SHEET,
  copies,
  deleteElsewhere,
  dropEntry,
  openOver,
} from './window';
import type { Shop } from './window';

interface Answer {
  ok: boolean;
  gone?: readonly string[];
  restored?: readonly string[];
}

type Act = (one: Window, turn: number) => Promise<Answer>;

const ACTS = {
  save: (one, turn) => one.save(SCHEMA_B.id, `edit ${turn}`),
  rename: (one, turn) => one.rename(SCHEMA_B.id, `Name ${turn}`),
  create: (one, turn) => one.create(`Fresh ${turn}`),
  drop: (one, turn) => one.drop(turn === 1 ? SCHEMA_D.id : SCHEMA_E.id),
  saveContracts: (one, turn) => one.contracts(SCHEMA_B.id, `/turn/${turn}`),
} satisfies Record<string, Act>;

const LISTED = contracts(SCHEMA_B.id);

function byHand({ world }: Shop): Promise<void> {
  return dropEntry(world);
}

interface LostCase {
  content: string;
  lose: (shop: Shop) => Promise<void>;
  act: Act;
}

describe('the second window does not bring the entry back, twice in a row', () => {
  it.each<[string, LostCase]>([
    ['deleted, a save', { content: ORPHAN, lose: deleteElsewhere, act: ACTS.save }],
    ['deleted, a renaming', { content: ORPHAN, lose: deleteElsewhere, act: ACTS.rename }],
    ['deleted, a creation', { content: ORPHAN, lose: deleteElsewhere, act: ACTS.create }],
    ['deleted, a deletion', { content: ORPHAN, lose: deleteElsewhere, act: ACTS.drop }],
    [
      'deleted, a save of contracts',
      { content: ORPHAN, lose: deleteElsewhere, act: ACTS.saveContracts },
    ],
    ['deleted, contracts of B, a save', { content: LISTED, lose: deleteElsewhere, act: ACTS.save }],
    ['removed by hand, a save', { content: ORPHAN, lose: byHand, act: ACTS.save }],
    [
      'removed by hand, contracts of B, a renaming',
      { content: LISTED, lose: byHand, act: ACTS.rename },
    ],
    [
      'removed by hand, a newer format, a save',
      {
        content: toJsonText({ ...contractsOf('sch_gone'), formatVersion: 99 }),
        lose: byHand,
        act: ACTS.save,
      },
    ],
    [
      'removed by hand, an empty id, a save',
      { content: toJsonText({ ...contractsOf('sch_gone'), id: '' }), lose: byHand, act: ACTS.save },
    ],
  ])('%s', async (_, { content, lose, act }) => {
    const shop = await openOver(content);
    const { world, one } = shop;

    await lose(shop);

    for (const turn of [1, 2]) {
      const answer = await act(one, turn);

      expect(answer).toMatchObject({ ok: true, gone: [SCHEMA_A.id] });
      expect(answer).not.toHaveProperty('restored');
      expect({
        entry: await world.fileOf(SCHEMA_A.id),
        lying: await textAt(world, SHEET),
        inMemory: one.fileOf(SCHEMA_A.id),
        copies: await copies(world),
      }).toEqual({ entry: undefined, lying: content, inMemory: 'schemas/a-2.json', copies: [] });
    }
  });
});

const OWN_NAME = 'schemas/a-sch-a.json';

interface JudgedCase {
  content: string | null;
  isBack: boolean;
  sheet?: string;
  isReadFailing?: boolean;
  isManifestErased?: boolean;
}

describe('any other file is judged as before', () => {
  const OWN_SHEET = whole(SCHEMA_A.id, SCHEMA_A.name);
  const OWN = contracts(SCHEMA_A.id);

  it.each<[string, JudgedCase]>([
    ['its sheet', { content: OWN_SHEET, isBack: true }],
    [
      'its sheet in a newer format',
      { content: whole(SCHEMA_A.id, SCHEMA_A.name, { formatVersion: 99 }), isBack: true },
    ],
    ['its id, the schemaId of another', { content: keys(SCHEMA_A.id, 'sch_gone'), isBack: true }],
    ['its contracts', { content: OWN, isBack: true }],
    ...OWNERLESS.map(([name, content]): [string, JudgedCase] => [
      name,
      { content: content as string, isBack: true },
    ]),
    ['an unreadable id', { content: keys(UNREADABLE, 'sch_gone'), isBack: true }],
    [
      'an unreadable schemaId, no id',
      { content: JSON.stringify({ schemaId: UNREADABLE }), isBack: true },
    ],
    ['a file whose read fails', { content: ORPHAN, isBack: true, isReadFailing: true }],
    ['no file', { content: null, isBack: false }],
    ['the sheet of B', { content: whole(SCHEMA_B.id, SCHEMA_B.name), isBack: false }],
    ['the id of another, its schemaId', { content: keys('sch_gone', SCHEMA_A.id), isBack: false }],
    ['its contracts, a name made of its id', { content: OWN, isBack: false, sheet: OWN_NAME }],
    ['its sheet, a name made of its id', { content: OWN_SHEET, isBack: true, sheet: OWN_NAME }],
    [
      'contracts of another, no project.json',
      { content: ORPHAN, isBack: true, isManifestErased: true },
    ],
  ])('%s', async (_, { content, isBack, sheet = SHEET, isReadFailing, isManifestErased }) => {
    const { world, one } = await openOver(content, sheet);

    expect(isNamedByOwnId({ id: SCHEMA_A.id, file: sheet })).toBe(sheet === OWN_NAME);
    await (isManifestErased ? world.remove(MANIFEST) : dropEntry(world));

    if (isReadFailing) {
      one.storage.break('readBytes', sheet);
    }

    const answer = await one.save(SCHEMA_B.id, 'edit');

    expect({
      isSaved: answer.ok,
      entry: await world.fileOf(SCHEMA_A.id),
      gone: answer.ok ? answer.gone : undefined,
    }).toEqual(
      isBack
        ? { isSaved: true, entry: sheet, gone: undefined }
        : { isSaved: true, entry: undefined, gone: [SCHEMA_A.id] },
    );
    expect(await world.has(sheet)).toBe(content !== null);

    if (content !== null) {
      expect(await textAt(world, sheet)).toBe(content);
    }
  });
});

it('the contracts come between the write of the sheet of A and the second look at project.json', async () => {
  const { world, one } = await openOver(whole(SCHEMA_A.id, SCHEMA_A.name));

  one.storage.before({ op: 'readText', ends: MANIFEST, nth: 2 }, async () => {
    await dropEntry(world);
    await world.put(SHEET, ORPHAN);
  });

  const answer = await one.save(SCHEMA_A.id, 'edit');

  ok(answer);
  expect(answer).toMatchObject({ isLost: true });
  expect({
    entry: await world.fileOf(SCHEMA_A.id),
    mark: await world.markIn(SCHEMA_A.id),
    lying: await textAt(world, SHEET),
  }).toEqual({ entry: 'schemas/a-2.json', mark: 'edit', lying: ORPHAN });
});
