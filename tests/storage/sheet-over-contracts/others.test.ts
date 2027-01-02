// @vitest-environment node
// What the other operations make of a contracts file in place of a sheet: the saves of other diagrams, the opening of
// the project, a creation, a renaming, a deletion, and the save of a diagram that is gone. Outcomes are typed in.
import { describe, expect, it } from 'vitest';
import { openProject, renameSchema } from '@/storage/projects';
import { isNamedByOwnId } from '@/storage/projects/contracts/sweep';
import { at, ok } from '@tests/storage/stale-project/support';
import {
  MANIFEST,
  ORDER_CONTRACTS,
  PAYMENT_CONTRACTS,
  CONTRACTS_NOBODY,
  OWNERLESS,
  SCHEMA_A,
  SCHEMA_B,
  SHEET,
  dropEntry,
  paymentContracts,
  openOver,
  shop,
} from './support';

const PAIR = 'schemas/a.contracts.json';
const NEXT = 'schemas/a-2.json';
const OWN_NAME = 'schemas/a-sch-a.json';

const OF_BOTH: [string, string][] = [
  ['contracts of B', PAYMENT_CONTRACTS],
  ['contracts of A', ORDER_CONTRACTS],
];
const ANY: [string, string][] = [...OF_BOTH, ...OWNERLESS];
const OF_OTHERS: [string, string][] = [
  ['contracts of B', PAYMENT_CONTRACTS],
  ['contracts of nobody', CONTRACTS_NOBODY],
];
const OWN_OR_OWNERLESS: [string, string][] = [['contracts of A', ORDER_CONTRACTS], ...OWNERLESS];

describe('the entry of A is gone', () => {
  it.each(ANY)('%s: its save goes under the next name', async (_, content) => {
    const { world, one } = await openOver(content);

    await dropEntry(world);
    const answer = await one.save(SCHEMA_A.id, 'edit');

    expect(answer).toMatchObject({ ok: true, isLost: true });
    expect({
      file: await world.fileOf(SCHEMA_A.id),
      mark: await world.markIn(SCHEMA_A.id),
      lying: await world.get(SHEET),
    }).toEqual({ file: NEXT, mark: 'edit', lying: content });
  });

  it.each(OF_OTHERS)('%s: a save of B does not bring it back', async (_, content) => {
    const { world, one } = await openOver(content);

    await dropEntry(world);
    const answer = await one.save(SCHEMA_B.id, 'edit');

    expect(answer).toMatchObject({ ok: true, gone: [SCHEMA_A.id] });
    expect(answer).not.toHaveProperty('restored');
    expect({ file: await world.fileOf(SCHEMA_A.id), lying: await world.get(SHEET) }).toEqual({
      file: undefined,
      lying: content,
    });
  });

  it.each(OWN_OR_OWNERLESS)('%s: a save of B brings it back', async (_, content) => {
    const { world, one } = await openOver(content);

    await dropEntry(world);
    const answer = await one.save(SCHEMA_B.id, 'edit');

    expect(answer).toMatchObject({ ok: true, restored: [SCHEMA_A.id] });
    expect(answer).not.toHaveProperty('gone');
    expect({ file: await world.fileOf(SCHEMA_A.id), lying: await world.get(SHEET) }).toEqual({
      file: SHEET,
      lying: content,
    });
  });

  it.each(ANY)('%s under a name made of its id: a save of B does not', async (_, content) => {
    const world = await shop([{ ...SCHEMA_A, file: OWN_NAME }, SCHEMA_B]);
    const one = await world.open();

    expect(isNamedByOwnId({ id: SCHEMA_A.id, file: OWN_NAME })).toBe(true);
    await world.put(OWN_NAME, content);
    await dropEntry(world);
    const answer = await one.save(SCHEMA_B.id, 'edit');

    expect(answer).toMatchObject({ ok: true, gone: [SCHEMA_A.id] });
    expect(answer).not.toHaveProperty('restored');
    expect({ file: await world.fileOf(SCHEMA_A.id), lying: await world.get(OWN_NAME) }).toEqual({
      file: undefined,
      lying: content,
    });
  });
});

it.each(ANY)('two entries name it, %s: the project does not open', async (_, content) => {
  const { world, one } = await openOver(content);

  await world.edit((all) =>
    all.map((entry) => (entry.id === SCHEMA_B.id ? { ...entry, file: SHEET } : entry)),
  );
  const before = await world.snap();

  expect(await openProject(one.storage, world.dir)).toMatchObject({
    ok: false,
    error: { code: 'corrupt', path: world.path(MANIFEST) },
  });
  expect(await world.snap()).toEqual(before);
});

describe('a renaming of A', () => {
  const HOLDS = { name: '', isListed: false };

  it.each<[string, { content: string; code: string; holds: object | undefined }]>([
    ['contracts of B', { content: PAYMENT_CONTRACTS, code: 'corrupt', holds: HOLDS }],
    ['contracts of A', { content: ORDER_CONTRACTS, code: 'corrupt', holds: HOLDS }],
    [
      'newer contracts',
      { content: paymentContracts({ formatVersion: 99 }), code: 'newer_version', holds: undefined },
    ],
    ...OWNERLESS.map(
      ([name, content]) => [name, { content, code: 'corrupt', holds: undefined }] as const,
    ),
  ] as never)('%s: refused in the words it had', async (_, { content, code, holds }) => {
    const { world, one } = await openOver(content);
    const before = await world.snap();
    const place = { adapter: one.storage, project: one.project };

    const answer = await renameSchema(place, { schemaId: SCHEMA_A.id, name: 'New' }, at);

    expect(answer).toMatchObject({ ok: false, error: { code, path: world.path(SHEET) } });
    expect(answer.ok ? undefined : answer.error.holds).toEqual(holds);
    expect(await world.snap()).toEqual(before);
  });
});

describe('a creation goes round a taken name', () => {
  it.each(ANY)('%s in place of the sheet of A', async (_, content) => {
    const { world, one } = await openOver(content);
    const made = ok(await one.create('a'));

    expect({ file: await world.fileOf(made.schema.id), lying: await world.get(SHEET) }).toEqual({
      file: NEXT,
      lying: content,
    });
  });

  it.each(ANY)('%s in a file no entry names', async (_, content) => {
    const { world, one } = await openOver(content, 'schemas/c.json');
    const made = ok(await one.create('c'));

    expect({
      file: await world.fileOf(made.schema.id),
      lying: await world.get('schemas/c.json'),
    }).toEqual({ file: 'schemas/c-2.json', lying: content });
  });
});

describe('a deletion of A', () => {
  it.each([
    ['contracts of B', { content: PAYMENT_CONTRACTS, pair: null, left: PAYMENT_CONTRACTS }],
    ['contracts of A', { content: ORDER_CONTRACTS, pair: null, left: null }],
    ['contracts of nobody', { content: CONTRACTS_NOBODY, pair: null, left: CONTRACTS_NOBODY }],
    ['no owner, the pair is of A', { content: '', pair: ORDER_CONTRACTS, left: null }],
    ['no owner, the pair is of B', { content: '', pair: PAYMENT_CONTRACTS, left: '' }],
    [
      'marks of a conflict, the pair is of A',
      { content: '<<<<<<< a\n', pair: ORDER_CONTRACTS, left: null },
    ],
    ['neither key, the pair is of B', { content: '{}', pair: PAYMENT_CONTRACTS, left: '{}' }],
  ])('%s', async (_, { content, pair, left }) => {
    const { world, one } = await openOver(content);

    if (pair === null) {
      await world.remove(PAIR);
    } else {
      await world.put(PAIR, pair);
    }

    ok(await one.drop(SCHEMA_A.id));
    const isThere = await world.has(SHEET);

    expect(await world.fileOf(SCHEMA_A.id)).toBeUndefined();
    expect(isThere ? await world.get(SHEET) : null).toBe(left);
  });
});

it('a save of B leaves its own contracts under the name of A alone', async () => {
  const { world, one } = await openOver(PAYMENT_CONTRACTS);

  ok(await one.save(SCHEMA_B.id, 'edit'));

  expect(await world.get(SHEET)).toBe(PAYMENT_CONTRACTS);
  expect(await world.markIn(SCHEMA_B.id)).toBe('edit');
});
