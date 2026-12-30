// @vitest-environment node
// SSD-893 (tester): `saveContracts` over a file with contracts of an edge that the caller does not know (S-3, S-9, G-15,
// G-16, G-17 of the ticket). X has the edge `e_1`; `e_9` lies in the file alone.
import { expect, it } from 'vitest';
import type { ContractsBase } from '@/common/types/storage/contracts';
import { contractsFileOf, saveContracts } from '@/storage/projects';
import { SCHEMA_X, SCHEMA_Z, at, contractsOf, memoryWorld, toJsonText } from './support';
import type { World } from './support';

const CONTRACTS_PATH_X = contractsFileOf(SCHEMA_X.file);
const KNOWN: ReadonlySet<string> = new Set(['e_1', 'e_2']);

function list(id: string, title = id) {
  return [{ id, form: 'http', method: 'GET', path: '/p', title }];
}

function lying(edges: object = { e_9: list('c_9') }, more: object = {}) {
  return toJsonText({
    formatVersion: 1,
    schemaId: SCHEMA_X.id,
    edges: { ...contractsOf(SCHEMA_X.id).edges, ...edges },
    ...more,
  });
}

const MINE = contractsOf(SCHEMA_X.id, '/mine');

function latin(content: string) {
  return Buffer.from(content, 'utf8').toString('latin1');
}

async function write(
  world: World,
  base: ContractsBase,
  known: ReadonlySet<string> | undefined = KNOWN,
) {
  const one = await world.open();
  const told: [string, boolean][] = [];
  const result = await saveContracts(
    { adapter: one.storage, project: one.project },
    { schemaId: SCHEMA_X.id, doc: MINE, base },
    {
      ...at,
      known,
      onFile: (content, dropped) => told.push([content, dropped]),
    },
  );
  const calls = one.storage.log.map(
    (call) => `${call.op} ${call.path.slice(world.dir.length + 1)}`,
  );
  const snap = await world.snap();

  return {
    result,
    told,
    reads: calls.filter(
      (call) => call === `readBytes ${CONTRACTS_PATH_X}` || call === `readText ${CONTRACTS_PATH_X}`,
    ).length,
    copies: Object.keys(snap)
      .filter((key) => key.endsWith('.bak.json'))
      .map((key) => snap[key]!),
    file: snap[CONTRACTS_PATH_X],
  };
}

const OURS: ContractsBase = { kind: 'ours', file: CONTRACTS_PATH_X };
const DONE = latin(toJsonText(MINE));

it('the window remembers a lying edge: the copy is the bytes on the disk, the answer names it and says why', async () => {
  const world = await memoryWorld();
  const there = `\uFEFF${lying({ e_9: list('ї') }, { 'x-team': 'a' }).replaceAll('\n', '\r\n')}`;

  await world.put(CONTRACTS_PATH_X, there);
  const seen = { text: 'another text', hasDropped: false };
  const { result, told, copies, file, reads } = await write(world, { kind: 'unsure', seen });

  expect(result).toMatchObject({ ok: true, value: { hasDropped: true } });
  expect(result.ok && result.value.aside).toMatch(
    /\/schemas\/x\.contracts\.20261225T100000Z\.bak\.json$/,
  );
  expect(copies).toEqual([latin(there)]);
  expect(file).toBe(DONE);
  expect(reads).toBe(1);
  expect(told).toEqual([
    [there.slice(1), true],
    [toJsonText(MINE), false],
  ]);
});

it.each<[string, object]>([
  ['no lying edge', {}],
  ['its list is empty', { e_9: [] }],
  ['the edge is one the session has had', { e_2: list('c_2') }],
])('the file is read, nothing to erase - %s: no copy', async (_what, edges) => {
  const world = await memoryWorld();

  await world.put(CONTRACTS_PATH_X, lying(edges));
  const { result, copies, file } = await write(world, { kind: 'unsure' });

  expect(result).toMatchObject({ ok: true, value: { aside: null } });
  expect(result.ok && result.value.hasDropped).toBeFalsy();
  expect(copies).toEqual([]);
  expect(file).toBe(DONE);
});

it('base `ours`: the file is not read, as before', async () => {
  const world = await memoryWorld();
  const { result, reads, copies } = await write(world, OURS);

  expect(result.ok).toBe(true);
  expect(reads).toBe(0);
  expect(copies).toEqual([]);
});

it.each<[string, object, number]>([
  ['with a lying edge: a copy', { e_9: list('c_9') }, 1],
  ['without one: one read more and no copy', {}, 0],
])('no record of the schema and no sheet (`unrecorded`), %s', async (_what, edges, copies) => {
  const world = await memoryWorld();
  const there = lying(edges);

  await world.put(CONTRACTS_PATH_X, there);
  const one = await world.open();

  await world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
  await world.remove(SCHEMA_X.file);
  one.storage.log = [];
  const result = await saveContracts(
    { adapter: one.storage, project: one.project },
    { schemaId: SCHEMA_X.id, doc: MINE, base: OURS },
    { ...at, known: KNOWN },
  );

  expect(result).toMatchObject({ ok: true, isLost: true });
  // the look that tells the contracts lie there without their sheet (G-26), and the one before the write (G-15)
  expect(
    one.storage.log.filter(
      (call) => call.path.endsWith(CONTRACTS_PATH_X) && call.op.startsWith('read'),
    ),
  ).toHaveLength(2);
  const snap = await world.snap();
  const made = Object.keys(snap).filter((key) => key.endsWith('.bak.json'));

  expect(made.map((name) => snap[name])).toEqual(Array(copies).fill(latin(there)));
  expect(snap[CONTRACTS_PATH_X]).toBe(DONE);
});

it.each([
  ['a newer format', lying({ e_9: list('c_9') }, { formatVersion: 99 }), 'newer_version'],
  ['another schema of the project', toJsonText(contractsOf(SCHEMA_Z.id)), 'schema_mismatch'],
])(
  'the window remembers a lying edge and %s lies there: refused, the file is whole',
  async (_, there, code) => {
    const world = await memoryWorld();

    await world.put(CONTRACTS_PATH_X, there);
    const seen = { text: lying(), hasDropped: true };
    const { result, copies, file } = await write(world, { kind: 'unsure', seen });

    expect(result).toMatchObject({ ok: false, isWritten: false, error: { code } });
    expect(copies).toEqual([]);
    expect(file).toBe(latin(there));
  },
);

it('a large file of the same length that differs at its very end is judged anew', async () => {
  const world = await memoryWorld();
  // more than one piece of the comparison, and the edges differ in the last one
  const big = {
    e_1: Array.from({ length: 12_000 }, (_, i) => list(`c_${i}`, 't'.repeat(60))[0]!),
  };
  const [known, other] = [
    lying({ ...big, e_2: list('last') }),
    lying({ ...big, e_9: list('last') }),
  ];

  expect(other).toHaveLength(known.length);
  expect(known.length).toBeGreaterThan(1 << 20);
  expect(other.lastIndexOf('"e_9"')).toBeGreaterThan(1 << 20);
  await world.put(CONTRACTS_PATH_X, other);
  const { copies, file } = await write(world, {
    kind: 'unsure',
    seen: { text: known, hasDropped: false },
  });

  expect(copies).toHaveLength(1);
  expect(copies[0] === latin(other)).toBe(true);
  expect(file).toBe(DONE);
});
