// @vitest-environment node
// Which contracts file a deletion takes away: a `schemaId` that can be read and names another schema keeps the file.
// See docs/code/storage.md, "Contracts files".
import { afterEach, describe, expect, it } from 'vitest';
import { contractsOf, ok, schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import { backupCopies } from '@tests/storage/stale-project/observe';
import {
  SCHEMA_F,
  FILE_F,
  KINDS,
  SCHEMA_M,
  SCHEMA_O,
  PLACE,
  SHEET,
  cleanup,
  putBytes,
  shop,
  theirs,
} from './support';

afterEach(cleanup);

function newer(id: string) {
  return toJsonText({ ...contractsOf(id), formatVersion: 99 });
}

describe.each(KINDS)('%s', (kind) => {
  const holdings: [string, string | Uint8Array, boolean, string?][] = [
    ['the contracts of M', theirs(SCHEMA_M.id), false],
    ['the contracts of F, which is not in the project', FILE_F, true],
    ['the contracts of another schema of the project', theirs(SCHEMA_O.id), true],
    [
      '`schemaId` of F, `id` of M',
      toJsonText({ ...contractsOf(SCHEMA_F.id), id: SCHEMA_M.id }),
      true,
    ],
    ['the contracts of F of a newer format', newer(SCHEMA_F.id), true],
    ['the contracts of M of a newer format', newer(SCHEMA_M.id), false],
    ['the id of M and a space', toJsonText(contractsOf(`${SCHEMA_M.id} `)), true],
    ['`constructor`', toJsonText(contractsOf('constructor')), true],
    ['not JSON', '{oops', false],
    ['JSON without `schemaId`', '{"formatVersion":1,"edges":{}}', false],
    ['the contracts of F, the schema file is broken', FILE_F, true, '{oops'],
  ];

  it.each(
    holdings.map(
      ([name, content, isStaying, sheet]) => [name, { content, isStaying, sheet }] as const,
    ),
  )('the place holds %s', async (_, { content, isStaying, sheet }) => {
    const world = await shop(kind, [SCHEMA_M, SCHEMA_O]);

    await putBytes(world, PLACE, content);

    if (sheet !== undefined) {
      await world.put(SHEET, sheet);
    }

    const expected = await world.snap();

    delete expected[SHEET];

    if (!isStaying) {
      delete expected[PLACE];
    }

    const one = await world.open();

    ok(await one.drop(SCHEMA_M.id));
    expect(one.fileOf(SCHEMA_M.id)).toBeUndefined();
    expect(await world.places()).toEqual([[SCHEMA_O.id, SCHEMA_O.file]]);
    const after = await world.snap();

    expect({ ...after, 'project.json': '' }).toEqual({ ...expected, 'project.json': '' });
    expect(await backupCopies(world)).toEqual([]);
  });

  it('an ordinary schema goes with its contracts and nothing else', async () => {
    const world = await shop(kind, [SCHEMA_M, SCHEMA_O]);

    await putBytes(world, PLACE, theirs(SCHEMA_M.id));
    await putBytes(
      world,
      'schemas/billing.contracts.20261227T090000Z.bak.json',
      theirs(SCHEMA_M.id),
    );
    await putBytes(world, 'schemas/old.contracts.json', FILE_F);
    const expected = await world.snap();

    delete expected[SHEET];
    delete expected[PLACE];
    ok(await (await world.open()).drop(SCHEMA_M.id));
    const after = await world.snap();

    expect({ ...after, 'project.json': '' }).toEqual({ ...expected, 'project.json': '' });
  });
});

describe('every pair of `schemaId` and `id` in the contracts file', () => {
  const VALUES: Record<string, unknown> = {
    M: SCHEMA_M.id,
    O: SCHEMA_O.id,
    F: SCHEMA_F.id,
    none: undefined,
    empty: '',
    'U+FFFD': 'sch_\uFFFD',
    'a number': 7,
  };
  const names = Object.keys(VALUES);
  const pairs = names.flatMap((name) => names.map((other) => [name, other] as const));

  it.each(pairs)('schemaId %s, id %s', async (schemaId, id) => {
    const world = await shop('memory', [SCHEMA_M, SCHEMA_O]);

    await world.put(
      PLACE,
      JSON.stringify({ formatVersion: 1, schemaId: VALUES[schemaId], id: VALUES[id], edges: {} }),
    );
    ok(await (await world.open()).drop(SCHEMA_M.id));
    // A `schemaId` of another schema, or an `id` of a live one, keeps the file; so does an `id` of any other schema
    // when `schemaId` cannot be read; the rest is told by the file name
    const isOfAnother = ['F', 'O'].includes(schemaId) || id === 'O';
    const isStaying = isOfAnother || (id === 'F' && schemaId !== 'M');

    expect(await world.has(PLACE)).toBe(isStaying);
    expect(await world.has(SHEET)).toBe(false);
  });

  const owners = [
    ['of O, the contracts of F', SCHEMA_O.id, SCHEMA_F.id, true, true],
    ['of O, the contracts of M', SCHEMA_O.id, SCHEMA_M.id, true, false],
    ['of F, the contracts of F', SCHEMA_F.id, SCHEMA_F.id, true, true],
  ] as const;

  it.each(
    owners.map(
      ([name, inSheet, inPlace, isSheetStaying, isStaying]) =>
        [name, { inSheet, inPlace, isSheetStaying, isStaying }] as const,
    ),
  )('the schema file is %s', async (_, { inSheet, inPlace, isSheetStaying, isStaying }) => {
    const world = await shop('memory', [SCHEMA_M, SCHEMA_O]);

    await world.put(SHEET, toJsonText(schemaOf(inSheet, 'x')));
    await world.put(PLACE, toJsonText(contractsOf(inPlace)));
    ok(await (await world.open()).drop(SCHEMA_M.id));
    expect([await world.has(SHEET), await world.has(PLACE)]).toEqual([isSheetStaying, isStaying]);
  });
});
