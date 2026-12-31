// @vitest-environment node
// The contracts of A are not written and "Start over" does nothing while a contracts file lies in place of its sheet:
// no copy, no half of a linked step. What is told when several things are wrong.
import { describe, expect, it } from 'vitest';
import { ok, schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import {
  MANIFEST,
  ORDER_CONTRACTS,
  PAYMENT_CONTRACTS,
  SCHEMA_A,
  SCHEMA_B,
  SHEET,
  dropEntry,
  paymentContracts,
  openOver,
  refusalOf,
} from './support';
import type { OpenShop } from './support';

const PAIR = 'schemas/a.contracts.json';
const MOVED = 'schemas/moved.json';
const LEAF = toJsonText(schemaOf(SCHEMA_A.id, SCHEMA_A.name, 'only here'));

const ACTS: [string, (shopOver: OpenShop) => Promise<object>][] = [
  ['a write of the contracts', ({ one }) => one.contracts(SCHEMA_A.id, '/new')],
  ['"Start over"', ({ one }) => one.startOver(SCHEMA_A.id)],
];

interface Lying {
  content: string;
  schemaId: string;
  /** In place of the contracts of A; `undefined`: theirs, `null`: no file. */
  pair?: string | null;
  hasManifest?: boolean;
}

const LIES: [string, Lying][] = [
  ['contracts of B', { content: PAYMENT_CONTRACTS, schemaId: SCHEMA_B.id }],
  ['the pair has swapped names', { content: ORDER_CONTRACTS, schemaId: SCHEMA_A.id, pair: LEAF }],
  ['no contracts file', { content: ORDER_CONTRACTS, schemaId: SCHEMA_A.id, pair: null }],
  [
    'a damaged contracts file',
    { content: PAYMENT_CONTRACTS, schemaId: SCHEMA_B.id, pair: '{"formatVersion":1,' },
  ],
  [
    'the pair has swapped names, no project.json',
    { content: ORDER_CONTRACTS, schemaId: SCHEMA_A.id, pair: LEAF, hasManifest: false },
  ],
  ['no project.json', { content: PAYMENT_CONTRACTS, schemaId: SCHEMA_B.id, hasManifest: false }],
];

async function openLying({ content, pair, hasManifest = true }: Lying): Promise<OpenShop> {
  const shopOver = await openOver(content);
  const { world } = shopOver;

  if (pair === null) {
    await world.remove(PAIR);
  } else if (pair !== undefined) {
    await world.put(PAIR, pair);
  }

  if (!hasManifest) {
    await world.remove(MANIFEST);
  }

  return shopOver;
}

describe.each(ACTS)('%s', (_act, act) => {
  it.each(LIES)('%s: refused, every file is as it was', async (_, lying) => {
    const shopOver = await openLying(lying);
    const { world, one } = shopOver;
    const before = await world.snap();
    const answer = await act(shopOver);

    expect(answer).toMatchObject({ ok: false, error: refusalOf(world, lying.schemaId) });
    expect(answer).not.toHaveProperty('error.isSchemaLost');
    expect(await world.snap()).toEqual(before);
    expect(one.storage.log.filter(({ op }) => /^(write|mkdir|remove)/.test(op))).toEqual([]);
  });

  it('the path has moved meanwhile, and contracts lie at the new one: they are kept', async () => {
    const { world, one } = await openOver(toJsonText(schemaOf(SCHEMA_A.id, SCHEMA_A.name)));

    await world.put(MOVED, PAYMENT_CONTRACTS);
    one.storage.before({ op: 'readText', ends: MANIFEST, nth: 2 }, () =>
      world.edit((all) =>
        all.map((entry) => (entry.id === SCHEMA_A.id ? { ...entry, file: MOVED } : entry)),
      ),
    );
    const pair = await world.get(PAIR);
    const answer = await act({ world, one });

    expect(answer).toMatchObject({
      ok: false,
      isWritten: false,
      error: refusalOf(world, SCHEMA_B.id, MOVED),
    });
    // What the first run wrote stays
    expect(await world.get(PAIR)).not.toBe(pair);
    expect(await world.get(MOVED)).toBe(PAYMENT_CONTRACTS);
    expect(await world.has('schemas/moved.contracts.json')).toBe(false);
    expect(await world.fileOf(SCHEMA_A.id)).toBe(MOVED);
  });

  it.each([ORDER_CONTRACTS, PAYMENT_CONTRACTS])(
    'the entry is gone: the diagram is told lost',
    async (content) => {
      const shopOver = await openOver(content);
      const { world } = shopOver;

      await dropEntry(world);
      const before = await world.snap();

      expect(await act(shopOver)).toMatchObject({
        ok: false,
        error: { code: 'schema_not_found', isSchemaLost: true },
      });
      expect(await world.snap()).toEqual(before);
    },
  );
});

describe('several reasons at once, a write of the contracts', () => {
  const NEWER_PAIR = toJsonText({ formatVersion: 99, schemaId: SCHEMA_A.id, edges: {} });

  it.each<[string, (shopOver: OpenShop) => Promise<void>, object]>([
    [
      'another project',
      async ({ world }) =>
        world.put(MANIFEST, toJsonText({ ...(await world.raw()), id: 'prj_other' })),
      { code: 'project_mismatch' },
    ],
    [
      'project.json is not JSON',
      ({ world }) => world.put(MANIFEST, '{oops'),
      { code: 'manifest_unreadable' },
    ],
    [
      'the path is of another entry',
      ({ world }) => world.edit((all) => [...all, { id: 'sch_q', name: 'q', file: PAIR }]),
      { code: 'contracts_path_conflict' },
    ],
    [
      'the contracts file is newer',
      ({ world }) => world.put(PAIR, NEWER_PAIR),
      { code: 'schema_mismatch', path: `/work/proj/${SHEET}`, schemaId: SCHEMA_B.id },
    ],
  ])('%s', async (_, change, error) => {
    const shopOver = await openOver(paymentContracts({}));
    const { world, one } = shopOver;

    await change(shopOver);
    const before = await world.snap();

    expect(await one.contracts(SCHEMA_A.id, '/new')).toMatchObject({ ok: false, error });
    expect(await world.snap()).toEqual(before);
  });
});

it('the sheet is put back: the contracts are written with no copy', async () => {
  const { world, one } = await openOver(PAYMENT_CONTRACTS);

  await one.contracts(SCHEMA_A.id, '/new');
  await world.put(SHEET, LEAF);
  ok(await one.contracts(SCHEMA_A.id, '/new'));

  expect(await world.get(PAIR)).toContain('/new');
  expect((await world.names()).filter((name) => name.includes('.bak.'))).toEqual([]);
});
