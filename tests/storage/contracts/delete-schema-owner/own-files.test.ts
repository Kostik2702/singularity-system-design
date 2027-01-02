// @vitest-environment node
// Which files a deletion removes and which stay, by the owner named inside each of them.
import { describe, expect, it, vi } from 'vitest';
import { loadContracts, loadSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import {
  type Content,
  schemaDoc,
  sheetOf,
  sheetWithoutId,
  contractsDoc,
  contractsOf,
  NOT_JSON,
  SCHEMA_A,
  SCHEMA_B,
  SCHEMA_D,
  SHEET_FILE_A,
  CONTRACTS_PATH_A,
  type Files,
  OWN_FILE_B,
  SWAPPED,
  pick,
  concat,
} from './documents';
import { removeWorldsAfterEach, type Kind, createWorld } from './world';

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

describe.each(KINDS)('[%s] what is deleted and what stays', (kind) => {
  it('the files of A and B are swapped: B under the name of A lives, also after a reopen', async () => {
    const world = await createWorld(kind, [SCHEMA_A, SCHEMA_B], SWAPPED);

    await world.drop();
    expect(await world.entries()).toEqual([SCHEMA_B]);
    const left = pick(SWAPPED, [SHEET_FILE_A, 'b.json', 'b.contracts.json']);

    await world.expectOnly(left);
    await world.open();
    expect(await world.entries()).toEqual([SCHEMA_B]);
    await world.expectOnly(left);
  });

  it('an ordinary deletion removes the two files of the schema and nothing else', async () => {
    const backup = 'a.contracts.20261224T102030Z.bak.json';
    const files = {
      ...OWN_FILE_B,
      [SHEET_FILE_A]: sheetOf('sch_a'),
      [CONTRACTS_PATH_A]: contractsOf('sch_a'),
      [backup]: contractsOf('sch_a'),
    };
    const world = await createWorld(kind, [SCHEMA_A, SCHEMA_B], files);

    await world.drop();
    expect(await world.entries()).toEqual([SCHEMA_B]);
    await world.expectOnly({ ...OWN_FILE_B, [backup]: contractsOf('sch_a') });
  });

  it.each<[string, Content, boolean]>([
    ['contracts of A', contractsOf('sch_a'), false],
    ['not JSON', NOT_JSON, false],
    ['contracts of B', contractsOf('sch_b'), true],
  ])('the read of a.json fails, next to it %s', async (_label, contracts, isKept) => {
    const files = {
      ...OWN_FILE_B,
      [SHEET_FILE_A]: sheetOf('sch_a'),
      [CONTRACTS_PATH_A]: contracts,
    };
    const world = await createWorld(kind, [SCHEMA_A, SCHEMA_B], files);

    world.storage.failOn('readBytes', { match: world.path(SHEET_FILE_A), times: Infinity });
    world.storage.failOn('readText', { match: world.path(SHEET_FILE_A), times: Infinity });
    await world.drop();
    const left = isKept ? files : pick(files, [SHEET_FILE_A, ...Object.keys(OWN_FILE_B)]);

    await world.expectOnly(left);
    world.storage.clearFailures();
    await world.open();
    await world.expectOnly(left);
  });

  it.each<[string, Content, boolean]>([
    ['contracts of A', contractsOf('sch_a'), false],
    ['contracts of B', contractsOf('sch_b'), true],
  ])('a folder in the place of a.json, next to it %s', async (_label, contracts, isKept) => {
    const world = await createWorld(kind, [SCHEMA_A, SCHEMA_B], {
      ...OWN_FILE_B,
      [CONTRACTS_PATH_A]: contracts,
    });

    await world.storage.inner.mkdir(world.path(SHEET_FILE_A));
    const inside = world.storage.join(world.path(SHEET_FILE_A), 'keep.txt');

    await world.storage.inner.writeText(inside, 'keep');
    await world.drop();

    const ownFiles = isKept ? [CONTRACTS_PATH_A] : [];

    for (let i = 0; i < 2; i += 1) {
      expect(await world.names()).toEqual(
        [SHEET_FILE_A, ...ownFiles, ...Object.keys(OWN_FILE_B)].sort(),
      );
      expect(await world.storage.inner.readText(inside)).toBe('keep');

      if (isKept) {
        expect(await world.storage.inner.readText(world.path(CONTRACTS_PATH_A))).toBe(contracts);
      }

      await world.open();
    }
  });
});

describe('the pair under the name of the deleted schema', () => {
  // The third column: which of the two files stay
  type Row = [schema: Content | null, contracts: Content | null, left: string[]];
  const pair = async ([schema, contracts, left]: Row, unread: string[] = []) => {
    const files: Files = {
      ...OWN_FILE_B,
      'd.json': sheetOf('sch_d'),
      'd.contracts.json': contractsOf('sch_d'),
    };

    if (schema !== null) {
      files[SHEET_FILE_A] = schema;
    }

    if (contracts !== null) {
      files[CONTRACTS_PATH_A] = contracts;
    }

    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B, SCHEMA_D], files);

    for (const name of unread) {
      world.storage.failOn('readBytes', { match: world.path(name), times: Infinity });
    }

    await world.drop();
    expect(await world.entries()).toEqual([SCHEMA_B, SCHEMA_D]);
    const expected = pick(
      files,
      Object.keys(files).filter((name) => !name.startsWith('a.') || left.includes(name)),
    );

    await world.expectOnly(expected);

    return { world, expected };
  };

  it.each<[string, ...Row]>([
    [
      'schema B | contracts B',
      sheetOf('sch_b'),
      contractsOf('sch_b'),
      [SHEET_FILE_A, CONTRACTS_PATH_A],
    ],
    [
      'schema B | contracts D',
      sheetOf('sch_b'),
      contractsOf('sch_d'),
      [SHEET_FILE_A, CONTRACTS_PATH_A],
    ],
    ['schema B | contracts A', sheetOf('sch_b'), contractsOf('sch_a'), [SHEET_FILE_A]],
    [
      'schema B | contracts sch_gone',
      sheetOf('sch_b'),
      contractsOf('sch_gone'),
      [SHEET_FILE_A, CONTRACTS_PATH_A],
    ],
    ['schema B | not JSON', sheetOf('sch_b'), NOT_JSON, [SHEET_FILE_A, CONTRACTS_PATH_A]],
    [
      'schema B | schemaId with U+FFFD',
      sheetOf('sch_b'),
      contractsOf('sch_\uFFFD'),
      [SHEET_FILE_A, CONTRACTS_PATH_A],
    ],
    ['schema B | no file', sheetOf('sch_b'), null, [SHEET_FILE_A]],
    ['not JSON | contracts B', NOT_JSON, contractsOf('sch_b'), [SHEET_FILE_A, CONTRACTS_PATH_A]],
    [
      'JSON without id | contracts B',
      sheetOf(undefined),
      contractsOf('sch_b'),
      [SHEET_FILE_A, CONTRACTS_PATH_A],
    ],
    [
      'id with U+FFFD | contracts B',
      sheetOf('sch_\uFFFD'),
      contractsOf('sch_b'),
      [SHEET_FILE_A, CONTRACTS_PATH_A],
    ],
  ])('the schema file stays: %s', async (_label, ...row) => {
    const { world, expected } = await pair(row);

    await world.open();
    await world.expectOnly(expected);
  });

  it('the schema file stays: schema B | contracts A that cannot be read', async () => {
    const { world, expected } = await pair(
      [sheetOf('sch_b'), contractsOf('sch_a'), [SHEET_FILE_A, CONTRACTS_PATH_A]],
      [CONTRACTS_PATH_A],
    );

    world.storage.clearFailures();
    await world.open();
    await world.expectOnly(expected);
  });

  it.each<[string, ...Row]>([
    ['schema A | contracts B', sheetOf('sch_a'), contractsOf('sch_b'), [CONTRACTS_PATH_A]],
    ['schema A | not JSON', sheetOf('sch_a'), NOT_JSON, []],
    [
      'schema A | contracts sch_gone',
      sheetOf('sch_a'),
      contractsOf('sch_gone'),
      [CONTRACTS_PATH_A],
    ],
    ['schema A | no file', sheetOf('sch_a'), null, []],
    [
      'schema sch_gone | contracts B',
      sheetOf('sch_gone'),
      contractsOf('sch_b'),
      [SHEET_FILE_A, CONTRACTS_PATH_A],
    ],
    ['schema sch_gone | contracts A', sheetOf('sch_gone'), contractsOf('sch_a'), [SHEET_FILE_A]],
    ['schema sch_gone | not JSON', sheetOf('sch_gone'), NOT_JSON, [SHEET_FILE_A]],
    ['not JSON | contracts A', NOT_JSON, contractsOf('sch_a'), []],
    ['not JSON | contracts sch_gone', NOT_JSON, contractsOf('sch_gone'), [CONTRACTS_PATH_A]],
    ['not JSON | not JSON', NOT_JSON, NOT_JSON, []],
    ['no file | contracts B', null, contractsOf('sch_b'), [CONTRACTS_PATH_A]],
    ['no file | not JSON', null, NOT_JSON, []],
    ['contracts A | schema A', contractsOf('sch_a'), sheetOf('sch_a'), []],
    // The owner is known by the key of the other kind
    ['contracts A | contracts B', contractsOf('sch_a'), contractsOf('sch_b'), [CONTRACTS_PATH_A]],
    ['schema B | schema A', sheetOf('sch_b'), sheetOf('sch_a'), [SHEET_FILE_A]],
  ])(
    'what names another schema stays, what is of the deleted one or of nobody goes: %s',
    async (_label, ...row) => {
      await pair(row);
    },
  );

  it.each<[string, Content]>([
    ['schema A', sheetOf('sch_a')],
    ['not JSON', NOT_JSON],
  ])('the contracts file cannot be read and stays, next to it %s', async (_label, schema) => {
    await pair([schema, contractsOf('sch_a'), [CONTRACTS_PATH_A]], [CONTRACTS_PATH_A]);
  });

  it.each<[string, Content, string[]]>([
    ['the schema of the deleted one | contracts B', sheetOf('sch_\uFFFD'), [CONTRACTS_PATH_A]],
    ['schema B | contracts of the deleted one', sheetOf('sch_b'), [SHEET_FILE_A]],
    [
      'id of the deleted one and schemaId of B | contracts of the deleted one',
      sheetOf('sch_\uFFFD', { schemaId: 'sch_b' }),
      [SHEET_FILE_A],
    ],
    // Another id with U+FFFD is still no owner: the pair rule keeps both
    ['another id with U+FFFD | contracts B', sheetOf('x_\uFFFD'), [SHEET_FILE_A, CONTRACTS_PATH_A]],
  ])('the id of the deleted schema holds U+FFFD: %s', async (label, schema, left) => {
    const contracts = label.endsWith('contracts B')
      ? contractsOf('sch_b')
      : contractsOf('sch_\uFFFD');
    const files = { ...OWN_FILE_B, [SHEET_FILE_A]: schema, [CONTRACTS_PATH_A]: contracts };
    const world = await createWorld('memory', [['sch_\uFFFD', 'schemas/a.json'], SCHEMA_B], files);

    await world.drop('sch_\uFFFD');
    await world.expectOnly(pick(files, [...left, ...Object.keys(OWN_FILE_B)]));
  });
});

describe.each<Kind>(['memory', 'tauri adapter', 'disk'])('[%s] a live owner is seen', (kind) => {
  const big = (): string => {
    const doc = { note: 'x'.repeat(14 * 1024 * 1024), id: 'sch_b' };

    return JSON.stringify(doc);
  };

  it.each<[string, () => Content, string]>([
    ['formatVersion 99', () => sheetOf('sch_b', { formatVersion: 99 }), 'sch_b'],
    ['only the key id', () => '{"id":"sch_b"}', 'sch_b'],
    ['14 MB, id is the last key', big, 'sch_b'],
    ['a BOM', () => concat([0xef, 0xbb, 0xbf], sheetOf('sch_b')), 'sch_b'],
    [
      'bytes that are not UTF-8 in the name of a node',
      () => concat('{"id":"sch_b","nodes":[{"id":"n_1","name":"', [0xff, 0xc3, 0x28], '"}]}'),
      'sch_b',
    ],
    ['id twice, the last is of B', () => '{"id":"sch_a","nodes":[],"id":"sch_b"}', 'sch_b'],
    ['a node has the id sch_a', () => sheetOf('sch_b', { nodes: [{ id: 'sch_a' }] }), 'sch_b'],
    ['U+FFFD in the id of B itself', () => sheetOf('sch_\uFFFD'), 'sch_\uFFFD'],
  ])('%s', async (_label, make, liveId) => {
    const content = make();
    const files = {
      [SHEET_FILE_A]: content,
      [CONTRACTS_PATH_A]: contractsOf('sch_a'),
      'b.json': sheetOf('sch_a'),
    };
    const world = await createWorld(kind, [SCHEMA_A, [liveId, 'schemas/b.json']], files);

    await world.drop();
    await world.expectOnly(pick(files, [SHEET_FILE_A, 'b.json']));
  });
});

describe('a file of the schema itself or of nobody goes with it', () => {
  it.each<[string, Content]>([
    ['schema A, formatVersion 99', sheetOf('sch_a', { formatVersion: 99 })],
    ['schema A, a node has the id sch_b', sheetOf('sch_a', { nodes: [{ id: 'sch_b' }] })],
    ['id twice, the last is of A', '{"id":"sch_b","nodes":[],"id":"sch_a"}'],
    ['not JSON', NOT_JSON],
    ['0 bytes', ''],
    ['null', 'null'],
    ['an array', '[{"id":"sch_b"}]'],
    ['no id, a node has the id sch_b', sheetWithoutId({ nodes: [{ id: 'sch_b' }] })],
    ['id is a number', sheetOf(5)],
    ['id is an array', sheetOf(['sch_b'])],
    ['id is empty', sheetOf('')],
    ['id with a byte that is not UTF-8', concat('{"id":"sch_', [0xff], '"}')],
  ])('%s', async (_label, content) => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], {
      ...OWN_FILE_B,
      [SHEET_FILE_A]: content,
      [CONTRACTS_PATH_A]: contractsOf('sch_a'),
    });

    await world.drop();
    expect(await world.entries()).toEqual([SCHEMA_B]);
    await world.expectOnly(OWN_FILE_B);
  });
});

it.each(['SCH_B', 'sch_b ', 'constructor', '__proto__', 'sch_gone'])(
  'the id %j is compared exactly: neither of A nor of B, the sheet stays',
  async (id) => {
    const files = {
      ...OWN_FILE_B,
      [SHEET_FILE_A]: sheetOf(id),
      [CONTRACTS_PATH_A]: contractsOf('sch_a'),
    };
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], files);

    await world.drop();

    expect(await world.entries()).toEqual([SCHEMA_B]);
    await world.expectOnly(pick(files, [SHEET_FILE_A, ...Object.keys(OWN_FILE_B)]));
  },
);

it('the live schema comes back from the file that was left', async () => {
  const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], SWAPPED);

  await world.drop();
  await world.expectOnly(pick(SWAPPED, [SHEET_FILE_A, 'b.json', 'b.contracts.json']));
  // While its file lies under the name of A, B does not open: the control of the return below
  expect((await loadSchema(world.storage, await world.open(), 'sch_b')).ok).toBe(false);
  await world.storage.inner.remove(world.path('b.json'));
  const left = await world.storage.inner.readBytes(world.path(SHEET_FILE_A));

  await world.storage.inner.remove(world.path(SHEET_FILE_A));
  await world.put('b.json', left);
  const project = await world.open();

  expect(unwrap(await loadSchema(world.storage, project, 'sch_b'))).toEqual(schemaDoc('sch_b'));
  expect(unwrap(await loadContracts({ adapter: world.storage, project }, 'sch_b'))).toEqual({
    kind: 'ours',
    doc: contractsDoc('sch_b'),
  });
});
