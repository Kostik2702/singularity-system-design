// @vitest-environment node
// SSD-804 (tester): S-5 ... S-8, S-17, S-22: the first write of the contracts of a schema over those of another one.
import { afterEach, describe, expect, it } from 'vitest';
import type { ContractsBase } from '@/common/types/storage/contracts';
import { contractsOf, ok, schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import type { Tap, Window, World } from '@tests/storage/stale-project/support';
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
  copyNames,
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
  w: World;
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

  return { w: world, one, base: (await read(one, SCHEMA_M.id)) as ContractsBase };
}

describe.each(KINDS)('%s', (kind) => {
  it.each<[string, string | Uint8Array | null, string]>([
    ['the file of F', FILE_F, 'leftover'],
    ['nothing', null, 'absent'],
    ['the contracts of a third schema not in the project', theirs('sch_third'), 'leftover'],
  ])('S-5 at the read there was %s, at the write the file of F', async (_l, there, kindOf) => {
    const { w, one, base } = await createStage(kind, there);

    expect(base.kind).toBe(kindOf);
    await putBytes(w, PLACE, FILE_F);
    expect(ok(await one.contracts(SCHEMA_M.id, '/one', base)).aside).toBe(w.path(COPY));
    expect(await copies(w)).toEqual([latin(FILE_F)]);
    await expectMine(w, SCHEMA_M.id, '/one');
    expect(ok(await one.contracts(SCHEMA_M.id, '/two')).aside).toBeNull();
    expect(await copies(w)).toEqual([latin(FILE_F)]);
    await expectMine(w, SCHEMA_M.id, '/two');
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
  ])('S-6 the copy is made whatever is known of F: %s', async (_l, content, change) => {
    const { w, one, base } = await createStage(kind, content);

    expect(base.kind).toBe('leftover');
    await change(w);
    expect(ok(await one.contracts(SCHEMA_M.id, '/m', base)).aside).toBe(w.path(COPY));
    expect(await copies(w)).toEqual([latin(content)]);
    await expectMine(w, SCHEMA_M.id, '/m');
  });

  const NEW_SHEET = 'schemas/moved.json';

  it.each<[string, string, (stage: Stage) => Promise<unknown>, string?]>([
    [
      'the contracts of F of a newer format',
      'newer_version',
      ({ w }) => w.put(PLACE, toJsonText({ ...contractsOf(SCHEMA_F.id), formatVersion: 99 })),
    ],
    [
      'M wrote its own contracts, project.json names another file for it, the contracts of Z beside',
      'schema_mismatch',
      async (stage) => {
        ok(await stage.one.contracts(SCHEMA_M.id, '/own', stage.base));
        stage.base = stage.one.ours(SCHEMA_M.id);

        for (const name of await copyNames(stage.w)) {
          await stage.w.remove(`schemas/${name}`);
        }

        await stage.w.move(SHEET, NEW_SHEET);
        await putBytes(stage.w, 'schemas/moved.contracts.json', theirs(SCHEMA_O.id));
        await stage.w.edit((all) =>
          all.map((entry) => (entry.id === SCHEMA_M.id ? { ...entry, file: NEW_SHEET } : entry)),
        );
      },
    ],
    ['project.json is not JSON', 'manifest_unreadable', ({ w }) => w.put('project.json', '<<<<')],
    [
      'the place is the schema file of another entry',
      'contracts_path_conflict',
      ({ w }) => w.edit((all) => [...all, { id: 'sch_t', file: PLACE, name: 'T' }]),
    ],
    [
      'another entry has the same contracts file',
      'contracts_path_conflict',
      ({ w }) => w.edit((all) => [...all, { id: 'sch_t', file: 'schemas/billing', name: 'T' }]),
    ],
    [
      'the folder holds the project.json of another project',
      'project_mismatch',
      async ({ w }) => w.put('project.json', toJsonText({ ...(await w.raw()), id: 'prj_2' })),
    ],
    ['there is no schema file of M', 'schema_not_found', ({ w }) => w.remove(SHEET)],
    [
      'the schema file is of F',
      'schema_mismatch',
      ({ w }) => w.put(SHEET, toJsonText(schemaOf(SCHEMA_F.id, 'b'))),
    ],
    [
      'the file cannot be read',
      'io',
      async ({ one }) =>
        (['readText', 'readBytes'] as const).forEach((op) => one.st.break(op, PLACE)),
    ],
  ])('S-7 %s: refused with %s, no copy', async (_l, code, arrange) => {
    const stage = await createStage(kind);

    await arrange(stage);
    const before = await stage.w.snap();
    const answer = await stage.one.contracts(SCHEMA_M.id, '/m', stage.base);

    expect(answer).toMatchObject({ ok: false, error: { code }, isWritten: false, aside: null });
    expect(await stage.w.snap()).toEqual(before);
    expect(await copyNames(stage.w)).toEqual([]);
  });

  // SSD-796, G-32: the schema file is of M, so its entry stays and the write passes with a copy, as for any other M
  it('S-7 two entries of project.json name one schema file, that of M: F goes to a copy', async () => {
    const { w, one, base } = await createStage(kind);

    await w.edit((all) => [...all, { id: 'sch_t', file: SHEET, name: 'T' }]);
    const before = await w.snap();

    expect(ok(await one.contracts(SCHEMA_M.id, '/m', base)).aside).toBe(w.path(COPY));
    expect(await copies(w)).toEqual([latin(FILE_F)]);
    await expectMine(w, SCHEMA_M.id, '/m');
    expect((await w.entries()).map((entry) => entry.id)).toEqual([SCHEMA_M.id, SCHEMA_O.id]);
    expect(await bytesAt(w, SHEET)).toBe(before[SHEET]);
  });

  it.each<[string, (world: World) => Promise<unknown>]>([
    [
      'of a schema not in the project',
      (world) => world.put(SHEET, toJsonText(schemaOf('sch_q', 'Q'))),
    ],
    ['gone', (world) => world.remove(SHEET)],
    ['not JSON', (world) => world.put(SHEET, '<<<<')],
  ])(
    'S-7 two entries of project.json name one schema file, %s: refused, no copy',
    async (_l, spoil) => {
      const { w, one, base } = await createStage(kind);

      await spoil(w);
      await w.edit((all) => [...all, { id: 'sch_t', file: SHEET, name: 'T' }]);
      const before = await w.snap();
      const answer = await one.contracts(SCHEMA_M.id, '/m', base);

      expect(answer).toMatchObject({
        ok: false,
        error: { code: 'manifest_unreadable' },
        isWritten: false,
        aside: null,
      });
      expect(await w.snap()).toEqual(before);
    },
  );

  it.each<[string, (st: Tap) => void]>([
    ['the write of the copy fails', (st) => st.break('writeBytes', '.bak.json')],
    ['the folder cannot be listed', (st) => st.break('list', '/schemas')],
  ])('S-8 %s: F is not touched, the repeat makes the copy', async (_l, spoil) => {
    const { w, one, base } = await createStage(kind);

    spoil(one.st);
    const before = await w.snap();

    expect(await one.contracts(SCHEMA_M.id, '/m', base)).toMatchObject({
      ok: false,
      error: { code: 'io' },
      isWritten: false,
      aside: null,
    });
    expect(await w.snap()).toEqual(before);
    one.st.mend();
    ok(await one.contracts(SCHEMA_M.id, '/m', base));
    expect(await copies(w)).toEqual([latin(FILE_F)]);
    await expectMine(w, SCHEMA_M.id, '/m');
  });

  it('S-17 the second window was first to write the contracts of M', async () => {
    const { w, one, base } = await createStage(kind);
    const two = await w.open();

    ok(
      await two.contracts(SCHEMA_M.id, '/refund', (await read(two, SCHEMA_M.id)) as ContractsBase),
    );
    const ofTwo = (await bytesAt(w, PLACE))!;

    expect(ofTwo).toContain('/refund');
    ok(await one.contracts(SCHEMA_M.id, '/charge', base));
    await expectMine(w, SCHEMA_M.id, '/charge');
    expect((await copies(w)).sort()).toEqual([latin(FILE_F), ofTwo].sort());
  });
});

describe('S-22 the calls of one write', () => {
  const CHECKS = ['readText project.json', `readBytes ${SHEET}`];
  const WRITES = [`writeText ${PLACE}`, 'readText project.json', 'writeText project.json'];

  it('over the file of F: eight', async () => {
    const { w, one, base } = await createStage('memory');

    ok(await one.contracts(SCHEMA_M.id, '/m', base));
    expect(callsOf(w, one)).toEqual([
      ...CHECKS,
      `readBytes ${PLACE}`,
      'list schemas',
      `writeBytes ${COPY}`,
      ...WRITES,
    ]);
  });
  it('over the own contracts, the first write and the next one: five', async () => {
    const { w, one, base } = await createStage('memory', theirs(SCHEMA_M.id));

    expect(base.kind).toBe('ours');

    for (const mark of ['/m', '/n']) {
      one.st.log = [];
      ok(await one.contracts(SCHEMA_M.id, mark));
      expect(callsOf(w, one)).toEqual([...CHECKS, ...WRITES]);
    }
  });
});
