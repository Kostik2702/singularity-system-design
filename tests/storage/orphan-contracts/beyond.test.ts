// @vitest-environment node
// Chains around contracts nobody in the project owns: several deletions, names the file system takes for one, an entry
// that names another file, and a file that is replaced while the application is at work.
import { afterEach, describe, expect, it } from 'vitest';
import { contracts } from '@tests/storage/foreign-file/support';
import { KINDS, cleanup, shop as shopOn } from '@tests/storage/other-branch/support';
import { ok, textAt } from '@tests/storage/stale-project/support';
import {
  ORPHAN,
  SCHEMA_A,
  SCHEMA_B,
  SCHEMA_D,
  SHEET,
  copies,
  deleteElsewhere,
  dropEntry,
  openOver,
} from './window';

afterEach(cleanup);

const THIRD = contracts('sch_third');

it('two deletions in a row leave the contracts of two other schemas', async () => {
  const { world, one } = await openOver(ORPHAN);
  const two = await world.open();

  await world.put(SCHEMA_D.file, THIRD);
  ok(await two.drop(SCHEMA_A.id));
  ok(await two.drop(SCHEMA_D.id));
  const answer = await one.save(SCHEMA_B.id, 'edit');

  expect(answer).toMatchObject({ ok: true, gone: [SCHEMA_A.id, SCHEMA_D.id] });
  expect({
    first: await textAt(world, SHEET),
    second: await textAt(world, SCHEMA_D.file),
    places: (await world.places()).map(([id]) => id),
    copies: await copies(world),
  }).toEqual({ first: ORPHAN, second: THIRD, places: [SCHEMA_B.id, 'sch_e'], copies: [] });
});

it('the contracts of B moved there outlive B and then A', async () => {
  const listed = contracts(SCHEMA_B.id);
  const { world } = await openOver(listed);
  const two = await world.open();

  ok(await two.drop(SCHEMA_B.id));
  ok(await two.drop(SCHEMA_A.id));

  expect(await textAt(world, SHEET)).toBe(listed);
  expect(await world.has(SCHEMA_B.file)).toBe(false);
});

describe.each(KINDS)('[%s] the entry and the file spell one name in two ways', (kind) => {
  it.each<[string, { inEntry: string; onDisk: string; title: string }]>([
    ['the case of letters', { inEntry: 'A.json', onDisk: 'a.json', title: 'A' }],
    [
      'a letter of one sign and of two',
      { inEntry: 'caf\u00E9.json', onDisk: 'cafe\u0301.json', title: 'caf\u00E9' },
    ],
  ])('%s', async (_, { inEntry, onDisk, title }) => {
    const seed = { ...SCHEMA_A, file: `schemas/${inEntry}`, hasContracts: false };
    const world = await shopOn(kind, [seed, SCHEMA_B]);
    const one = await world.open();

    await world.remove(seed.file);
    await world.put(`schemas/${onDisk}`, ORPHAN);
    await deleteElsewhere({ world, one });
    const answer = await one.save(SCHEMA_B.id, 'edit');
    const made = ok(await one.create(title));

    expect(answer).toMatchObject({ ok: true, gone: [SCHEMA_A.id] });
    expect({
      entry: await world.fileOf(SCHEMA_A.id),
      lying: await textAt(world, `schemas/${onDisk}`),
    }).toEqual({ entry: undefined, lying: ORPHAN });
    expect(ok(await one.load(made.schema.id)).id).toBe(made.schema.id);
  });
});

describe('the entry of A is given another file', () => {
  const MOVED = 'schemas/moved.json';
  const renameFile = (file: string) => (all: { id: string }[]) =>
    all.map((entry) => (entry.id === SCHEMA_A.id ? { ...entry, file } : entry)) as never;

  it('where the contracts lie: they stay, the former file too', async () => {
    const { world } = await openOver('{"former":true}');
    const two = await world.open();

    await world.put(MOVED, ORPHAN);
    await world.edit(renameFile(MOVED));
    ok(await two.drop(SCHEMA_A.id));

    expect({ moved: await textAt(world, MOVED), former: await textAt(world, SHEET) }).toEqual({
      moved: ORPHAN,
      former: '{"former":true}',
    });
  });

  it('there and back: the sheet of A goes, the contracts stay', async () => {
    const { world } = await openOver(null);

    await world.put(SHEET, `{"id":"${SCHEMA_A.id}"}`);
    await world.put(MOVED, ORPHAN);
    const two = await world.open();

    await world.edit(renameFile(MOVED));
    ok(await two.save(SCHEMA_B.id, 'edit'));
    await world.edit(renameFile(SHEET));
    ok(await two.drop(SCHEMA_A.id));

    expect(await world.has(SHEET)).toBe(false);
    expect(await textAt(world, MOVED)).toBe(ORPHAN);
  });

  it('a new title that matches the name of the contracts file, and the former title again', async () => {
    const { world, one } = await openOver(null);

    await world.put(
      SHEET,
      await world.get(SCHEMA_B.file).then((text) => text.replaceAll('sch_b', 'sch_a')),
    );
    await world.put(MOVED, ORPHAN);
    ok(await one.rename(SCHEMA_A.id, 'moved'));
    ok(await one.rename(SCHEMA_A.id, SCHEMA_A.name));

    expect({ file: await world.fileOf(SCHEMA_A.id), lying: await textAt(world, MOVED) }).toEqual({
      file: SHEET,
      lying: ORPHAN,
    });
    ok(await one.drop(SCHEMA_A.id));
    expect({ isThere: await world.has(SHEET), lying: await textAt(world, MOVED) }).toEqual({
      isThere: false,
      lying: ORPHAN,
    });
  });
});

describe('the entry came back, then the file is replaced with contracts of another schema', () => {
  it.each([
    ['contracts of A', contracts(SCHEMA_A.id)],
    ['a file without an owner', '<<<<<<< ours\n'],
  ])('over %s', async (_, first) => {
    const { world, one } = await openOver(first);

    await dropEntry(world);
    expect(await one.save(SCHEMA_B.id, 'one')).toMatchObject({ restored: [SCHEMA_A.id] });
    await world.put(SHEET, ORPHAN);
    const kept = await one.save(SCHEMA_B.id, 'two');
    const places = await world.fileOf(SCHEMA_A.id);

    await dropEntry(world);
    const lost = await one.save(SCHEMA_B.id, 'three');

    expect(kept).not.toHaveProperty('gone');
    expect(places).toBe(SHEET);
    expect(lost).toMatchObject({ ok: true, gone: [SCHEMA_A.id] });
    expect({ entry: await world.fileOf(SCHEMA_A.id), lying: await textAt(world, SHEET) }).toEqual({
      entry: undefined,
      lying: ORPHAN,
    });
  });
});

it('the contracts come between the write of project.json and the read of the sheet', async () => {
  const { world } = await openOver(contracts(SCHEMA_A.id));
  const two = await world.open();

  two.storage.before({ op: 'readBytes', ends: SHEET, nth: 1 }, () => world.put(SHEET, ORPHAN));
  ok(await two.drop(SCHEMA_A.id));

  expect(await textAt(world, SHEET)).toBe(ORPHAN);
});
