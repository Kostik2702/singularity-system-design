// @vitest-environment node
// `saveContracts` over a file with contracts of an edge the caller does not know. X has the edge `e_1`; `e_9` lies in
// the file alone.
import { expect, it } from 'vitest';
import type {
  ContractsBase,
  OwnContractsBase,
} from '@/common/types/storage/projects/contracts/contracts';
import { contractsFileOf, saveContracts } from '@/storage/projects';
import { latin } from '@tests/storage/other-branch/support';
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

interface Script {
  /** What the window says it knows: its entry base by default. */
  base?: (entry: OwnContractsBase) => ContractsBase;
  /** What another program puts at the path after the window entered. */
  then?: string;
}

async function write(world: World, { base = (entry) => entry, then }: Script = {}) {
  const one = await world.open();
  const entry = one.ours(SCHEMA_X.id) as OwnContractsBase;

  if (then !== undefined) {
    await world.put(CONTRACTS_PATH_X, then);
  }

  const result = await saveContracts(
    { adapter: one.storage, project: one.project },
    { schemaId: SCHEMA_X.id, doc: MINE, base: base(entry) },
    { ...at, known: KNOWN },
  );
  const onFile = one.storage.log.filter((call) => call.path.endsWith(CONTRACTS_PATH_X));
  const snap = await world.snap();

  return {
    result,
    journal: onFile.map((call) => call.op),
    copies: Object.keys(snap)
      .filter((key) => key.endsWith('.bak.json'))
      .map((key) => snap[key]!),
    file: snap[CONTRACTS_PATH_X],
  };
}

/** A window that saw contracts of other edges when it read the file (`hasDropped`). */
function sawDropped(entry: OwnContractsBase): ContractsBase {
  return { ...entry, hasDropped: true };
}

const DONE = latin(toJsonText(MINE));

it('the window saw a lying edge: the copy is the bytes on the disk, though the mark is the same', async () => {
  const world = await memoryWorld();
  const there = `\uFEFF${lying({ e_9: list('ї') }, { 'x-team': 'a' }).replaceAll('\n', '\r\n')}`;

  await world.put(CONTRACTS_PATH_X, there);
  const { result, copies, file, journal } = await write(world, { base: sawDropped });

  expect(result).toMatchObject({ ok: true, value: { hasDropped: true } });
  expect(result.ok && result.value.aside).toMatch(
    /\/schemas\/x\.contracts\.20261225T100000Z\.bak\.json$/,
  );
  expect(copies).toEqual([latin(there)]);
  expect(file).toBe(DONE);
  expect(journal).toEqual(['fileMark', 'readBytes', 'fileMark', 'writeText', 'fileMark']);
});

it.each<[string, object, number]>([
  ['no lying edge', {}, 0],
  ['its list is empty', { e_9: [] }, 0],
  ['contracts of an edge the session has had', { e_2: list('c_2') }, 1],
])('the file is read after another program wrote it, %s', async (_what, edges, made) => {
  const world = await memoryWorld();
  const there = lying(edges);

  // Other spaces: the mark differs even where the content does not
  const { result, copies, file, journal } = await write(world, { then: `${there}\n` });

  expect(result).toMatchObject({ ok: true });
  expect(result.ok && result.value.hasDropped).toBeFalsy();
  expect(copies).toEqual(Array(made).fill(latin(`${there}\n`)));
  expect(file).toBe(DONE);
  expect(journal.filter((op) => op === 'readBytes')).toHaveLength(1);
});

it('no lying edge seen and the same mark: the file is not read', async () => {
  const world = await memoryWorld();
  const { result, journal, copies } = await write(world);

  expect(result.ok).toBe(true);
  expect(journal).toEqual(['fileMark', 'writeText', 'fileMark']);
  expect(copies).toEqual([]);
});

interface UnrecordedCase {
  edges: object;
  base: (entry: OwnContractsBase) => ContractsBase;
  copies: number;
}

it.each<[string, UnrecordedCase]>([
  ['with a lying edge: a copy', { edges: { e_9: list('c_9') }, base: sawDropped, copies: 1 }],
  [
    'without one: the file is not read for the write, no copy',
    { edges: {}, base: (entry) => entry, copies: 0 },
  ],
])(
  'no record of the schema and no sheet (`unrecorded`), %s',
  async (_what, { edges, base, copies }) => {
    const world = await memoryWorld();
    const there = lying(edges);

    await world.put(CONTRACTS_PATH_X, there);
    const one = await world.open();

    await world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
    await world.remove(SCHEMA_X.file);
    one.storage.log = [];
    const result = await saveContracts(
      { adapter: one.storage, project: one.project },
      {
        schemaId: SCHEMA_X.id,
        doc: MINE,
        base: base(one.ours(SCHEMA_X.id) as OwnContractsBase),
      },
      { ...at, known: KNOWN },
    );

    expect(result).toMatchObject({ ok: true, isLost: true });
    // The look that tells the contracts lie there without their sheet, and the one before a copy
    expect(
      one.storage.log.filter(
        (call) => call.path.endsWith(CONTRACTS_PATH_X) && call.op.startsWith('read'),
      ),
    ).toHaveLength(1 + copies);
    const snap = await world.snap();
    const made = Object.keys(snap).filter((key) => key.endsWith('.bak.json'));

    expect(made.map((name) => snap[name])).toEqual(Array(copies).fill(latin(there)));
    expect(snap[CONTRACTS_PATH_X]).toBe(DONE);
  },
);

it.each([
  ['a newer format', lying({ e_9: list('c_9') }, { formatVersion: 99 }), 'newer_version'],
  ['another schema of the project', toJsonText(contractsOf(SCHEMA_Z.id)), 'schema_mismatch'],
])(
  'the window saw a lying edge and %s lies there now: refused, the file is whole',
  async (_, there, code) => {
    const world = await memoryWorld();

    const { result, copies, file } = await write(world, { base: sawDropped, then: there });

    expect(result).toMatchObject({ ok: false, isWritten: false, error: { code } });
    expect(copies).toEqual([]);
    expect(file).toBe(latin(there));
  },
);

it('a large file of the same length that differs at its very end is judged anew', async () => {
  const world = await memoryWorld();
  // More than one piece of the comparison, and the edges differ in the last one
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
  await world.put(CONTRACTS_PATH_X, known);
  const { copies, file } = await write(world, { then: other });

  expect(copies).toHaveLength(1);
  expect(copies[0] === latin(other)).toBe(true);
  expect(file).toBe(DONE);
});
