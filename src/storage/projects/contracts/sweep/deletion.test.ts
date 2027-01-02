import { describe, expect, it } from 'vitest';
import type { ProjectFile, ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { KeptFile } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, deleteSchema } from '@/storage/projects/projects';
import { serializeProject } from '@/storage/serialization';
import { FIRST_DAY, clockAt } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { fileByOwnId } from './held-names';

// `sch_a` (a.json, a.contracts.json) is deleted, `sch_b` (b.json) stays, `sch_z` is in no project

interface RoomFiles {
  /** Under the name of the sheet of A; `null`: no file. */
  sheet: string | null;
  /** Under the name of the contracts of A; `null`: no file. */
  contracts: string | null;
}

/** How the deletion finds A: as usual, its record already gone, or its file named by its id. */
type Mode = 'ordinary' | 'entryGone' | 'namedById';

const DIR = '/projects/chat-app';
const DELETED: ProjectSchemaEntry = { id: 'sch_a', file: 'schemas/a.json', name: 'Заказы' };
const LIVE: ProjectSchemaEntry = { id: 'sch_b', file: 'schemas/b.json', name: 'Оплата' };
const UNLISTED: ProjectSchemaEntry = { id: 'sch_z', file: 'schemas/z.json', name: 'Из списка' };

function json(keys: object): string {
  return JSON.stringify({ formatVersion: 1, ...keys });
}

function sheetOf(id: unknown, name: unknown = 'Чужая', rest: object = {}): string {
  return json({ id, name, nodes: [], edges: [], ...rest });
}

function contractsOf(schemaId: unknown, rest: object = {}): string {
  return json({ schemaId, edges: {}, ...rest });
}

const OWN_SHEET = sheetOf('sch_a', 'Заказы');
const LIVE_SHEET = sheetOf('sch_b', 'Оплата');
const OUTSIDER_SHEET = sheetOf('sch_z');
const OWN_CONTRACTS = contractsOf('sch_a');
const NOT_JSON = '<<<<<<< HEAD';

async function room({ sheet, contracts }: RoomFiles, mode: Mode = 'ordinary') {
  const inner = new MemoryStorage();
  const created = unwrap(
    await createProject(inner, { root: '/projects', name: 'Chat App' }, clockAt(FIRST_DAY)),
  );
  const entry = mode === 'namedById' ? { ...DELETED, file: fileByOwnId(DELETED, [LIVE]) } : DELETED;
  const manifest: ProjectFile = { ...created.manifest, schemas: [entry, LIVE] };
  const onDisk = mode === 'entryGone' ? { ...manifest, schemas: [LIVE] } : manifest;
  const sheetPath = `${DIR}/${entry.file}`;
  const contractsPath = sheetPath.replace(/\.json$/, '.contracts.json');

  await inner.writeText(`${DIR}/project.json`, serializeProject(onDisk));
  await inner.writeText(`${DIR}/${LIVE.file}`, LIVE_SHEET);

  for (const [path, text] of [
    [sheetPath, sheet],
    [contractsPath, contracts],
  ] as const) {
    if (text !== null) {
      await inner.writeText(path, text);
    }
  }

  const storage = new ScriptedStorage(inner);

  return { inner, storage, project: { dir: DIR, manifest }, sheetPath, contractsPath };
}

type Room = Awaited<ReturnType<typeof room>>;

// Byte for byte: reading a text would drop the BOM
async function textAt({ inner }: Room, path: string): Promise<string | null> {
  const isThere = await inner.exists(path);

  return isThere
    ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(await inner.readBytes(path))
    : null;
}

/** Deletes A; gives what stays under its two names and what `onKept` was told. */
async function removeDeleted(made: Room) {
  const kept: KeptFile[] = [];

  unwrap(
    await deleteSchema({ adapter: made.storage, project: made.project }, 'sch_a', {
      ...clockAt(FIRST_DAY),
      onKept: (file) => kept.push(file),
    }),
  );

  return {
    sheet: await textAt(made, made.sheetPath),
    contracts: await textAt(made, made.contractsPath),
    kept,
  };
}

function journal({ storage }: Room): string[] {
  return storage.log
    .filter((call) => call.op !== 'list' && call.op !== 'exists')
    .map((call) => `${call.op} ${call.path.slice(DIR.length + 1)}`);
}

const READS = [
  'readText project.json',
  'writeText project.json',
  'readBytes schemas/a.json',
  'readBytes schemas/a.contracts.json',
];

function outsider(path: string, owner = 'Чужая', ownerId = 'sch_z'): KeptFile {
  return { ownerId, owner, path };
}

describe('a sheet of a schema that is not in the project, under the name of the sheet', () => {
  it('stays byte for byte, is told of, and the disk is asked as often as before', async () => {
    const made = await room({ sheet: OUTSIDER_SHEET, contracts: OWN_CONTRACTS });

    const result = await removeDeleted(made);

    expect(result).toEqual({
      sheet: OUTSIDER_SHEET,
      contracts: null,
      kept: [outsider(made.sheetPath)],
    });
    expect(journal(made)).toEqual([...READS, 'remove schemas/a.contracts.json']);
  });

  it.each<[string, string]>([
    ['a newer format', sheetOf('sch_z', 'Чужая', { formatVersion: 99 })],
    ['a BOM and CRLF', `\uFEFF{\r\n"id":"sch_z","name":"Чужая","nodes":[]\r\n}\r\n`],
    ['schemaId of A', sheetOf('sch_z', 'Чужая', { schemaId: 'sch_a' })],
    ['schemaId of Z', sheetOf('sch_z', 'Чужая', { schemaId: 'sch_z' })],
    ['the id twice', '{"id":"sch_a","id":"sch_z","name":"Чужая","nodes":[]}'],
  ])('stays whatever else it holds: %s', async (_label, sheet) => {
    const made = await room({ sheet, contracts: OWN_CONTRACTS });

    const result = await removeDeleted(made);

    expect(result).toEqual({ sheet, contracts: null, kept: [outsider(made.sheetPath)] });
  });

  it.each(['SCH_B', 'sch_b ', 'sch_a ', 'constructor', '__proto__'])(
    'compares the id exactly: %j is neither A nor B',
    async (id) => {
      const made = await room({ sheet: sheetOf(id), contracts: OWN_CONTRACTS });

      const result = await removeDeleted(made);

      expect(result.kept).toEqual([outsider(made.sheetPath, 'Чужая', id)]);
    },
  );

  it.each<[string, string, string]>([
    ['no name', json({ id: 'sch_z', nodes: [] }), ''],
    ['a name of blanks', sheetOf('sch_z', ' \t\u00A0'), ''],
    ['a number for a name', sheetOf('sch_z', 7), ''],
    ['no nodes', json({ id: 'sch_z', name: 'Чужая' }), ''],
    ['nodes that are no array', json({ id: 'sch_z', name: 'Чужая', nodes: {} }), ''],
    ['blanks around the name', sheetOf('sch_z', '  Чужая \n'), 'Чужая'],
    ['the name of A', sheetOf('sch_z', 'Заказы'), 'Заказы'],
    ['placeholders', sheetOf('sch_z', '{{path}} $t(a) "<b>"'), '{{path}} $t(a) "<b>"'],
  ])('is named as the file itself says: %s', async (_label, sheet, owner) => {
    const made = await room({ sheet, contracts: OWN_CONTRACTS });

    const result = await removeDeleted(made);

    expect(result.kept).toStrictEqual([outsider(made.sheetPath, owner)]);
  });
});

describe('a sheet of a schema that is not in the project, under the contracts name', () => {
  it.each<[string, object]>([
    ['no schemaId', {}],
    ['an empty schemaId', { schemaId: '' }],
    ['a number for schemaId', { schemaId: 7 }],
    ['U+FFFD in schemaId', { schemaId: 'sch_\uFFFD' }],
  ])('stays and is told of: %s', async (_label, rest) => {
    const text = sheetOf('sch_z', 'Чужая', rest);
    const made = await room({ sheet: OWN_SHEET, contracts: text });

    const result = await removeDeleted(made);

    expect(result).toEqual({ sheet: null, contracts: text, kept: [outsider(made.contractsPath)] });
    expect(journal(made)).toEqual([...READS, 'remove schemas/a.json']);
  });
});

type Fate = 'stays' | 'goes' | 'absent';
type Word = 'none' | 'current' | 'sheet' | 'contracts';

interface Row {
  sheet: string | null;
  contracts: string | null;
  ordinary: Fate;
  ownOnly: Fate;
  word: Word;
}

const GOES = { ordinary: 'goes', ownOnly: 'goes' } as const;
const STAYS = { ordinary: 'stays', ownOnly: 'stays' } as const;
const STAYS_IN_OWN_ONLY = { ordinary: 'goes', ownOnly: 'stays' } as const;
const ABSENT = { ordinary: 'absent', ownOnly: 'absent' } as const;
const BAD = 'sch_\uFFFD';

async function outcome(files: RoomFiles, mode: Mode, side: keyof RoomFiles) {
  const made = await room(files, mode);
  const result = await removeDeleted(made);
  const before = files[side];
  const now = result[side];
  let fate: Fate = now === before ? 'stays' : 'goes';

  if (before === null) {
    fate = 'absent';
  }

  const words = result.kept.map((kept) => {
    if (kept.file !== undefined) {
      return 'current';
    }

    return kept.path === made.sheetPath ? 'sheet' : 'contracts';
  });

  return { fate, word: words.join(',') || 'none' };
}

const sheetRows: [string, Row][] = [
  ['the sheet of A', { sheet: OWN_SHEET, contracts: OWN_CONTRACTS, ...GOES, word: 'none' }],
  [
    'id of A, schemaId of Z',
    {
      sheet: sheetOf('sch_a', 'x', { schemaId: 'sch_z' }),
      contracts: OWN_CONTRACTS,
      ...GOES,
      word: 'none',
    },
  ],
  [
    'id of A, schemaId of B',
    {
      sheet: sheetOf('sch_a', 'x', { schemaId: 'sch_b' }),
      contracts: OWN_CONTRACTS,
      ordinary: 'stays',
      ownOnly: 'goes',
      word: 'none',
    },
  ],
  ['contracts of A', { sheet: OWN_CONTRACTS, contracts: null, ...STAYS_IN_OWN_ONLY, word: 'none' }],
  ['the sheet of B', { sheet: LIVE_SHEET, contracts: OWN_CONTRACTS, ...STAYS, word: 'current' }],
  [
    'id of B, schemaId of Z',
    {
      sheet: sheetOf('sch_b', 'x', { schemaId: 'sch_z' }),
      contracts: OWN_CONTRACTS,
      ...STAYS,
      word: 'current',
    },
  ],
  [
    'contracts of B',
    { sheet: contractsOf('sch_b'), contracts: OWN_CONTRACTS, ...STAYS, word: 'none' },
  ],
  [
    'a U+FFFD id, schemaId of B',
    {
      sheet: sheetOf(BAD, 'x', { schemaId: 'sch_b' }),
      contracts: OWN_CONTRACTS,
      ...STAYS,
      word: 'none',
    },
  ],
  [
    'contracts of Z',
    { sheet: contractsOf('sch_z'), contracts: OWN_CONTRACTS, ...STAYS, word: 'none' },
  ],
  ['the sheet of Z', { sheet: OUTSIDER_SHEET, contracts: OWN_CONTRACTS, ...STAYS, word: 'sheet' }],
  [
    'id of Z, schemaId of B',
    {
      sheet: sheetOf('sch_z', 'Чужая', { schemaId: 'sch_b' }),
      contracts: OWN_CONTRACTS,
      ...STAYS,
      word: 'sheet',
    },
  ],
  [
    'a U+FFFD id, schemaId of A',
    {
      sheet: sheetOf(BAD, 'x', { schemaId: 'sch_a' }),
      contracts: OWN_CONTRACTS,
      ...STAYS_IN_OWN_ONLY,
      word: 'none',
    },
  ],
  [
    'a U+FFFD id, schemaId of Z',
    {
      sheet: sheetOf(BAD, 'x', { schemaId: 'sch_z' }),
      contracts: OWN_CONTRACTS,
      ...STAYS_IN_OWN_ONLY,
      word: 'none',
    },
  ],
  [
    'no owner, contracts of A',
    { sheet: NOT_JSON, contracts: OWN_CONTRACTS, ...STAYS_IN_OWN_ONLY, word: 'none' },
  ],
  [
    'no owner, contracts of Z',
    { sheet: NOT_JSON, contracts: contractsOf('sch_z'), ...STAYS_IN_OWN_ONLY, word: 'none' },
  ],
  [
    'no owner, contracts of B',
    { sheet: NOT_JSON, contracts: contractsOf('sch_b'), ...STAYS, word: 'none' },
  ],
  ['no file', { sheet: null, contracts: OWN_CONTRACTS, ...ABSENT, word: 'none' }],
];

describe.each<Mode>(['ordinary', 'entryGone', 'namedById'])(
  'what lies under the name of the sheet: %s',
  (mode) => {
    it.each(sheetRows)('%s', async (_label, row) => {
      const result = await outcome(row, mode, 'sheet');

      const fate = mode === 'ordinary' ? row.ordinary : row.ownOnly;

      expect(result).toEqual({ fate, word: row.word });
    });
  },
);

const contractsRows: [string, Row][] = [
  ['contracts of A', { sheet: OWN_SHEET, contracts: OWN_CONTRACTS, ...GOES, word: 'none' }],
  [
    'contracts of A, sheet of Z',
    { sheet: OUTSIDER_SHEET, contracts: OWN_CONTRACTS, ...GOES, word: 'sheet' },
  ],
  [
    'schemaId of A, id of Z',
    { sheet: OWN_SHEET, contracts: contractsOf('sch_a', { id: 'sch_z' }), ...GOES, word: 'none' },
  ],
  [
    'schemaId of A, id of B',
    {
      sheet: OWN_SHEET,
      contracts: contractsOf('sch_a', { id: 'sch_b' }),
      ordinary: 'stays',
      ownOnly: 'goes',
      word: 'none',
    },
  ],
  ['contracts of B', { sheet: OWN_SHEET, contracts: contractsOf('sch_b'), ...STAYS, word: 'none' }],
  ['contracts of Z', { sheet: OWN_SHEET, contracts: contractsOf('sch_z'), ...STAYS, word: 'none' }],
  [
    'schemaId of Z, id of A',
    { sheet: OWN_SHEET, contracts: contractsOf('sch_z', { id: 'sch_a' }), ...STAYS, word: 'none' },
  ],
  ['the sheet of B', { sheet: OWN_SHEET, contracts: LIVE_SHEET, ...STAYS, word: 'none' }],
  [
    'the sheet of A',
    { sheet: OWN_CONTRACTS, contracts: OWN_SHEET, ...STAYS_IN_OWN_ONLY, word: 'none' },
  ],
  ['no owner', { sheet: OWN_SHEET, contracts: NOT_JSON, ...STAYS_IN_OWN_ONLY, word: 'none' }],
  [
    'no owner, sheet of Z',
    { sheet: OUTSIDER_SHEET, contracts: NOT_JSON, ...STAYS_IN_OWN_ONLY, word: 'sheet' },
  ],
  ['no owner, sheet of B', { sheet: LIVE_SHEET, contracts: NOT_JSON, ...STAYS, word: 'current' }],
  ['no file, sheet of Z', { sheet: OUTSIDER_SHEET, contracts: null, ...ABSENT, word: 'sheet' }],
  ['the sheet of Z', { sheet: OWN_SHEET, contracts: OUTSIDER_SHEET, ...STAYS, word: 'contracts' }],
];

describe.each<Mode>(['ordinary', 'entryGone', 'namedById'])(
  'what lies under the contracts name: %s',
  (mode) => {
    it.each(contractsRows)('%s', async (_label, row) => {
      const result = await outcome(row, mode, 'contracts');

      const fate = mode === 'ordinary' ? row.ordinary : row.ownOnly;

      expect(result).toEqual({ fate, word: row.word });
    });
  },
);

describe('both files stay, and one of them is told of', () => {
  const OTHER = sheetOf('sch_y', 'Другая');

  it.each<[string, RoomFiles, Word]>([
    ['sheet of B, sheet of Z', { sheet: LIVE_SHEET, contracts: OUTSIDER_SHEET }, 'current'],
    ['sheet of Z, another outsider', { sheet: OUTSIDER_SHEET, contracts: OTHER }, 'sheet'],
    ['sheet of Z, sheet of B', { sheet: OUTSIDER_SHEET, contracts: LIVE_SHEET }, 'sheet'],
    [
      'sheet of Z, contracts of Z',
      { sheet: OUTSIDER_SHEET, contracts: contractsOf('sch_z') },
      'sheet',
    ],
    [
      'contracts of B, sheet of Z',
      { sheet: contractsOf('sch_b'), contracts: OUTSIDER_SHEET },
      'contracts',
    ],
    ['no file, sheet of Z', { sheet: null, contracts: OUTSIDER_SHEET }, 'contracts'],
    ['contracts of Z and of B', { sheet: contractsOf('sch_z'), contracts: OWN_CONTRACTS }, 'none'],
  ])('%s', async (_label, files, word) => {
    const made = await room(files);

    const result = await removeDeleted(made);

    const paths = result.kept.map((kept) => kept.path);
    const told = { sheet: [made.sheetPath], contracts: [made.contractsPath], none: [] };

    expect(paths).toEqual(word === 'current' ? [made.sheetPath] : told[word]);
    expect({ sheet: result.sheet, contracts: result.contracts }).toEqual({
      sheet: files.sheet,
      contracts: files.contracts === OWN_CONTRACTS ? null : files.contracts,
    });
  });

  it.each<[string, 'readBytes' | 'remove']>([
    ['read', 'readBytes'],
    ['removed', 'remove'],
  ])('tells of the contracts name when the sheet of A is not %s', async (_label, op) => {
    const made = await room({ sheet: OWN_SHEET, contracts: OUTSIDER_SHEET });

    made.storage.failOn(op, { match: made.sheetPath });
    const result = await removeDeleted(made);

    expect(result.kept).toEqual([outsider(made.contractsPath)]);
  });
});

describe('the project is what project.json says, not the list of the window', () => {
  it.each<[string, 'sheet' | 'contracts', Mode]>([
    ['under the name of the sheet', 'sheet', 'ordinary'],
    ['under the name of the sheet, A already gone', 'sheet', 'entryGone'],
    ['under the contracts name', 'contracts', 'ordinary'],
    ['under the contracts name, A already gone', 'contracts', 'entryGone'],
  ])('tells of a schema held in memory only: %s', async (_label, side, mode) => {
    const files = { sheet: OWN_SHEET, contracts: OWN_CONTRACTS, [side]: OUTSIDER_SHEET };
    const made = await room(files, mode);
    const schemas = [...made.project.manifest.schemas, UNLISTED];
    const project = { dir: DIR, manifest: { ...made.project.manifest, schemas } };

    const result = await removeDeleted({ ...made, project });

    const path = side === 'sheet' ? made.sheetPath : made.contractsPath;

    expect(result[side]).toBe(OUTSIDER_SHEET);
    expect(result.kept).toStrictEqual([outsider(path)]);
  });
});
