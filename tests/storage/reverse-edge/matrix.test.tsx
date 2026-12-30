// SSD-733 B: the matrix of the states of C at the click "Reverse" (architecture.md 3.5 table, reports/SSD-722.md §2
// with the Q5 amendment: C is read always when the file is there) through the REAL handler of the button
// (useSessionCommands.reverseEdge) over a session on the REAL disk. A refusal changes nothing: S and C bytes stay,
// nothing is unsaved, a Save writes neither file.
import { promises as fs } from 'node:fs';
import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorNotice } from '@/common/types/features/editor/screen-notices';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { setup } from './hook';
import { bytes, relativePaths, type World, type WorldOptions } from './support';

afterEach(cleanup);

function stateOf(world: World) {
  return world.open().store.getState();
}

function ends(world: World, id: string) {
  const edge = stateOf(world).schema.edges.find((schemaEdge) => schemaEdge.id === id)!;

  return `${edge.from.node}>${edge.to.node}`;
}

function docDir(world: World) {
  const phase = stateOf(world).contracts;

  return phase.kind === 'ready'
    ? (phase.doc.edges.in?.[0] as { direction?: string } | undefined)?.direction
    : phase.kind;
}

async function diskOf(world: World) {
  const schema = JSON.parse(await fs.readFile(world.schemaAbsolutePath, 'utf8')) as SchemaFile;
  const end = (id: string) => {
    const edge = schema.edges.find((schemaEdge) => schemaEdge.id === id)!;

    return `${edge.from.node}>${edge.to.node}`;
  };

  const doc = await fs
    .readFile(world.contractsAbsolutePath, 'utf8')
    .then((text) => JSON.parse(text) as ContractsFile)
    .catch(() => null);

  return {
    in: end('in'),
    plain: end('plain'),
    cIn: (doc?.edges.in?.[0] as { direction?: string } | undefined)?.direction ?? null,
  };
}

function refusals(report: ReturnType<typeof vi.fn>) {
  return report.mock.calls
    .map(([call]) => (call as EditorNotice | null)?.kind ?? null)
    .filter((kind) => kind !== null);
}

/** The refusal left everything as it was: the step is not in the store, nothing unsaved, a Save writes nothing. */
async function untouched(
  world: World,
  bytesBefore: { schemaText: string; contracts: string | null },
) {
  expect(ends(world, 'in')).toBe('orders>billing');
  expect(ends(world, 'plain')).toBe('order>billing');
  expect(stateOf(world).isDirty).toBe(false);
  world.adapter.writes.length = 0;
  await world.open().persistence.save();
  expect(
    relativePaths(world, world.adapter.writes).filter((entry) => entry === 'S' || entry === 'C'),
  ).toEqual([]);
  expect(await fs.readFile(world.schemaAbsolutePath, 'utf8')).toBe(bytesBefore.schemaText);
  const contracts = await fs.readFile(world.contractsAbsolutePath, 'utf8').catch(() => null);

  expect(contracts).toBe(bytesBefore.contracts);
}

describe('B: the states of C at the click, one by one, on the real disk', () => {
  it('M1 ready, the edge has records: two-part step, held; Save writes C then S, the pair reversed', async () => {
    const { world, report, click } = await setup({ enter: true });

    await click('in');
    expect({ in: ends(world, 'in'), c: docDir(world), refusals: refusals(report) }).toEqual({
      in: 'billing>orders',
      c: 'backward',
      refusals: [],
    });
    await world.open().persistence.save();
    const writes = relativePaths(world, world.adapter.writes);

    expect(writes.indexOf('C')).toBeGreaterThanOrEqual(0);
    expect(writes.indexOf('C')).toBeLessThan(writes.indexOf('S'));
    expect(await diskOf(world)).toEqual({
      in: 'billing>orders',
      plain: 'order>billing',
      cIn: 'backward',
    });
  });

  it('M2 ready, the edge has no records: a schema-only step; Save writes S, the C bytes stay', async () => {
    const { world, report, click } = await setup({ enter: true });
    const contractsBefore = (await bytes(world)).contracts;

    await click('plain');
    expect({
      plain: ends(world, 'plain'),
      refusals: refusals(report),
      c: stateOf(world).hasUnsavedContracts,
    }).toEqual({ plain: 'billing>order', refusals: [], c: false });
    await world.open().persistence.save();
    expect(relativePaths(world, world.adapter.writes)).not.toContain('C');
    expect(await diskOf(world)).toEqual({
      in: 'orders>billing',
      plain: 'billing>order',
      cIn: 'forward',
    });
    expect(await fs.readFile(world.contractsAbsolutePath, 'utf8')).toBe(contractsBefore);
  });

  it('M3 unloaded, index > 0: the loader reads C, two-part step, C is held (FR-134); Save -> reversed pair', async () => {
    const { world, report, click, reads } = await setup({ enter: false });

    expect(stateOf(world).contracts.kind).toBe('unloaded');
    await click('in');
    expect({
      in: ends(world, 'in'),
      c: docDir(world),
      reads: reads(),
      refusals: refusals(report),
    }).toEqual({ in: 'billing>orders', c: 'backward', reads: 1, refusals: [] });
    await world.open().persistence.save();
    expect(await diskOf(world)).toEqual({
      in: 'billing>orders',
      plain: 'order>billing',
      cIn: 'backward',
    });
    expect(stateOf(world).contracts.kind).toBe('ready');
  });

  it('M4 unloaded, index 0, no records (Q5): C IS read, a schema-only step, C released by В-4; C bytes stay', async () => {
    const { world, report, click, reads } = await setup({ enter: false });
    const contractsBefore = (await bytes(world)).contracts;

    await click('plain');
    expect({
      plain: ends(world, 'plain'),
      in: ends(world, 'in'),
      reads: reads(),
      phase: stateOf(world).contracts.kind,
      refusals: refusals(report),
    }).toEqual({
      plain: 'billing>order',
      in: 'orders>billing',
      reads: 1,
      phase: 'unloaded',
      refusals: [],
    });
    await world.open().persistence.save();
    expect(relativePaths(world, world.adapter.writes)).not.toContain('C');
    expect(await fs.readFile(world.contractsAbsolutePath, 'utf8')).toBe(contractsBefore);
  });

  it('M5 unloaded, index 0 in S but records in C (С-26): C is read and both parts are reversed', async () => {
    const zero = (schema: SchemaFile): SchemaFile => ({
      ...schema,
      edges: schema.edges.map((edge) => (edge.id === 'in' ? { ...edge, contractCount: 0 } : edge)),
    });
    const { world, report, click } = await setup({
      enter: false,
      before: async ({ schemaAbsolutePath }) => {
        // the index of `in` in S is wrong (0) while C keeps its record: the file is edited from outside
        const schema = JSON.parse(await fs.readFile(schemaAbsolutePath, 'utf8')) as SchemaFile;

        await fs.writeFile(schemaAbsolutePath, JSON.stringify(zero(schema), null, 2), 'utf8');
      },
    });

    await click('in');
    expect({ in: ends(world, 'in'), c: docDir(world), refusals: refusals(report) }).toEqual({
      in: 'billing>orders',
      c: 'backward',
      refusals: [],
    });
    await world.open().persistence.save();
    expect(await diskOf(world)).toEqual({
      in: 'billing>orders',
      plain: 'order>billing',
      cIn: 'backward',
    });
  });

  const blocked: [string, WorldOptions['before'], string][] = [
    [
      'corrupt',
      async ({ contractsAbsolutePath }) => fs.writeFile(contractsAbsolutePath, '{ broken', 'utf8'),
      'reverseBlocked',
    ],
    [
      'io',
      async ({ adapter, contractsAbsolutePath }) => {
        adapter.failRead = (path) => path === contractsAbsolutePath;
      },
      'reverseBlocked',
    ],
    [
      'newer_version',
      async ({ contractsAbsolutePath }) => {
        const contract = JSON.parse(await fs.readFile(contractsAbsolutePath, 'utf8')) as Record<
          string,
          unknown
        >;

        await fs.writeFile(
          contractsAbsolutePath,
          JSON.stringify({ ...contract, formatVersion: 999 }, null, 2),
          'utf8',
        );
      },
      'reverseNewerVersion',
    ],
  ];

  for (const [code, before, notice] of blocked) {
    it(`M6 blocked ${code}: refused for an edge with records AND without (Q5); S and C bytes untouched`, async () => {
      const { world, report, click } = await setup({ enter: false, before });
      const bytesBefore = await bytes(world);

      await click('in');
      await click('plain');
      expect(stateOf(world).contracts).toMatchObject({ kind: 'blocked', block: { code } });
      expect(refusals(report)).toEqual([notice, notice]);

      if (notice === 'reverseBlocked') {
        const reported = report.mock.calls[0]![0] as { path?: string };

        expect(reported.path).toContain('.contracts.json');
      }

      await untouched(world, bytesBefore);
    });
  }

  it('M8 blocked corrupt: every click is a new read (blocked -> loading); still blocked -> refused', async () => {
    const { world, click, reads } = await setup({ enter: false, before: blocked[0]![1] });

    await click('in');
    await click('in');
    expect({ reads: reads(), kind: stateOf(world).contracts.kind }).toEqual({
      reads: 2,
      kind: 'blocked',
    });
  });

  it('M9 no C file, index > 0 (missing): refused, no C file appears, S untouched', async () => {
    const { world, report, click } = await setup({
      enter: false,
      before: async ({ contractsAbsolutePath }) => fs.rm(contractsAbsolutePath),
    });
    const schemaBefore = await fs.readFile(world.schemaAbsolutePath, 'utf8');

    await click('in');
    expect(stateOf(world).contracts).toMatchObject({ kind: 'blocked', block: { code: 'missing' } });
    expect(refusals(report)).toEqual(['reverseBlocked']);
    await untouched(world, { schemaText: schemaBefore, contracts: null });
  });

  it('M10 no C file, every index 0 (absent): a schema-only step and release; no C file appears', async () => {
    const noIndex = (schema: SchemaFile): SchemaFile => ({
      ...schema,
      edges: schema.edges.map((edge) => {
        const copy = { ...edge };

        delete copy.contractCount;

        return copy;
      }),
    });
    const { world, report, click } = await setup({ enter: false, doc: null, schema: noIndex });

    await click('plain');
    expect({
      plain: ends(world, 'plain'),
      phase: stateOf(world).contracts.kind,
      refusals: refusals(report),
    }).toEqual({ plain: 'billing>order', phase: 'unloaded', refusals: [] });
    await world.open().persistence.save();
    expect(relativePaths(world, world.adapter.writes)).not.toContain('C');
    expect(await fs.readFile(world.contractsAbsolutePath, 'utf8').catch(() => null)).toBeNull();
    expect((await diskOf(world)).plain).toBe('billing>order');
  });

  it('M11 contracts of an unknown form on the edge (Q2): refused whole, nothing changes, C released', async () => {
    const unknown = (doc: ContractsFile): ContractsFile => ({
      ...doc,
      edges: { ...doc.edges, in: [{ id: 'u1', form: 'telepathy', name: 'X' } as never] },
    });
    const { world, report, click } = await setup({ enter: false, doc: unknown });
    const bytesBefore = await bytes(world);

    await click('in');
    expect(refusals(report)).toEqual(['reverseUnknownForm']);
    expect(stateOf(world).contracts.kind).toBe('unloaded');
    await untouched(world, bytesBefore);
  });
});
