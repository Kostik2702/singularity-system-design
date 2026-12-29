// @vitest-environment node
// SSD-804 (tester): S-12, S-13: which contracts file a deletion takes away. Every pair of `schemaId` and `id` in the
// contracts file is typed out against the rule of FR-4: a `schemaId` that can be read and names another schema keeps
// the file; what else decides is as it was before the ticket.
import { afterEach, describe, expect, it } from 'vitest';
import { contractsOf, ok, schemaOf, text } from '@tests/storage/stale-project/support';
import {
  F,
  FILE_F,
  KINDS,
  M,
  O,
  PLACE,
  SHEET,
  cleanup,
  copyNames,
  putBytes,
  shop,
  theirs,
} from './support';

afterEach(cleanup);
const newer = (id: string) => text({ ...contractsOf(id), formatVersion: 99 });

describe.each(KINDS)('%s', (kind) => {
  it.each<[string, string | Uint8Array, boolean, string?]>([
    ['the contracts of M', theirs(M.id), false],
    ['the contracts of F, which is not in the project', FILE_F, true],
    ['the contracts of another schema of the project', theirs(O.id), true],
    ['`schemaId` of F, `id` of M', text({ ...contractsOf(F.id), id: M.id }), true],
    ['the contracts of F of a newer format', newer(F.id), true],
    ['the contracts of M of a newer format', newer(M.id), false],
    ['the id of M and a space', text(contractsOf(`${M.id} `)), true],
    ['`constructor`', text(contractsOf('constructor')), true],
    ['not JSON', '{oops', false],
    ['JSON without `schemaId`', '{"formatVersion":1,"edges":{}}', false],
    ['the contracts of F, the schema file is broken', FILE_F, true, '{oops'],
  ])('S-12 the place holds %s', async (_l, content, stays, sheet) => {
    const w = await shop(kind, [M, O]);

    await putBytes(w, PLACE, content);

    if (sheet !== undefined) {
      await w.put(SHEET, sheet);
    }

    const expected = await w.snap();

    delete expected[SHEET];

    if (!stays) {
      delete expected[PLACE];
    }

    const one = await w.open();

    ok(await one.drop(M.id));
    expect(one.fileOf(M.id)).toBeUndefined();
    expect(await w.places()).toEqual([[O.id, O.file]]);
    const after = await w.snap();

    expect({ ...after, 'project.json': '' }).toEqual({ ...expected, 'project.json': '' });
    expect(await copyNames(w)).toEqual([]);
  });

  it('S-13 an ordinary schema goes with its contracts and nothing else', async () => {
    const w = await shop(kind, [M, O]);

    await putBytes(w, PLACE, theirs(M.id));
    await putBytes(w, 'schemas/billing.contracts.20261227T090000Z.bak.json', theirs(M.id));
    await putBytes(w, 'schemas/old.contracts.json', FILE_F);
    const expected = await w.snap();

    delete expected[SHEET];
    delete expected[PLACE];
    ok(await (await w.open()).drop(M.id));
    const after = await w.snap();

    expect({ ...after, 'project.json': '' }).toEqual({ ...expected, 'project.json': '' });
  });
});

describe('every pair of `schemaId` and `id` in the contracts file', () => {
  const VALUES: Record<string, unknown> = {
    M: M.id,
    O: O.id,
    F: F.id,
    none: undefined,
    empty: '',
    'U+FFFD': 'sch_\uFFFD',
    'a number': 7,
  };
  const names = Object.keys(VALUES);
  const pairs = names.flatMap((s) => names.map((i) => [s, i] as const));

  it.each(pairs)('schemaId %s, id %s', async (schemaId, id) => {
    const w = await shop('memory', [M, O]);

    await w.put(
      PLACE,
      JSON.stringify({ formatVersion: 1, schemaId: VALUES[schemaId], id: VALUES[id], edges: {} }),
    );
    ok(await (await w.open()).drop(M.id));
    // FR-4 for F and O; by the id of a live schema as before (decision of the lead); the rest is named by the file name
    const stays = schemaId === 'F' || schemaId === 'O' || id === 'O';

    expect(await w.has(PLACE)).toBe(stays);
    expect(await w.has(SHEET)).toBe(false);
  });

  it.each([
    ['of O, the contracts of F', O.id, F.id, true, true],
    ['of O, the contracts of M', O.id, M.id, true, false],
    ['of F, the contracts of F', F.id, F.id, false, true],
  ])('the schema file is %s', async (_l, inSheet, inPlace, sheetStays, stays) => {
    const w = await shop('memory', [M, O]);

    await w.put(SHEET, text(schemaOf(inSheet, 'x')));
    await w.put(PLACE, text(contractsOf(inPlace)));
    ok(await (await w.open()).drop(M.id));
    expect([await w.has(SHEET), await w.has(PLACE)]).toEqual([sheetStays, stays]);
  });
});
