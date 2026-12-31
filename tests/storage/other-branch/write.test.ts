// @vitest-environment node
// The first write of the contracts of a schema over those of another one.
import { afterEach, describe, expect, it } from 'vitest';
import type { ContractsBase } from '@/common/types/storage/projects/contracts/contracts';
import { contractsOf, ok, schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import type { Tap, Window, World } from '@tests/storage/stale-project/support';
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
  cleanup,
  copies,
  expectMine,
  latin,
  putBytes,
  read,
  shop,
  theirs,
} from './support';
import type { Kind } from './support';

afterEach(cleanup);
/** The file name of the copy at the time of `Window` (2026-12-25 10:00:00 UTC). */
const COPY = 'schemas/billing.contracts.20261225T100000Z.bak.json';

interface Stage {
  world: World;
  one: Window;
  base: ContractsBase;
}

/** M and O in the project; the window has read the contracts of M while `there` lay at the place. */
async function createStage(kind: Kind, there: string | Uint8Array | null = FILE_F): Promise<Stage> {
  const world = await shop(kind, [SCHEMA_M, SCHEMA_O]);

  if (there !== null) {
    await putBytes(world, PLACE, there);
  }

  const one = await world.open();

  return { world, one, base: one.ours(SCHEMA_M.id) };
}

describe.each(KINDS)('%s', (kind) => {
  it.each<[string, string | Uint8Array | null, string]>([
    ['the file of F', FILE_F, 'leftover'],
    ['nothing', null, 'absent'],
    ['the contracts of a third schema not in the project', theirs('sch_third'), 'leftover'],
  ])('at the read there was %s, at the write the file of F', async (_, there, kindOf) => {
    const { world, one, base } = await createStage(kind, there);

    expect(base.kind).toBe(kindOf);
    await putBytes(world, PLACE, FILE_F);
    expect(ok(await one.contracts(SCHEMA_M.id, '/one', base)).aside).toBe(world.path(COPY));
    expect(await copies(world)).toEqual([latin(FILE_F)]);
    await expectMine(world, { id: SCHEMA_M.id, mark: '/one' });
    expect(ok(await one.contracts(SCHEMA_M.id, '/two')).aside).toBeNull();
    expect(await copies(world)).toEqual([latin(FILE_F)]);
    await expectMine(world, { id: SCHEMA_M.id, mark: '/two' });
  });

  const BAD = Buffer.concat([
    Buffer.from('{"formatVersion":1,"schemaId":"sch_'),
    Buffer.from([0xff]),
    Buffer.from('","edges":{}}'),
  ]);

  it.each<[string, Uint8Array, (world: World) => Promise<unknown>]>([
    ['nothing has changed', FILE_F, async () => {}],
    [
      'F is back in project.json with a file of its own',
      FILE_F,
      async (world) => {
        await world.put('schemas/f.json', toJsonText(schemaOf(SCHEMA_F.id, 'Billing')));
        await world.edit((all) => [
          ...all,
          { id: SCHEMA_F.id, file: 'schemas/f.json', name: 'Billing' },
        ]);
      },
    ],
    ['there is no project.json', FILE_F, (world) => world.remove('project.json')],
    ['the `schemaId` has broken bytes', BAD, async () => {}],
  ])('the copy is made whatever is known of F: %s', async (_, content, change) => {
    const { world, one, base } = await createStage(kind, content);

    expect(base.kind).toBe('leftover');
    await change(world);
    expect(ok(await one.contracts(SCHEMA_M.id, '/m', base)).aside).toBe(world.path(COPY));
    expect(await copies(world)).toEqual([latin(content)]);
    await expectMine(world, { id: SCHEMA_M.id, mark: '/m' });
  });

  const NEW_SHEET = 'schemas/moved.json';

  it.each<[string, string, (stage: Stage) => Promise<unknown>, string?]>([
    [
      'the contracts of F of a newer format',
      'newer_version',
      ({ world }) =>
        world.put(PLACE, toJsonText({ ...contractsOf(SCHEMA_F.id), formatVersion: 99 })),
    ],
    [
      'M wrote its own contracts, project.json names another file for it, the contracts of Z beside',
      'schema_mismatch',
      async (stage) => {
        ok(await stage.one.contracts(SCHEMA_M.id, '/own', stage.base));
        stage.base = stage.one.ours(SCHEMA_M.id);

        for (const name of await backupCopies(stage.world)) {
          await stage.world.remove(`schemas/${name}`);
        }

        await stage.world.move(SHEET, NEW_SHEET);
        await putBytes(stage.world, 'schemas/moved.contracts.json', theirs(SCHEMA_O.id));
        await stage.world.edit((all) =>
          all.map((entry) => (entry.id === SCHEMA_M.id ? { ...entry, file: NEW_SHEET } : entry)),
        );
      },
    ],
    [
      'project.json is not JSON',
      'manifest_unreadable',
      ({ world }) => world.put('project.json', '<<<<'),
    ],
    [
      'the place is the schema file of another entry',
      'contracts_path_conflict',
      ({ world }) => world.edit((all) => [...all, { id: 'sch_t', file: PLACE, name: 'T' }]),
    ],
    [
      'another entry has the same contracts file',
      'contracts_path_conflict',
      ({ world }) =>
        world.edit((all) => [...all, { id: 'sch_t', file: 'schemas/billing', name: 'T' }]),
    ],
    [
      'the folder holds the project.json of another project',
      'project_mismatch',
      async ({ world }) =>
        world.put('project.json', toJsonText({ ...(await world.raw()), id: 'prj_2' })),
    ],
    ['there is no schema file of M', 'schema_not_found', ({ world }) => world.remove(SHEET)],
    [
      'the schema file is of F',
      'schema_mismatch',
      ({ world }) => world.put(SHEET, toJsonText(schemaOf(SCHEMA_F.id, 'b'))),
    ],
    [
      'the file cannot be read',
      'io',
      async ({ one }) =>
        (['readText', 'readBytes'] as const).forEach((op) => one.storage.break(op, PLACE)),
    ],
  ])('%s: refused with %s, no copy', async (_, code, arrange) => {
    const stage = await createStage(kind);

    await arrange(stage);
    const before = await stage.world.snap();
    const answer = await stage.one.contracts(SCHEMA_M.id, '/m', stage.base);

    expect(answer).toMatchObject({ ok: false, error: { code }, isWritten: false, aside: null });
    expect(await stage.world.snap()).toEqual(before);
    expect(await backupCopies(stage.world)).toEqual([]);
  });

  // The schema file is of M, so its entry stays and the write passes with a copy, as for any other M
  it('two entries of project.json name one schema file, that of M: F goes to a copy', async () => {
    const { world, one, base } = await createStage(kind);

    await world.edit((all) => [...all, { id: 'sch_t', file: SHEET, name: 'T' }]);
    const before = await world.snap();

    expect(ok(await one.contracts(SCHEMA_M.id, '/m', base)).aside).toBe(world.path(COPY));
    expect(await copies(world)).toEqual([latin(FILE_F)]);
    await expectMine(world, { id: SCHEMA_M.id, mark: '/m' });
    expect((await world.entries()).map((entry) => entry.id)).toEqual([SCHEMA_M.id, SCHEMA_O.id]);
    expect(await bytesAt(world, SHEET)).toBe(before[SHEET]);
  });

  it.each<[string, (world: World) => Promise<unknown>]>([
    [
      'of a schema not in the project',
      (world) => world.put(SHEET, toJsonText(schemaOf('sch_q', 'Q'))),
    ],
    ['gone', (world) => world.remove(SHEET)],
    ['not JSON', (world) => world.put(SHEET, '<<<<')],
  ])('two entries of project.json name one schema file, %s: refused, no copy', async (_, spoil) => {
    const { world, one, base } = await createStage(kind);

    await spoil(world);
    await world.edit((all) => [...all, { id: 'sch_t', file: SHEET, name: 'T' }]);
    const before = await world.snap();
    const answer = await one.contracts(SCHEMA_M.id, '/m', base);

    expect(answer).toMatchObject({
      ok: false,
      error: { code: 'manifest_unreadable' },
      isWritten: false,
      aside: null,
    });
    expect(await world.snap()).toEqual(before);
  });

  it.each<[string, (storage: Tap) => void]>([
    ['the write of the copy fails', (storage) => storage.break('writeBytes', '.bak.json')],
    ['the folder cannot be listed', (storage) => storage.break('list', '/schemas')],
  ])('%s: F is not touched, the repeat makes the copy', async (_, spoil) => {
    const { world, one, base } = await createStage(kind);

    spoil(one.storage);
    const before = await world.snap();

    expect(await one.contracts(SCHEMA_M.id, '/m', base)).toMatchObject({
      ok: false,
      error: { code: 'io' },
      isWritten: false,
      aside: null,
    });
    expect(await world.snap()).toEqual(before);
    one.storage.mend();
    ok(await one.contracts(SCHEMA_M.id, '/m', base));
    expect(await copies(world)).toEqual([latin(FILE_F)]);
    await expectMine(world, { id: SCHEMA_M.id, mark: '/m' });
  });

  it('the second window was first to write the contracts of M', async () => {
    const { world, one, base } = await createStage(kind);
    const two = await world.open();

    ok(
      await two.contracts(SCHEMA_M.id, '/refund', (await read(two, SCHEMA_M.id)) as ContractsBase),
    );
    const ofTwo = (await bytesAt(world, PLACE))!;

    expect(ofTwo).toContain('/refund');
    ok(await one.contracts(SCHEMA_M.id, '/charge', base));
    await expectMine(world, { id: SCHEMA_M.id, mark: '/charge' });
    expect((await copies(world)).sort()).toEqual([latin(FILE_F), ofTwo].sort());
  });
});

describe('the calls of one write', () => {
  const CHECKS = ['readText project.json', `readBytes ${SHEET}`];
  const ASK = `fileMark ${PLACE}`;
  // The mark is asked right before the write and right after it
  const WRITES = [
    ASK,
    `writeText ${PLACE}`,
    ASK,
    'readText project.json',
    'writeText project.json',
  ];

  it('over the file of F: eleven', async () => {
    const { world, one, base } = await createStage('memory');

    ok(await one.contracts(SCHEMA_M.id, '/m', base));
    expect(callsOf(world, one)).toEqual([
      ...CHECKS,
      ASK,
      `readBytes ${PLACE}`,
      'list schemas',
      `writeBytes ${COPY}`,
      ...WRITES,
    ]);
  });

  it('over the own contracts, the first write and the next one: seven', async () => {
    const { world, one, base } = await createStage('memory', theirs(SCHEMA_M.id));

    expect(base.kind).toBe('ours');

    for (const mark of ['/m', '/n']) {
      one.storage.log = [];
      ok(await one.contracts(SCHEMA_M.id, mark));
      expect(callsOf(world, one)).toEqual([...CHECKS, ...WRITES]);
    }
  });
});
