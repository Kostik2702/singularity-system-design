// @vitest-environment node
// What the opening of a project leaves of the contracts files of another branch, on memory and on a real disk.
import { afterEach, describe, expect, it } from 'vitest';
import { openProject } from '@/storage/projects';
import { Tap, contractsOf, ok, toJsonText } from '@tests/storage/stale-project/support';
import { backupCopies } from '@tests/storage/stale-project/observe';
import {
  SCHEMA_F,
  FILE_F,
  KINDS,
  SCHEMA_M,
  SCHEMA_O,
  PLACE,
  SHEET,
  bytesAt,
  callsOf,
  checkout,
  cleanup,
  copies,
  expectMine,
  latin,
  pathsOf,
  putBytes,
  read,
  shop,
  theirs,
} from './support';

afterEach(cleanup);
const OPEN = ['readText project.json', 'list .', 'list schemas'];

async function journal(world: Awaited<ReturnType<typeof shop>>, storage = new Tap(world.inner)) {
  ok(await openProject(storage, world.dir));

  return storage.log.map((call) => `${call.op} ${call.path.slice(world.dir.length + 1) || '.'}`);
}

describe.each(KINDS)('%s', (kind) => {
  it('S-1 the project is opened on the other branch and on the first one again', async () => {
    const world = await shop(kind, [SCHEMA_F, SCHEMA_O]);

    await putBytes(world, PLACE, FILE_F);
    const before = await world.snap();

    await checkout(world, [SCHEMA_O]);
    const main = await world.snap();

    expect(main).not.toHaveProperty([SHEET]);
    ok(await openProject(new Tap(world.inner), world.dir));
    expect(await world.snap()).toEqual(main);
    await checkout(world, [SCHEMA_F, SCHEMA_O]);
    const back = await world.open();

    expect((await world.names()).sort()).toEqual(
      Object.keys(before)
        .filter((key) => key.startsWith('schemas/'))
        .map((key) => key.slice(8))
        .sort(),
    );
    expect(await bytesAt(world, PLACE)).toBe(latin(FILE_F));
    const mine = await read(back, SCHEMA_F.id);

    expect(mine.kind === 'ours' && pathsOf(mine.doc)).toEqual([
      '/feature/0',
      '/feature/1',
      '/feature/2',
    ]);
  });

  const OLD = 'schemas/old.contracts.json';

  it.each<[string, string | Uint8Array, string[]?]>([
    ['the contracts of a schema that is not in the project', FILE_F],
    ['the contracts of a schema of the project under another name', theirs(SCHEMA_O.id)],
    ['not JSON', '{не json'],
    ['JSON without `schemaId`', '{"formatVersion":1,"edges":{}}'],
    ['a `schemaId` with U+FFFD', toJsonText(contractsOf('sch_\uFFFD'))],
    ['contracts of a newer format', toJsonText({ ...contractsOf(SCHEMA_F.id), formatVersion: 99 })],
    ['a file whose reading fails', FILE_F],
    [
      'contracts and two copies of them',
      FILE_F,
      [
        'schemas/old.contracts.20261227T090000Z.bak.json',
        'schemas/old.contracts.20261227T090000Z-2.bak.json',
      ],
    ],
  ])('S-2 the opening neither reads nor changes %s', async (label, content, more = []) => {
    const world = await shop(kind, [SCHEMA_O]);

    for (const name of [OLD, ...more]) {
      await putBytes(world, name, content);
    }

    const before = await world.snap();
    const temps = ['schemas/.old.json.abc123.tmp', 'schemas/.old.contracts.json.abc123.tmp'];

    for (const temp of temps) {
      await world.put(temp, 'part');
    }

    const storage = new Tap(world.inner);

    if (label.includes('fails')) {
      for (const op of ['readText', 'readBytes'] as const) {
        storage.break(op, OLD);
      }
    }

    const calls = await journal(world, storage);

    expect(await world.snap()).toEqual(before);
    // The temporary files are removed, and nothing else about contracts is asked
    expect(calls.filter((call) => call.includes('.contracts.'))).toEqual([`remove ${temps[1]}`]);
    expect(calls).toContain(`remove ${temps[0]}`);
  });

  it.each([
    [[PLACE], 'billing-2'],
    [['schemas/Billing.contracts.json'], 'billing-2'],
    [[PLACE, 'schemas/billing-2.contracts.json'], 'billing-3'],
  ])('S-4 a new schema «Billing» goes round %j', async (there, name) => {
    const world = await shop(kind, [SCHEMA_O]);

    for (const one of there) {
      await putBytes(world, one, theirs(SCHEMA_F.id, one));
    }

    const one = await world.open();
    const { id } = ok(await one.create('Billing')).schema;
    const base = await read(one, id);

    expect(base).toEqual({ kind: 'absent' });
    expect(ok(await one.contracts(id, '/new', base as never)).aside).toBeNull();
    expect(await world.fileOf(id)).toBe(`schemas/${name}.json`);
    await expectMine(world, { id, mark: '/new', relativePath: `schemas/${name}.contracts.json` });

    for (const old of there) {
      expect(await bytesAt(world, old)).toBe(latin(theirs(SCHEMA_F.id, old)));
    }

    expect(await backupCopies(world)).toEqual([]);
  });

  it.each<[string, (storage: Tap) => void]>([
    ['the removal of the contracts file fails', (storage) => storage.break('remove', PLACE)],
    ['the contracts file could not be read', (storage) => storage.break('readBytes', PLACE)],
    [
      'the application was closed after project.json was written',
      (storage) => ['remove', 'readBytes'].forEach((op) => storage.break(op as 'remove', '.json')),
    ],
  ])('S-14 %s: what is left is of nobody', async (_label, spoil) => {
    const world = await shop(kind, [SCHEMA_M, SCHEMA_O]);

    await putBytes(world, PLACE, theirs(SCHEMA_M.id));
    const one = await world.open();

    spoil(one.storage);
    ok(await one.drop(SCHEMA_M.id));
    expect((await world.places()).map(([id]) => id)).toEqual([SCHEMA_O.id]);
    const two = await world.open();

    expect(two.fileOf(SCHEMA_M.id)).toBeUndefined();
    expect(await bytesAt(world, PLACE)).toBe(latin(theirs(SCHEMA_M.id)));
    const { id } = ok(await two.create('Billing')).schema;

    expect(two.fileOf(id)).toBe('schemas/billing-2.json');
    expect(await read(two, id)).toEqual({ kind: 'absent' });
    expect(await bytesAt(world, PLACE)).toBe(latin(theirs(SCHEMA_M.id)));
  });

  it('S-24 the contracts of the deleted schema under another name stay', async () => {
    const world = await shop(kind, [SCHEMA_M, SCHEMA_O]);

    await putBytes(world, 'schemas/old.contracts.json', theirs(SCHEMA_M.id));
    await putBytes(world, PLACE, FILE_F);
    const before = await world.snap();

    ok(await (await world.open()).drop(SCHEMA_M.id));
    const again = await world.open();

    expect(again.fileOf(SCHEMA_M.id)).toBeUndefined();
    const after = await world.snap();

    delete before[SHEET];
    expect({ ...after, 'project.json': '' }).toEqual({ ...before, 'project.json': '' });
  });

  it('S-10 the application fell between the copy and the write', async () => {
    const world = await shop(kind, [SCHEMA_M, SCHEMA_O]);

    await putBytes(world, PLACE, FILE_F);
    const one = await world.open();
    const base = await read(one, SCHEMA_M.id);

    // Nothing after the copy reaches the disk
    one.storage.break('writeText', '.json');
    expect(await one.contracts(SCHEMA_M.id, '/m', base as never)).toMatchObject({ ok: false });
    const [first, ...none] = await backupCopies(world);

    expect(none).toEqual([]);
    const two = await world.open();

    expect(await bytesAt(world, PLACE)).toBe(latin(FILE_F));
    expect(await copies(world)).toEqual([latin(FILE_F)]);
    const again = await read(two, SCHEMA_M.id);
    const saved = ok(await two.contracts(SCHEMA_M.id, '/m', again as never));

    expect(saved.aside).not.toBe(world.path(`schemas/${first}`));
    expect(await copies(world)).toEqual([latin(FILE_F), latin(FILE_F)]);
    await expectMine(world, { id: SCHEMA_M.id, mark: '/m' });
  });

  it('S-21 both branches write contracts under one name, nothing is lost', async () => {
    const world = await shop(kind, [SCHEMA_F, SCHEMA_O]);

    await putBytes(world, PLACE, FILE_F);
    await checkout(world, [SCHEMA_M, SCHEMA_O]);
    const main = await world.open();

    ok(await main.contracts(SCHEMA_M.id, '/main', (await read(main, SCHEMA_M.id)) as never));
    const ofMain = (await bytesAt(world, PLACE))!;

    await checkout(world, [SCHEMA_F, SCHEMA_O]);
    const feature = await world.open();

    expect((await read(feature, SCHEMA_F.id)).kind).toBe('leftover');
    ok(await feature.startOver(SCHEMA_F.id));
    ok(await feature.contracts(SCHEMA_F.id, '/new'));
    const ofFeature = (await bytesAt(world, PLACE))!;

    await checkout(world, [SCHEMA_M, SCHEMA_O]);
    await world.open();
    expect((await copies(world)).sort()).toEqual([latin(FILE_F), ofMain].sort());
    expect(await bytesAt(world, PLACE)).toBe(ofFeature);
    await expectMine(world, { id: SCHEMA_F.id, mark: '/new' });
    // By hand: the time and `.bak` go out of the name of the copy
    await checkout(world, [SCHEMA_F, SCHEMA_O]);
    const names = await backupCopies(world);
    const first = names[(await copies(world)).indexOf(latin(FILE_F))]!;

    expect(first.replace(/\.\d{8}T\d{6}Z(-\d+)?\.bak/, '')).toBe('billing.contracts.json');
    await world.remove(PLACE);
    await world.inner.writeBytes(
      world.path(PLACE),
      await world.inner.readBytes(world.path(`schemas/${first}`)),
    );
    const mine = await read(await world.open(), SCHEMA_F.id);

    expect(mine.kind === 'ours' && pathsOf(mine.doc)).toEqual([
      '/feature/0',
      '/feature/1',
      '/feature/2',
    ]);
  });
});

it.each([0, 1, 50])(
  'S-3 %i contracts files of no schema: the opening is three calls',
  async (count) => {
    const world = await shop('memory', [SCHEMA_O]);

    for (let i = 0; i < count; i += 1) {
      await putBytes(world, `schemas/f${i}.contracts.json`, FILE_F);
    }

    expect(await journal(world)).toEqual(OPEN);
  },
);

it('control: the journal of a window sees a read of the contracts', async () => {
  const world = await shop('memory', [SCHEMA_M]);

  await putBytes(world, PLACE, FILE_F);
  const one = await world.open();

  await one.loadContracts(SCHEMA_M.id);
  expect(callsOf(world, one)).toContain(`readText ${PLACE}`);
});
