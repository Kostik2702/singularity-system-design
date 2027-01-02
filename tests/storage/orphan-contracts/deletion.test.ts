// @vitest-environment node
// Contracts of a schema the project does not have lie where the sheet of the deleted one should: they outlive the
// deletion, whatever is in them and next to them, and the disk is asked no more than before.
import { describe, expect, it, vi } from 'vitest';
import {
  type Content,
  contractsDoc,
  contractsOf,
  sheetOf,
} from '@tests/storage/contracts/delete-schema-owner/documents';
import {
  type Kind,
  removeWorldsAfterEach,
} from '@tests/storage/contracts/delete-schema-owner/world';
import { ORPHAN_CONTRACTS, ID_A, ID_THIRD, ID_Z, OWNERLESS } from './contents';
import { type Fate, runDeletion } from './support';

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
const OWN_CONTRACTS = contractsOf(ID_A);

describe.each(KINDS)('[%s] contracts of a schema outside the project', (kind) => {
  it('stay byte for byte, with no copy and no word, and each file is read once', async () => {
    const { world, fate, extra, kept } = await runDeletion({
      kind,
      sheet: ORPHAN_CONTRACTS,
      contracts: OWN_CONTRACTS,
    });

    expect({ fate, extra, kept }).toEqual({
      fate: { sheet: 'stays', contracts: 'goes' },
      extra: [],
      kept: [],
    });
    expect(world.calls()).toEqual([
      'readText project.json',
      'writeText project.json',
      'readBytes schemas/a.json',
      'readBytes schemas/a.contracts.json',
      'remove schemas/a.contracts.json',
    ]);
    expect((await world.entries()).map(([id]) => id)).toEqual(['sch_b']);
  });
});

describe('the second file does not matter', () => {
  it.each<[string, { contracts: Content | null; fate: Fate; isFailing?: boolean }]>([
    ['contracts of A', { contracts: OWN_CONTRACTS, fate: 'goes' }],
    ['contracts of B', { contracts: contractsOf('sch_b'), fate: 'stays' }],
    ['contracts of the same schema', { contracts: ORPHAN_CONTRACTS, fate: 'stays' }],
    ['contracts of a third schema', { contracts: contractsOf(ID_THIRD), fate: 'stays' }],
    ...OWNERLESS.map(([name, contracts]): [string, { contracts: Content; fate: Fate }] => [
      name,
      { contracts, fate: 'goes' },
    ]),
    ['the read of it fails', { contracts: OWN_CONTRACTS, fate: 'stays', isFailing: true }],
    ['no file', { contracts: null, fate: 'absent' }],
  ])('%s', async (_, { contracts, fate, isFailing }) => {
    const done = await runDeletion({
      sheet: ORPHAN_CONTRACTS,
      contracts,
      isContractsReadFailing: isFailing,
    });

    expect({ fate: done.fate, extra: done.extra, kept: done.kept }).toEqual({
      fate: { sheet: 'stays', contracts: fate },
      extra: [],
      kept: [],
    });
  });
});

describe('the contracts are told by their two keys alone', () => {
  const withKeys = (more: object): string =>
    `${JSON.stringify({ ...contractsDoc(ID_Z), ...more }, null, 2)}\n`;

  it.each<[string, string]>([
    ['a newer format', withKeys({ formatVersion: 99 })],
    ['a byte order mark and CRLF', `\uFEFF${ORPHAN_CONTRACTS.replaceAll('\n', '\r\n')}`],
    ['the schemaId and nothing else', `{"schemaId":"${ID_Z}"}`],
    ['an empty id', withKeys({ id: '' })],
    ['a number for an id', withKeys({ id: 7 })],
    ['the id of A and a space', contractsOf(`${ID_A} `)],
    ['the id of A in capitals', contractsOf(ID_A.toUpperCase())],
    ['constructor', contractsOf('constructor')],
    ['__proto__', contractsOf('__proto__')],
    ['a schemaId of a million letters', contractsOf(`sch_${'z'.repeat(1_000_000)}`)],
  ])('%s', async (_, sheet) => {
    const { fate, extra } = await runDeletion({ sheet, contracts: OWN_CONTRACTS });

    expect({ fate, extra }).toEqual({ fate: { sheet: 'stays', contracts: 'goes' }, extra: [] });
  });
});

describe('the id of the deleted schema holds U+FFFD and still tells the owner', () => {
  const idA = 'sch_\uFFFD';

  it.each<[string, { sheet: string; fate: Fate }]>([
    ['its sheet', { sheet: sheetOf(idA), fate: 'goes' }],
    ['its contracts', { sheet: contractsOf(idA), fate: 'goes' }],
    [
      'its id beside the schemaId of another',
      { sheet: sheetOf(idA, { schemaId: ID_Z }), fate: 'goes' },
    ],
    ['contracts of another schema', { sheet: ORPHAN_CONTRACTS, fate: 'stays' }],
    ['another schemaId with U+FFFD', { sheet: contractsOf('x_\uFFFD'), fate: 'goes' }],
  ])('%s', async (_, { sheet, fate }) => {
    const done = await runDeletion({ idA, sheet, contracts: contractsOf(idA) });

    expect(done.fate).toEqual({ sheet: fate, contracts: 'goes' });
  });
});
