// @vitest-environment node
// What becomes of the sheet left behind: nothing the application does later touches it or brings the deleted schema
// back because of it, and the schema of the sheet opens once git returns its entry.
import { describe, expect, it } from 'vitest';
import type { KeptFile } from '@/common/types/storage/projects/project';
import { deleteSchema, loadContracts } from '@/storage/projects';
import { whole } from '@tests/storage/foreign-file/support';
import {
  CONTRACTS_PATH,
  NEXT,
  SCHEMA_A,
  SCHEMA_B,
  SHEET,
  copies,
  deleteElsewhere,
  openOver,
  type Shop,
} from '@tests/storage/orphan-contracts/window';
import { at, ok, textAt, without } from '@tests/storage/stale-project/support';
import type { Window } from '@tests/storage/stale-project/support';

const LEFT = whole('sch_z', 'Чужая');
const PLACES = [SHEET, CONTRACTS_PATH];

/** A is deleted from another window, and the sheet of Z stays under `place`; `one` has A in memory still. */
async function openLeft(place = SHEET): Promise<Shop> {
  const isSheet = place === SHEET;
  const shop = await openOver(isSheet ? LEFT : whole(SCHEMA_A.id, SCHEMA_A.name));

  if (!isSheet) {
    await shop.world.put(place, LEFT);
  }

  await deleteElsewhere(shop);
  await expectUntouched(shop, place);

  return shop;
}

async function expectUntouched({ world }: Shop, place = SHEET): Promise<void> {
  const other = place === SHEET ? CONTRACTS_PATH : SHEET;

  expect({
    left: await textAt(world, place),
    other: await textAt(world, other),
    copies: await copies(world),
  }).toEqual({ left: LEFT, other: null, copies: [] });
}

/** Deletes A from the window; gives what was told. */
async function dropTold(one: Window): Promise<KeptFile[]> {
  const told: KeptFile[] = [];

  ok(
    await deleteSchema({ adapter: one.storage, project: one.project }, SCHEMA_A.id, {
      ...at,
      onKept: (file) => told.push(file),
    }),
  );

  return told;
}

describe.each(PLACES)('the sheet was left as %s', (place) => {
  it('a new schema of the same name gets the next file and no contracts', async () => {
    const shop = await openLeft(place);
    const two = await shop.world.open();

    const { schema } = ok(await two.create('a'));
    const read = ok(await loadContracts({ adapter: two.storage, project: two.project }, schema.id));

    expect(await shop.world.fileOf(schema.id)).toBe(NEXT);
    expect(read.kind).toBe('absent');
    await expectUntouched(shop, place);
  });

  it('another window saves B twice: A is gone and does not come back', async () => {
    const shop = await openLeft(place);

    const answers = [
      await shop.one.save(SCHEMA_B.id, 'first'),
      await shop.one.save(SCHEMA_B.id, 'second'),
    ];

    for (const answer of answers) {
      expect(answer).toMatchObject({ ok: true, gone: [SCHEMA_A.id] });
      expect(answer).not.toHaveProperty('restored');
    }

    expect(await shop.world.fileOf(SCHEMA_A.id)).toBeUndefined();
    await expectUntouched(shop, place);
  });

  it('another window saves its edit of A: it goes to the next name', async () => {
    const shop = await openLeft(place);

    ok(await shop.one.save(SCHEMA_A.id, 'mine'));

    expect({
      entry: await shop.world.fileOf(SCHEMA_A.id),
      mark: await shop.world.markIn(SCHEMA_A.id),
    }).toEqual({ entry: NEXT, mark: 'mine' });
    await expectUntouched(shop, place);
  });
});

describe('nobody cleans it up', () => {
  it('the project is opened anew: A is not in the list, the folder is as it was', async () => {
    const shop = await openLeft();
    const before = await shop.world.snap();

    const { project } = await shop.world.open();

    expect(project.manifest.schemas.map(({ id }) => id)).not.toContain(SCHEMA_A.id);
    expect(await shop.world.snap()).toEqual(before);
  });

  it('A is deleted again in the same project: refused before any schema file is read', async () => {
    const shop = await openOver(LEFT);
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

  it('A is deleted from the window that has it in the list still: this window is told too', async () => {
    const shop = await openLeft();

    const told = await dropTold(shop.one);

    expect(told).toStrictEqual([
      { ownerId: 'sch_z', owner: 'Чужая', path: shop.world.path(SHEET) },
    ]);
    await expectUntouched(shop);
  });

  it.each([
    ['its sheet has moved on in memory, nothing is told', { place: SHEET, isTold: false }],
    ['the contracts name is as it was, and it is told', { place: CONTRACTS_PATH, isTold: true }],
  ])('a window that wrote project.json first: %s', async (_, { place, isTold }) => {
    const shop = await openLeft(place);

    ok(await shop.one.rename(SCHEMA_B.id, 'Новое'));
    const told = await dropTold(shop.one);

    expect(told.map(({ path }) => path)).toEqual(isTold ? [shop.world.path(place)] : []);
    await expectUntouched(shop, place);
  });
});

describe('git brings an entry back beside the file', () => {
  it('the entry of Z with this very path: Z opens', async () => {
    const shop = await openLeft();

    await shop.world.edit((all) => [...all, { id: 'sch_z', name: 'Чужая', file: SHEET }]);
    const two = await shop.world.open();

    expect(ok(await two.load('sch_z')).name).toBe('Чужая');
    await expectUntouched(shop);
  });

  it('the entry of Z with a file of its own: Z opens from there, this one stays', async () => {
    const shop = await openLeft();

    await shop.world.put('schemas/z.json', whole('sch_z', 'Из ветки'));
    await shop.world.edit((all) => [
      ...all,
      { id: 'sch_z', name: 'Из ветки', file: 'schemas/z.json' },
    ]);
    const before = await shop.world.snap();
    const two = await shop.world.open();

    expect(ok(await two.load('sch_z')).name).toBe('Из ветки');
    expect(await shop.world.snap()).toEqual(before);
    await expectUntouched(shop);
  });

  it('the entry of A: its opening is refused and names the schema in the file', async () => {
    const shop = await openLeft();

    await shop.world.edit((all) => [...all, { id: SCHEMA_A.id, name: SCHEMA_A.name, file: SHEET }]);

    expect(await shop.one.load(SCHEMA_A.id)).toMatchObject({
      ok: false,
      error: {
        code: 'corrupt',
        path: shop.world.path(SHEET),
        holds: { name: 'Чужая', isListed: false },
      },
    });
    await expectUntouched(shop);
  });
});

describe('the sheets of A and B are swapped, and both are deleted', () => {
  it.each([
    ['A, then B', [SCHEMA_A, SCHEMA_B]],
    ['B, then A', [SCHEMA_B, SCHEMA_A]],
  ])('%s: both sheets stay, both contracts go', async (_, order) => {
    const { world } = await openOver(whole(SCHEMA_A.id, SCHEMA_A.name));
    const two = await world.open();

    await world.swap(SCHEMA_A.file, SCHEMA_B.file);
    const before = await world.snap();

    for (const { id } of order) {
      ok(await two.drop(id));
    }

    const gone = ['project.json', CONTRACTS_PATH, 'schemas/b.contracts.json'];

    expect(without(await world.snap(), 'project.json')).toEqual(without(before, ...gone));
  });
});
