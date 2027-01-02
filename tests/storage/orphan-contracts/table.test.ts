// @vitest-environment node
// Both tables of the requirement, row by row: what a deletion leaves under the name of the sheet and under the name of
// the contracts and which file it tells of, when the entry was there and when only what is of the schema itself may go.
import { describe, expect, it, vi } from 'vitest';
import {
  type Content,
  contractsOf,
  sheetOf,
} from '@tests/storage/contracts/delete-schema-owner/documents';
import { ORPHAN_CONTRACTS, ID_A, ID_THIRD, ID_Z, OWNERLESS, UNREADABLE, keys } from './contents';
import { type Deleted, type Deletion, type Fate, OWN_ONLY, runDeletion } from './support';

vi.hoisted(() => {
  const root = globalThis as { window?: unknown };

  root.window ??= globalThis;
});

const SHEET_A = sheetOf(ID_A);
const SHEET_B = sheetOf('sch_b');
const SHEET_Z = sheetOf(ID_Z);
const OWN_CONTRACTS = contractsOf(ID_A);
const OTHER_CONTRACTS = contractsOf('sch_b');

/** The one file the deletion tells of, and whether the schema in it is in the project; `nothing` by default. */
type Told = 'nothing' | 'sheet of B' | 'sheet of Z' | 'sheet of Z under the contracts name';

interface Row extends Pick<
  Deletion,
  'sheet' | 'contracts' | 'obstacle' | 'isContractsReadFailing'
> {
  ordinary: Fate;
  ownOnly: Fate;
  told?: Told;
}

const GOES = { ordinary: 'goes', ownOnly: 'goes' } as const;
const STAYS = { ordinary: 'stays', ownOnly: 'stays' } as const;
const GOES_BY_NAME = { ordinary: 'goes', ownOnly: 'stays' } as const;
const STAYS_BY_SCHEMA_ID = { ordinary: 'stays', ownOnly: 'goes' } as const;
/** The sheet of a schema of the project, and the one of a schema outside it: whatever the mode, both are told of. */
const LIVE_STAYS = { ...STAYS, told: 'sheet of B' } as const;
const OUTSIDER_STAYS = { ...STAYS, told: 'sheet of Z' } as const;
const OUTSIDER_BELOW_STAYS = { ...STAYS, told: 'sheet of Z under the contracts name' } as const;
const ABSENT = { ordinary: 'absent', ownOnly: 'absent' } as const;

/** The row once for each file that does not say whose it is. */
function ownerless(name: string, row: (content: Content) => Row): [string, Row][] {
  return OWNERLESS.map(([what, content]) => [`${what}, ${name}`, row(content)]);
}

const UNDER_SHEET_NAME: [string, Row][] = [
  ['sheet of A', { sheet: SHEET_A, contracts: OWN_CONTRACTS, ...GOES }],
  ['id of A, schemaId of Z', { sheet: keys(ID_A, ID_Z), contracts: OWN_CONTRACTS, ...GOES }],
  ['both keys of A', { sheet: keys(ID_A, ID_A), contracts: OWN_CONTRACTS, ...GOES }],
  [
    'id of A, unreadable schemaId',
    { sheet: keys(ID_A, UNREADABLE), contracts: OWN_CONTRACTS, ...GOES },
  ],
  [
    'id of A, schemaId of B',
    { sheet: keys(ID_A, 'sch_b'), contracts: OWN_CONTRACTS, ...STAYS_BY_SCHEMA_ID },
  ],
  ['contracts of A, no second file', { sheet: OWN_CONTRACTS, contracts: null, ...GOES_BY_NAME }],
  [
    'contracts of A, its sheet beside',
    { sheet: OWN_CONTRACTS, contracts: SHEET_A, ...GOES_BY_NAME },
  ],
  ['sheet of B', { sheet: SHEET_B, contracts: OWN_CONTRACTS, ...LIVE_STAYS }],
  [
    'id of B, schemaId of Z',
    { sheet: keys('sch_b', ID_Z), contracts: OWN_CONTRACTS, ...LIVE_STAYS },
  ],
  [
    'id of B, schemaId of A',
    { sheet: keys('sch_b', ID_A), contracts: OWN_CONTRACTS, ...LIVE_STAYS },
  ],
  ['contracts of B', { sheet: OTHER_CONTRACTS, contracts: OWN_CONTRACTS, ...STAYS }],
  [
    'id of Z, schemaId of B',
    { sheet: keys(ID_Z, 'sch_b'), contracts: OWN_CONTRACTS, ...OUTSIDER_STAYS },
  ],
  [
    'unreadable id, schemaId of B',
    { sheet: keys(UNREADABLE, 'sch_b'), contracts: OWN_CONTRACTS, ...STAYS },
  ],
  ['contracts of Z', { sheet: ORPHAN_CONTRACTS, contracts: OWN_CONTRACTS, ...STAYS }],
  ['sheet of Z', { sheet: SHEET_Z, contracts: OWN_CONTRACTS, ...OUTSIDER_STAYS }],
  ['both keys of Z', { sheet: keys(ID_Z, ID_Z), contracts: ORPHAN_CONTRACTS, ...OUTSIDER_STAYS }],
  [
    'id of Z, schemaId of a third',
    { sheet: keys(ID_Z, ID_THIRD), contracts: OWN_CONTRACTS, ...OUTSIDER_STAYS },
  ],
  [
    'id of Z, schemaId of A',
    { sheet: keys(ID_Z, ID_A), contracts: OWN_CONTRACTS, ...OUTSIDER_STAYS },
  ],
  [
    'unreadable id, schemaId of A',
    { sheet: keys(UNREADABLE, ID_A), contracts: OWN_CONTRACTS, ...GOES_BY_NAME },
  ],
  [
    'unreadable id, schemaId of Z',
    { sheet: keys(UNREADABLE, ID_Z), contracts: OWN_CONTRACTS, ...GOES_BY_NAME },
  ],
  ...ownerless('contracts of A beside', (sheet) => ({
    sheet,
    contracts: OWN_CONTRACTS,
    ...GOES_BY_NAME,
  })),
  ...ownerless('contracts of Z beside', (sheet) => ({
    sheet,
    contracts: ORPHAN_CONTRACTS,
    ...GOES_BY_NAME,
  })),
  ...ownerless('contracts of B beside', (sheet) => ({
    sheet,
    contracts: OTHER_CONTRACTS,
    ...STAYS,
  })),
  ...ownerless('id of B and schemaId of A beside', (sheet) => ({
    sheet,
    contracts: keys('sch_b', ID_A),
    ...STAYS,
  })),
  [
    'a sheet whose read fails',
    { sheet: SHEET_A, contracts: OWN_CONTRACTS, obstacle: 'the read fails', ...STAYS },
  ],
  [
    'a sheet of Z whose read fails',
    { sheet: SHEET_Z, contracts: OWN_CONTRACTS, obstacle: 'the read fails', ...STAYS },
  ],
  [
    'a sheet of Z, B has the name',
    { sheet: SHEET_Z, contracts: OWN_CONTRACTS, obstacle: 'B holds the path as A.json', ...STAYS },
  ],
  [
    'a sheet of Z, B has the file',
    {
      sheet: SHEET_Z,
      contracts: OWN_CONTRACTS,
      obstacle: 'B holds the same file by its id',
      ...STAYS,
    },
  ],
  [
    'a folder',
    { sheet: SHEET_A, contracts: OWN_CONTRACTS, obstacle: 'a folder with a file inside', ...STAYS },
  ],
  [
    'B has the name',
    { sheet: SHEET_A, contracts: OWN_CONTRACTS, obstacle: 'B holds the path as A.json', ...STAYS },
  ],
  [
    'B has the file',
    {
      sheet: SHEET_A,
      contracts: OWN_CONTRACTS,
      obstacle: 'B holds the same file by its id',
      ...STAYS,
    },
  ],
  ['no file', { sheet: null, contracts: OWN_CONTRACTS, ...ABSENT }],
];

const UNDER_CONTRACTS_NAME: [string, Row][] = [
  ['contracts of A, its sheet beside', { sheet: SHEET_A, contracts: OWN_CONTRACTS, ...GOES }],
  [
    'contracts of A, contracts of Z beside',
    { sheet: ORPHAN_CONTRACTS, contracts: OWN_CONTRACTS, ...GOES },
  ],
  ['schemaId of A, id of Z', { sheet: SHEET_A, contracts: keys(ID_Z, ID_A), ...GOES }],
  [
    'contracts of A, sheet of Z beside',
    { sheet: SHEET_Z, contracts: OWN_CONTRACTS, ...GOES, told: 'sheet of Z' },
  ],
  ['schemaId of B, id of Z', { sheet: SHEET_A, contracts: keys(ID_Z, 'sch_b'), ...STAYS }],
  [
    'schemaId of A, id of B',
    { sheet: SHEET_A, contracts: keys('sch_b', ID_A), ...STAYS_BY_SCHEMA_ID },
  ],
  ['contracts of B, sheet of A beside', { sheet: SHEET_A, contracts: OTHER_CONTRACTS, ...STAYS }],
  [
    'contracts of B, contracts of Z beside',
    { sheet: ORPHAN_CONTRACTS, contracts: OTHER_CONTRACTS, ...STAYS },
  ],
  ['contracts of Z, sheet of A beside', { sheet: SHEET_A, contracts: ORPHAN_CONTRACTS, ...STAYS }],
  ['contracts of Z twice', { sheet: ORPHAN_CONTRACTS, contracts: ORPHAN_CONTRACTS, ...STAYS }],
  ['schemaId of Z, id of A', { sheet: SHEET_A, contracts: keys(ID_A, ID_Z), ...STAYS }],
  [
    'unreadable schemaId, id of B',
    { sheet: SHEET_A, contracts: keys('sch_b', UNREADABLE), ...STAYS },
  ],
  ['sheet of A', { sheet: OWN_CONTRACTS, contracts: SHEET_A, ...GOES_BY_NAME }],
  [
    'sheet of Z, sheet of A beside',
    { sheet: SHEET_A, contracts: SHEET_Z, ...OUTSIDER_BELOW_STAYS },
  ],
  [
    'sheet of Z, contracts of Z beside',
    { sheet: ORPHAN_CONTRACTS, contracts: SHEET_Z, ...OUTSIDER_BELOW_STAYS },
  ],
  ...ownerless('sheet of A beside', (contracts) => ({
    sheet: SHEET_A,
    contracts,
    ...GOES_BY_NAME,
  })),
  ...ownerless('contracts of Z beside', (contracts) => ({
    sheet: ORPHAN_CONTRACTS,
    contracts,
    ...GOES_BY_NAME,
  })),
  ...ownerless('sheet of B beside', (contracts) => ({ sheet: SHEET_B, contracts, ...LIVE_STAYS })),
  ...ownerless('sheet of Z beside', (contracts) => ({
    sheet: SHEET_Z,
    contracts,
    ...GOES_BY_NAME,
    told: 'sheet of Z',
  })),
  ...ownerless('contracts of B beside', (contracts) => ({
    sheet: OTHER_CONTRACTS,
    contracts,
    ...STAYS,
  })),
  [
    'contracts whose read fails',
    { sheet: ORPHAN_CONTRACTS, contracts: OWN_CONTRACTS, isContractsReadFailing: true, ...STAYS },
  ],
  [
    'a sheet of Z whose read fails',
    { sheet: SHEET_A, contracts: SHEET_Z, isContractsReadFailing: true, ...STAYS },
  ],
  ['no file', { sheet: ORPHAN_CONTRACTS, contracts: null, ...ABSENT }],
  [
    'no file, sheet of Z beside',
    { sheet: SHEET_Z, contracts: null, ...ABSENT, told: 'sheet of Z' },
  ],
];

const OUTSIDER = { ownerId: ID_Z };

/** What `onKept` was told, by the requirement: no name to give back for a schema outside the project. */
function toldOf(row: Row, { world, sheetName, contractsName }: Deleted): object[] {
  const expected: Record<Told, object[]> = {
    nothing: [],
    'sheet of B': [{ ownerId: 'sch_b', path: world.path(sheetName), file: 'b.json' }],
    'sheet of Z': [{ ...OUTSIDER, path: world.path(sheetName) }],
    'sheet of Z under the contracts name': [{ ...OUTSIDER, path: world.path(contractsName) }],
  };

  return expected[row.told ?? 'nothing'];
}

/** The name of the owner is checked apart. */
function withoutOwner(kept: Deleted['kept']): object[] {
  return kept.map((told) =>
    Object.fromEntries(Object.entries(told).filter(([key]) => key !== 'owner')),
  );
}

describe.each([
  ['the sheet', { place: 'sheet', rows: UNDER_SHEET_NAME }],
  ['the contracts', { place: 'contracts', rows: UNDER_CONTRACTS_NAME }],
] as const)('under the name of %s', (_place, { place, rows }) => {
  it.each(rows)('an ordinary deletion: %s', async (_, row) => {
    const done = await runDeletion(row);

    expect({ fate: done.fate[place], extra: done.extra }).toEqual({
      fate: row.ordinary,
      extra: [],
    });
    expect(withoutOwner(done.kept)).toStrictEqual(toldOf(row, done));
  });

  describe.each(OWN_ONLY)('%s', (mode) => {
    it.each(rows)('%s', async (_, row) => {
      const done = await runDeletion({ ...row, mode });

      expect({ fate: done.fate[place], extra: done.extra }).toEqual({
        fate: row.ownOnly,
        extra: [],
      });
      expect(withoutOwner(done.kept)).toStrictEqual(toldOf(row, done));
    });
  });
});
