// @vitest-environment node
// What becomes of the contracts left in place of the sheet of a deleted schema: nothing the application does later
// touches them, and git may bring either schema back beside them.
import { describe, expect, it } from 'vitest';
import { loadContracts } from '@/storage/projects';
import { whole } from '@tests/storage/foreign-file/support';
import { ok, textAt } from '@tests/storage/stale-project/support';
import {
  CONTRACTS_PATH,
  NEXT,
  ORPHAN,
  SCHEMA_A,
  SCHEMA_B,
  SHEET,
  copies,
  deleteElsewhere,
  openOver,
} from './window';
import type { Shop } from './window';

/** A is deleted from another window; `one` has it in memory still. */
async function openLeft(): Promise<Shop> {
  const shop = await openOver(ORPHAN);

  await deleteElsewhere(shop);

  return shop;
}

async function expectUntouched({ world }: Shop): Promise<void> {
  expect({ lying: await textAt(world, SHEET), copies: await copies(world) }).toEqual({
    lying: ORPHAN,
    copies: [],
  });
}

describe('the file that was left is touched by nobody', () => {
  it('the project is opened anew: A is not in the list', async () => {
    const shop = await openLeft();
    const before = await shop.world.snap();

    const { project } = await shop.world.open();

    expect(project.manifest.schemas.map(({ id }) => id)).not.toContain(SCHEMA_A.id);
    expect(await shop.world.snap()).toEqual(before);
    await expectUntouched(shop);
  });

  it('a new schema of the same name gets the next file and no contracts', async () => {
    const shop = await openLeft();
    const two = await shop.world.open();

    const { schema } = ok(await two.create('a'));
    const read = ok(await loadContracts({ adapter: two.storage, project: two.project }, schema.id));

    expect(await shop.world.fileOf(schema.id)).toBe(NEXT);
    expect(read.kind).toBe('absent');
    await expectUntouched(shop);
  });

  it('A is deleted again in the same project: refused before any schema file is read', async () => {
    const shop = await openOver(ORPHAN);
    const two = await shop.world.open();

    ok(await two.drop(SCHEMA_A.id));
    two.storage.log = [];

    expect(await two.drop(SCHEMA_A.id)).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found' },
    });
    expect(two.storage.log.filter(({ path }) => path.includes('/schemas'))).toEqual([]);
    await expectUntouched(shop);
  });

  it('A is deleted from the window that has it in the list still', async () => {
    const shop = await openLeft();

    ok(await shop.one.drop(SCHEMA_A.id));

    expect(await shop.world.fileOf(SCHEMA_A.id)).toBeUndefined();
    await expectUntouched(shop);
  });
});

describe('git brings an entry back beside the file', () => {
  it('the schema of the contracts opens and has none: nobody picks them from there', async () => {
    const shop = await openLeft();
    const { world } = shop;

    await world.put('schemas/z.json', whole('sch_gone', 'Возврат'));
    await world.edit((all) => [
      ...all,
      { id: 'sch_gone', name: 'Возврат', file: 'schemas/z.json' },
    ]);
    const two = await world.open();

    expect(ok(await two.load('sch_gone')).id).toBe('sch_gone');
    expect(ok(await two.loadContracts('sch_gone')).kind).toBe('absent');
    await expectUntouched(shop);
  });

  it('A comes back with no sheet: its opening and its save are refused, no file changes', async () => {
    const shop = await openLeft();
    const { world, one } = shop;

    await world.edit((all) => [...all, { id: SCHEMA_A.id, name: SCHEMA_A.name, file: SHEET }]);
    const before = await world.snap();

    expect(await one.load(SCHEMA_A.id)).toMatchObject({
      ok: false,
      error: { path: world.path(SHEET), holds: { name: '', isListed: false } },
    });
    expect(await one.save(SCHEMA_A.id, 'edit')).toMatchObject({
      ok: false,
      error: { code: 'schema_mismatch', path: world.path(SHEET), schemaId: 'sch_gone' },
    });
    expect(await world.snap()).toEqual(before);
  });
});

it('the lost A goes to the next name with its contracts, both old files stay', async () => {
  const shop = await openLeft();
  const { world, one } = shop;

  await world.put(CONTRACTS_PATH, 'left by git');
  ok(await one.save(SCHEMA_B.id, 'edit'));
  ok(await one.save(SCHEMA_A.id, 'mine'));
  ok(await one.contracts(SCHEMA_A.id, '/mine', { kind: 'absent' }));

  expect({
    entry: await world.fileOf(SCHEMA_A.id),
    mark: await world.markIn(SCHEMA_A.id),
    beside: await textAt(world, CONTRACTS_PATH),
    hasOwnContracts: (await world.get('schemas/a-2.contracts.json')).includes('/mine'),
  }).toEqual({ entry: NEXT, mark: 'mine', beside: 'left by git', hasOwnContracts: true });
  await expectUntouched(shop);
});
