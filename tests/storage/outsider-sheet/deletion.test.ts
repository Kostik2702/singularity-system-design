// @vitest-environment node

// A sheet of a schema outside the project lies under a name of the deleted one: it stays byte for byte, whatever is in
// it and beside it, the disk is asked no more than before, and the message takes the name from the file.
import { describe, expect, it, vi } from 'vitest';
import {
  type Content,
  contractsOf,
  sheetOf,
} from '@tests/storage/contracts/delete-schema-owner/documents';
import {
  type Kind,
  removeWorldsAfterEach,
} from '@tests/storage/contracts/delete-schema-owner/world';
import {
  ID_A,
  ID_THIRD,
  ID_Z,
  ORPHAN_CONTRACTS,
  OWNERLESS,
  UNREADABLE,
} from '@tests/storage/orphan-contracts/contents';
import {
  type Deletion,
  type Fate,
  type Mode,
  runDeletion,
} from '@tests/storage/orphan-contracts/support';
import {
  OUTSIDER,
  OWN_CONTRACTS,
  SHEET_Z,
  type ContentRow,
  outsiderSheet,
  toldOutsider,
} from './support';

// The fake plugin puts the Tauri commands on window, which the node environment does not have
vi.hoisted(() => {
  const root = globalThis as { window?: unknown };

  root.window ??= globalThis;
});

vi.mock(
  '@tauri-apps/plugin-fs',
  async () => (await import('@/storage/adapters/tauri/fake-plugin-fs')).fsModule,
);
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

removeWorldsAfterEach();

const KINDS: Kind[] = ['memory', 'memory, an id for every file', 'tauri adapter', 'disk'];
const SHEET_A = sheetOf(ID_A);
/** One reading and one writing of project.json, one reading of each file. */
const ASKED = [
  'readText project.json',
  'writeText project.json',
  'readBytes schemas/a.json',
  'readBytes schemas/a.contracts.json',
];

describe.each(KINDS)('[%s] the calls of one deletion', (kind) => {
  it('the sheet under its own name stays, the contracts of A go', async () => {
    const done = await runDeletion({ kind, sheet: SHEET_Z, contracts: OWN_CONTRACTS });

    expect({ fate: done.fate, extra: done.extra }).toEqual({
      fate: { sheet: 'stays', contracts: 'goes' },
      extra: [],
    });
    expect(done.kept).toStrictEqual(toldOutsider(done, 'sheet'));
    expect(done.world.calls()).toEqual([...ASKED, 'remove schemas/a.contracts.json']);
    expect((await done.world.entries()).map(([id]) => id)).toEqual(['sch_b']);
  });

  it.each([
    ['no schemaId', {}],
    ['an empty schemaId', { schemaId: '' }],
    ['a number for schemaId', { schemaId: 7 }],
    ['a schemaId with U+FFFD', { schemaId: UNREADABLE }],
  ])('the sheet under the contracts name stays, the sheet of A goes: %s', async (_, more) => {
    const done = await runDeletion({ kind, sheet: SHEET_A, contracts: outsiderSheet(more) });

    expect({ fate: done.fate, extra: done.extra }).toEqual({
      fate: { sheet: 'goes', contracts: 'stays' },
      extra: [],
    });
    expect(done.kept).toStrictEqual(toldOutsider(done, 'contracts'));
    expect(done.world.calls()).toEqual([...ASKED, 'remove schemas/a.json']);
  });
});

describe('the second file does not matter', () => {
  interface Beside {
    contracts: Content | null;
    fate: Fate;
    isFailing?: boolean;
  }

  it.each<[string, Beside]>([
    ['contracts of B', { contracts: contractsOf('sch_b'), fate: 'stays' }],
    ['contracts of the same schema', { contracts: ORPHAN_CONTRACTS, fate: 'stays' }],
    ...OWNERLESS.map(([name, contracts]): [string, Beside] => [name, { contracts, fate: 'goes' }]),
    ['the read of it fails', { contracts: OWN_CONTRACTS, fate: 'stays', isFailing: true }],
    ['no file', { contracts: null, fate: 'absent' }],
  ])('%s', async (_, { contracts, fate, isFailing }) => {
    const done = await runDeletion({
      sheet: SHEET_Z,
      contracts,
      isContractsReadFailing: isFailing,
    });

    expect({ fate: done.fate, extra: done.extra }).toEqual({
      fate: { sheet: 'stays', contracts: fate },
      extra: [],
    });
    expect(done.kept).toStrictEqual(toldOutsider(done, 'sheet'));
  });
});

describe('the sheet is told by its id alone', () => {
  const rows: ContentRow[] = [
    ['a newer format', outsiderSheet({ formatVersion: 99 })],
    ['a byte order mark and CRLF', `\uFEFF${SHEET_Z.replaceAll('\n', '\r\n')}`],
    ['the id twice, the last of it', `{"id":"${ID_A}","name":"Чужая","nodes":[],"id":"${ID_Z}"}`],
    ['the schemaId of A', outsiderSheet({ schemaId: ID_A })],
    ['the schemaId of B', outsiderSheet({ schemaId: 'sch_b' })],
  ];

  it.each(rows)('%s', async (_, sheet) => {
    const done = await runDeletion({ sheet, contracts: OWN_CONTRACTS });

    expect(done.fate).toEqual({ sheet: 'stays', contracts: 'goes' });
    expect(done.kept).toStrictEqual(toldOutsider(done, 'sheet'));
  });

  it.each(['SCH_B', 'sch_b ', `${ID_A} `, 'constructor', '__proto__'])(
    '%j is the id of neither A nor B',
    async (id) => {
      const sheet = sheetOf(id, { name: OUTSIDER });
      const done = await runDeletion({ sheet, contracts: OWN_CONTRACTS });

      expect(done.fate).toEqual({ sheet: 'stays', contracts: 'goes' });
      expect(done.kept).toStrictEqual(toldOutsider(done, 'sheet', { ownerId: id }));
    },
  );
});

describe('the id of the deleted schema holds U+FFFD, a file with the id of another one under the contracts name', () => {
  const idA = 'sch_\uFFFD';
  const MODES: Mode[] = ['ordinary', 'the entry is gone already'];

  it.each(MODES)(
    'its schemaId is that very id: contracts of A, they go untold (%s)',
    async (mode) => {
      const contracts = outsiderSheet({ schemaId: idA });
      const done = await runDeletion({ idA, mode, sheet: sheetOf(idA), contracts });

      expect({ fate: done.fate, kept: done.kept }).toEqual({
        fate: { sheet: 'goes', contracts: 'goes' },
        kept: [],
      });
    },
  );

  it.each(MODES)('its schemaId is not read: the id decides, it stays (%s)', async (mode) => {
    const contracts = outsiderSheet({ schemaId: UNREADABLE });
    const done = await runDeletion({ idA, mode, sheet: sheetOf(idA), contracts });

    expect(done.fate).toEqual({ sheet: 'goes', contracts: 'stays' });
    expect(done.kept).toStrictEqual(toldOutsider(done, 'contracts'));
  });
});

describe('the name told is the one in the file, as written', () => {
  const markup = '{{path}} $t(errors.fileTooNew) "<b>"';
  const long = 'Ж'.repeat(300);

  it.each<[string, { sheet: string; owner: string }]>([
    ['the id and nothing else', { sheet: `{"id":"${ID_Z}"}`, owner: '' }],
    ['no name', { sheet: outsiderSheet({ name: undefined }), owner: '' }],
    ['an empty name', { sheet: outsiderSheet({ name: '' }), owner: '' }],
    ['a name of blanks', { sheet: outsiderSheet({ name: ' \t\u00A0' }), owner: '' }],
    ['a number for a name', { sheet: outsiderSheet({ name: 7 }), owner: '' }],
    ['null for a name', { sheet: outsiderSheet({ name: null }), owner: '' }],
    ['an object for a name', { sheet: outsiderSheet({ name: { ru: 'Чужая' } }), owner: '' }],
    ['no nodes', { sheet: outsiderSheet({ nodes: undefined }), owner: '' }],
    ['an object for nodes', { sheet: outsiderSheet({ nodes: {} }), owner: '' }],
    ['blanks around the name', { sheet: outsiderSheet({ name: '  Чужая \n' }), owner: OUTSIDER }],
    ['the name of A', { sheet: outsiderSheet({ name: 'Schema sch_a' }), owner: 'Schema sch_a' }],
    ['the name of B', { sheet: outsiderSheet({ name: 'Schema sch_b' }), owner: 'Schema sch_b' }],
    ['markup of i18n and of a page', { sheet: outsiderSheet({ name: markup }), owner: markup }],
    ['a line break inside', { sheet: outsiderSheet({ name: 'Чу\nжая' }), owner: 'Чу\nжая' }],
    ['three hundred letters', { sheet: outsiderSheet({ name: long }), owner: long }],
  ])('%s', async (_, { sheet, owner }) => {
    const done = await runDeletion({ sheet, contracts: OWN_CONTRACTS });

    expect(done.fate.sheet).toBe('stays');
    expect(done.kept).toStrictEqual(toldOutsider(done, 'sheet', { owner }));
  });

  it('a copy of project.json has an id and a name, and is told without the name', async () => {
    const manifest = { formatVersion: 1, id: 'prj_1', name: 'Proj', schemas: [] };
    const done = await runDeletion({ sheet: JSON.stringify(manifest), contracts: null });

    expect(done.fate.sheet).toBe('stays');
    expect(done.kept).toStrictEqual(toldOutsider(done, 'sheet', { ownerId: 'prj_1', owner: '' }));
  });
});

describe('both files stay, and one of them is told of', () => {
  type Two = Omit<Deletion, 'mode' | 'kind'>;
  const SHEET_B = sheetOf('sch_b');
  const OTHER = sheetOf(ID_THIRD, { name: 'Третья' });

  it.each<[string, Two]>([
    ['another sheet outside the project', { sheet: SHEET_Z, contracts: OTHER }],
    ['its contracts', { sheet: SHEET_Z, contracts: ORPHAN_CONTRACTS }],
    ['a sheet of B', { sheet: SHEET_Z, contracts: SHEET_B }],
  ])('the sheet outside the project under its own name, beside it %s', async (_, files) => {
    const done = await runDeletion(files);

    expect(done.fate).toEqual({ sheet: 'stays', contracts: 'stays' });
    expect(done.kept).toStrictEqual(toldOutsider(done, 'sheet'));
  });

  it.each<[string, Two & { fate?: Fate }]>([
    ['contracts of B', { sheet: contractsOf('sch_b'), contracts: SHEET_Z }],
    ['contracts of the same schema', { sheet: ORPHAN_CONTRACTS, contracts: SHEET_Z }],
    ['no file', { sheet: null, contracts: SHEET_Z, fate: 'absent' }],
    ['a sheet of A not read', { sheet: SHEET_A, contracts: SHEET_Z, obstacle: 'the read fails' }],
    [
      'a sheet of A not removed',
      { sheet: SHEET_A, contracts: SHEET_Z, obstacle: 'the removal fails' },
    ],
  ])(
    'the sheet under the contracts name, beside it %s',
    async (_, { fate = 'stays', ...files }) => {
      const done = await runDeletion(files);

      expect(done.fate).toEqual({ sheet: fate, contracts: 'stays' });
      expect(done.kept).toStrictEqual(toldOutsider(done, 'contracts'));
    },
  );

  it.each<[string, string]>([
    ['the sheet outside the project', SHEET_Z],
    ['the contracts outside the project', ORPHAN_CONTRACTS],
  ])('a sheet of B comes before %s, with the name to give back', async (_, contracts) => {
    const done = await runDeletion({ sheet: SHEET_B, contracts });

    expect(done.fate).toEqual({ sheet: 'stays', contracts: 'stays' });
    expect(done.kept).toStrictEqual([
      { ownerId: 'sch_b', owner: 'Schema sch_b', path: done.world.path('a.json'), file: 'b.json' },
    ]);
  });

  it.each<[string, Two & { contractsFate: Fate }]>([
    [
      'contracts of two other schemas',
      { sheet: ORPHAN_CONTRACTS, contracts: contractsOf('sch_b'), contractsFate: 'stays' },
    ],
    [
      'a sheet of A not removed',
      {
        sheet: SHEET_A,
        contracts: OWN_CONTRACTS,
        obstacle: 'the removal fails',
        contractsFate: 'goes',
      },
    ],
  ])('nothing is told: %s', async (_, { contractsFate, ...files }) => {
    const done = await runDeletion(files);

    expect({ fate: done.fate, kept: done.kept }).toEqual({
      fate: { sheet: 'stays', contracts: contractsFate },
      kept: [],
    });
  });
});
