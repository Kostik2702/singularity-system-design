// @vitest-environment node
// A refused write says which place holds somebody else's file: the sheet's, the contracts', or neither. The rows are
// those of the requirement, the answers are typed from it.
import { describe, expect, it } from 'vitest';
import {
  MemoryWithIds,
  contractsOf,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import {
  MANIFEST,
  SCHEMA_A,
  SCHEMA_B,
  SHEET,
  shop,
} from '@tests/storage/sheet-over-contracts/support';
import type { OpenShop } from '@tests/storage/sheet-over-contracts/support';

const PAIR = 'schemas/a.contracts.json';
const MARKS = '<<<<<<< HEAD\n{}';

type Harm = (stand: OpenShop) => Promise<void> | void;

interface Row {
  harm: Harm;
  code: string;
  path?: string;
  /** Absent: the answer has no such field at all. */
  foreignAt?: 'schema' | 'contracts';
}

function sheetText(id: string, more: object = {}): string {
  return toJsonText({ ...schemaOf(id, 'a'), ...more });
}

function pairText(id: string, more: object = {}): string {
  return toJsonText({ ...contractsOf(id), ...more });
}

function put(files: Record<string, string>): Harm {
  return async ({ world }) => {
    for (const [file, content] of Object.entries(files)) {
      await world.put(file, content);
    }
  };
}

function rewriteManifest(change: object): Harm {
  return async ({ world }) =>
    world.put(MANIFEST, toJsonText({ ...(await world.raw()), ...change }));
}

function dropEntry(): Harm {
  return ({ world }) => world.edit((all) => all.filter(({ id }) => id !== SCHEMA_A.id));
}

function both(...harms: Harm[]): Harm {
  return async (stand) => {
    for (const harm of harms) {
      await harm(stand);
    }
  };
}

async function open(): Promise<OpenShop> {
  const world = await shop([SCHEMA_A, SCHEMA_B], { inner: new MemoryWithIds(), root: '/work' });

  await world.put(PAIR, pairText(SCHEMA_A.id));

  return { world, one: await world.open() };
}

/** The refusal of the write, with the files as they lay. */
async function expectRow(row: Row, write: (stand: OpenShop) => Promise<{ ok: boolean }>) {
  const stand = await open();

  await row.harm(stand);
  const before = await stand.world.snap();
  const answer = (await write(stand)) as { ok: boolean; error?: Record<string, unknown> };

  expect({
    isOk: answer.ok,
    code: answer.error?.code,
    path: row.path === undefined ? undefined : answer.error?.path,
    foreignAt: answer.error?.foreignAt,
    hasField: Object.hasOwn(answer.error ?? {}, 'foreignAt'),
  }).toEqual({
    isOk: false,
    code: row.code,
    path: row.path === undefined ? undefined : stand.world.path(row.path),
    foreignAt: row.foreignAt,
    hasField: row.foreignAt !== undefined,
  });
  expect(await stand.world.snap()).toEqual(before);
}

const OTHER = put({ [SHEET]: sheetText('sch_q') });
const NEWER = put({ [SHEET]: sheetText(SCHEMA_A.id, { formatVersion: 99 }) });
const BROKEN = put({ [MANIFEST]: MARKS });

const SHEET_ROWS: [string, Row][] = [
  [
    'the sheet of another diagram',
    { harm: OTHER, code: 'schema_mismatch', path: SHEET, foreignAt: 'schema' },
  ],
  [
    'a contracts file',
    {
      harm: put({ [SHEET]: pairText(SCHEMA_A.id) }),
      code: 'schema_mismatch',
      path: SHEET,
      foreignAt: 'schema',
    },
  ],
  [
    'a newer version of the sheet',
    { harm: NEWER, code: 'newer_version', path: SHEET, foreignAt: 'schema' },
  ],
  [
    'a newer version, its entry is gone',
    { harm: both(NEWER, dropEntry()), code: 'newer_version', path: SHEET, foreignAt: 'schema' },
  ],
  ...['constructor', '__proto__', 'toString'].map((id): [string, Row] => [
    `the sheet of a diagram with the id ${id}`,
    {
      harm: put({ [SHEET]: sheetText(id) }),
      code: 'schema_mismatch',
      path: SHEET,
      foreignAt: 'schema',
    },
  ]),
  [
    'another diagram behind a broken project.json',
    {
      harm: both(OTHER, BROKEN),
      code: 'manifest_unreadable',
      path: MANIFEST,
      foreignAt: 'schema',
    },
  ],
  [
    'another diagram and an unreadable project.json',
    {
      harm: both(OTHER, ({ one }) => one.storage.break('readText', MANIFEST)),
      code: 'manifest_unreadable',
      path: MANIFEST,
      foreignAt: 'schema',
    },
  ],
  [
    'another diagram, a newer project.json: nobody looked at the place',
    { harm: both(OTHER, rewriteManifest({ formatVersion: 99 })), code: 'manifest_unreadable' },
  ],
  [
    'another diagram in the folder of another project',
    { harm: both(OTHER, rewriteManifest({ id: 'prj_other' })), code: 'project_mismatch' },
  ],
  [
    'the read fails',
    { harm: ({ one }) => one.storage.break('readBytes', SHEET), code: 'io', path: SHEET },
  ],
  [
    'the write fails',
    { harm: ({ one }) => one.storage.break('writeText', SHEET), code: 'io', path: SHEET },
  ],
];

describe('a save of the sheet', () => {
  it.each(SHEET_ROWS)('%s', async (_, row) => {
    await expectRow(row, ({ one }) => one.save(SCHEMA_A.id, 'edit'));
  });

  it('says nothing of a place when only the stamp is refused over its own sheet', async () => {
    const stand = await open();

    await stand.world.put(MANIFEST, MARKS);
    const answer = await stand.one.save(SCHEMA_A.id, 'edit');

    expect(answer).toMatchObject({
      ok: false,
      error: { code: 'manifest_unreadable', isSchemaWritten: true },
    });
    expect(answer).not.toHaveProperty('error.foreignAt');
    expect(await stand.world.get(SHEET)).toContain('edit');
  });
});

const CONTRACTS_ROWS: [string, Row][] = [
  [
    'contracts of another diagram of the project',
    {
      harm: put({ [PAIR]: pairText(SCHEMA_B.id) }),
      code: 'schema_mismatch',
      path: PAIR,
      foreignAt: 'contracts',
    },
  ],
  [
    'contracts of a newer version',
    {
      harm: put({ [PAIR]: pairText(SCHEMA_A.id, { formatVersion: 99 }) }),
      code: 'newer_version',
      path: PAIR,
      foreignAt: 'contracts',
    },
  ],
  [
    'the path is given to another diagram',
    {
      harm: ({ world }) =>
        world.edit((all) => [...all, { id: 'sch_taker', name: 'taker', file: PAIR }]),
      code: 'contracts_path_conflict',
      path: PAIR,
      foreignAt: 'contracts',
    },
  ],
  [
    'the sheet of another diagram in place of the sheet',
    { harm: OTHER, code: 'schema_mismatch', path: SHEET, foreignAt: 'schema' },
  ],
  [
    'a contracts file in place of the sheet',
    {
      harm: put({ [SHEET]: pairText(SCHEMA_B.id) }),
      code: 'schema_mismatch',
      path: SHEET,
      foreignAt: 'schema',
    },
  ],
  [
    'a newer version in place of the sheet',
    { harm: NEWER, code: 'newer_version', path: SHEET, foreignAt: 'schema' },
  ],
  [
    'somebody else in both places: the sheet is looked at first',
    {
      harm: both(OTHER, put({ [PAIR]: pairText(SCHEMA_B.id) })),
      code: 'schema_mismatch',
      path: SHEET,
      foreignAt: 'schema',
    },
  ],
  [
    'another diagram behind a broken project.json: nobody looked at the places',
    { harm: both(OTHER, BROKEN), code: 'manifest_unreadable', path: MANIFEST },
  ],
  [
    'the folder of another project',
    { harm: rewriteManifest({ id: 'prj_other' }), code: 'project_mismatch' },
  ],
  [
    'the read of the sheet fails',
    { harm: ({ one }) => one.storage.break('readBytes', SHEET), code: 'io' },
  ],
  [
    'the write fails',
    { harm: ({ one }) => one.storage.break('writeText', PAIR), code: 'io', path: PAIR },
  ],
];

describe('a save of the contracts', () => {
  it.each(CONTRACTS_ROWS)('%s', async (_, row) => {
    await expectRow(row, ({ one }) => one.contracts(SCHEMA_A.id, '/new'));
  });
});
