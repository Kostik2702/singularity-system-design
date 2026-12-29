// @vitest-environment node
// SSD-804 (tester): S-1 ... S-4, S-10, S-14, S-21, S-24: what the opening of a project leaves of the contracts files of
// another branch, on the memory storage and on a real disk.
import { afterEach, describe, expect, it } from 'vitest';
import { openProject } from '@/storage/projects';
import { Tap, contractsOf, ok, text } from '@tests/storage/stale-project/support';
import {
  F,
  FILE_F,
  KINDS,
  M,
  O,
  PLACE,
  SHEET,
  bytesAt,
  callsOf,
  checkout,
  cleanup,
  copies,
  copyNames,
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
const journal = async (w: Awaited<ReturnType<typeof shop>>, st = new Tap(w.inner)) => {
  ok(await openProject(st, w.dir));

  return st.log.map((c) => `${c.op} ${c.path.slice(w.dir.length + 1) || '.'}`);
};

describe.each(KINDS)('%s', (kind) => {
  it('S-1 the project is opened on the other branch and on the first one again', async () => {
    const w = await shop(kind, [F, O]);

    await putBytes(w, PLACE, FILE_F);
    const before = await w.snap();

    await checkout(w, [O]);
    const main = await w.snap();

    expect(main).not.toHaveProperty([SHEET]);
    ok(await openProject(new Tap(w.inner), w.dir));
    expect(await w.snap()).toEqual(main);
    await checkout(w, [F, O]);
    const back = await w.open();

    expect((await w.names()).sort()).toEqual(
      Object.keys(before)
        .filter((n) => n.startsWith('schemas/'))
        .map((n) => n.slice(8))
        .sort(),
    );
    expect(await bytesAt(w, PLACE)).toBe(latin(FILE_F));
    const mine = await read(back, F.id);

    expect(mine.kind === 'ours' && pathsOf(mine.doc)).toEqual([
      '/feature/0',
      '/feature/1',
      '/feature/2',
    ]);
  });

  const OLD = 'schemas/old.contracts.json';

  it.each<[string, string | Uint8Array, string[]?]>([
    ['the contracts of a schema that is not in the project', FILE_F],
    ['the contracts of a schema of the project under another name', theirs(O.id)],
    ['not JSON', '{не json'],
    ['JSON without `schemaId`', '{"formatVersion":1,"edges":{}}'],
    ['a `schemaId` with U+FFFD', text(contractsOf('sch_\uFFFD'))],
    ['contracts of a newer format', text({ ...contractsOf(F.id), formatVersion: 99 })],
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
    const w = await shop(kind, [O]);

    for (const name of [OLD, ...more]) {
      await putBytes(w, name, content);
    }

    const before = await w.snap();
    const temps = ['schemas/.old.json.abc123.tmp', 'schemas/.old.contracts.json.abc123.tmp'];

    for (const temp of temps) {
      await w.put(temp, 'part');
    }

    const st = new Tap(w.inner);

    if (label.includes('fails')) {
      for (const op of ['readText', 'readBytes'] as const) {
        st.break(op, OLD);
      }
    }

    const calls = await journal(w, st);

    expect(await w.snap()).toEqual(before);
    // the temporary files are removed, and nothing else about contracts is asked
    expect(calls.filter((c) => c.includes('.contracts.'))).toEqual([`remove ${temps[1]}`]);
    expect(calls).toContain(`remove ${temps[0]}`);
  });

  it.each([
    [[PLACE], 'billing-2'],
    [['schemas/Billing.contracts.json'], 'billing-2'],
    [[PLACE, 'schemas/billing-2.contracts.json'], 'billing-3'],
  ])('S-4 a new schema «Billing» goes round %j', async (there, name) => {
    const w = await shop(kind, [O]);

    for (const one of there) {
      await putBytes(w, one, theirs(F.id, one));
    }

    const one = await w.open();
    const { id } = ok(await one.create('Billing')).schema;
    const base = await read(one, id);

    expect(base).toEqual({ kind: 'absent' });
    expect(ok(await one.contracts(id, '/new', base as never)).aside).toBeNull();
    expect(await w.fileOf(id)).toBe(`schemas/${name}.json`);
    await expectMine(w, id, '/new', `schemas/${name}.contracts.json`);

    for (const old of there) {
      expect(await bytesAt(w, old)).toBe(latin(theirs(F.id, old)));
    }

    expect(await copyNames(w)).toEqual([]);
  });

  it.each<[string, (st: Tap) => void]>([
    ['the removal of the contracts file fails', (st) => st.break('remove', PLACE)],
    ['the contracts file could not be read', (st) => st.break('readBytes', PLACE)],
    [
      'the application was closed after project.json was written',
      (st) => ['remove', 'readBytes'].forEach((op) => st.break(op as 'remove', '.json')),
    ],
  ])('S-14 %s: what is left is of nobody', async (_label, spoil) => {
    const w = await shop(kind, [M, O]);

    await putBytes(w, PLACE, theirs(M.id));
    const one = await w.open();

    spoil(one.st);
    ok(await one.drop(M.id));
    expect((await w.places()).map(([id]) => id)).toEqual([O.id]);
    const two = await w.open();

    expect(two.fileOf(M.id)).toBeUndefined();
    expect(await bytesAt(w, PLACE)).toBe(latin(theirs(M.id)));
    const { id } = ok(await two.create('Billing')).schema;

    expect(two.fileOf(id)).toBe('schemas/billing-2.json');
    expect(await read(two, id)).toEqual({ kind: 'absent' });
    expect(await bytesAt(w, PLACE)).toBe(latin(theirs(M.id)));
  });

  it('S-24 the contracts of the deleted schema under another name stay', async () => {
    const w = await shop(kind, [M, O]);

    await putBytes(w, 'schemas/old.contracts.json', theirs(M.id));
    await putBytes(w, PLACE, FILE_F);
    const before = await w.snap();

    ok(await (await w.open()).drop(M.id));
    const again = await w.open();

    expect(again.fileOf(M.id)).toBeUndefined();
    const after = await w.snap();

    delete before[SHEET];
    expect({ ...after, 'project.json': '' }).toEqual({ ...before, 'project.json': '' });
  });

  it('S-10 the application fell between the copy and the write', async () => {
    const w = await shop(kind, [M, O]);

    await putBytes(w, PLACE, FILE_F);
    const one = await w.open();
    const base = await read(one, M.id);

    // nothing after the copy reaches the disk
    one.st.break('writeText', '.json');
    expect(await one.contracts(M.id, '/m', base as never)).toMatchObject({ ok: false });
    const [first, ...none] = await copyNames(w);

    expect(none).toEqual([]);
    const two = await w.open();

    expect(await bytesAt(w, PLACE)).toBe(latin(FILE_F));
    expect(await copies(w)).toEqual([latin(FILE_F)]);
    const again = await read(two, M.id);
    const saved = ok(await two.contracts(M.id, '/m', again as never));

    expect(saved.aside).not.toBe(w.path(`schemas/${first}`));
    expect(await copies(w)).toEqual([latin(FILE_F), latin(FILE_F)]);
    await expectMine(w, M.id, '/m');
  });

  it('S-21 both branches write contracts under one name, nothing is lost', async () => {
    const w = await shop(kind, [F, O]);

    await putBytes(w, PLACE, FILE_F);
    await checkout(w, [M, O]);
    const main = await w.open();

    ok(await main.contracts(M.id, '/main', (await read(main, M.id)) as never));
    const ofMain = (await bytesAt(w, PLACE))!;

    await checkout(w, [F, O]);
    const feature = await w.open();

    expect((await read(feature, F.id)).kind).toBe('leftover');
    ok(await feature.startOver(F.id));
    ok(await feature.contracts(F.id, '/new'));
    const ofFeature = (await bytesAt(w, PLACE))!;

    await checkout(w, [M, O]);
    await w.open();
    expect((await copies(w)).sort()).toEqual([latin(FILE_F), ofMain].sort());
    expect(await bytesAt(w, PLACE)).toBe(ofFeature);
    await expectMine(w, F.id, '/new');
    // by hand: the time and `.bak` go out of the name of the copy
    await checkout(w, [F, O]);
    const names = await copyNames(w);
    const first = names[(await copies(w)).indexOf(latin(FILE_F))]!;

    expect(first.replace(/\.\d{8}T\d{6}Z(-\d+)?\.bak/, '')).toBe('billing.contracts.json');
    await w.remove(PLACE);
    await w.inner.writeBytes(w.path(PLACE), await w.inner.readBytes(w.path(`schemas/${first}`)));
    const mine = await read(await w.open(), F.id);

    expect(mine.kind === 'ours' && pathsOf(mine.doc)).toEqual([
      '/feature/0',
      '/feature/1',
      '/feature/2',
    ]);
  });
});

it.each([0, 1, 50])(
  'S-3 %i contracts files of no schema: the opening is three calls',
  async (n) => {
    const w = await shop('memory', [O]);

    for (let i = 0; i < n; i += 1) {
      await putBytes(w, `schemas/f${i}.contracts.json`, FILE_F);
    }

    expect(await journal(w)).toEqual(OPEN);
  },
);

it('control: the journal of a window sees a read of the contracts', async () => {
  const w = await shop('memory', [M]);

  await putBytes(w, PLACE, FILE_F);
  const one = await w.open();

  await one.loadContracts(M.id);
  expect(callsOf(w, one)).toContain(`readText ${PLACE}`);
});
