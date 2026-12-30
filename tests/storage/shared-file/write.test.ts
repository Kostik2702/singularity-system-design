// @vitest-environment node
// Writes of a project opened with entries left out: the answer of a call, the disk after it and the files it must not
// touch.
import { afterEach, describe, expect, it } from 'vitest';
import type { ContractsBase } from '@/common/types/storage/projects/contracts/contracts';
import { contractsOf, markOf, ok, toJsonText } from '@tests/storage/stale-project/support';
import type { Seed, Window, World } from '@tests/storage/stale-project/support';
import { HOLIDAY } from '@/storage/testing/clock';
import { backupCopies } from '@tests/storage/stale-project/observe';
import {
  KINDS,
  PLACE,
  SHARED,
  SCHEMA_X,
  SCHEMA_Y,
  SCHEMA_Z,
  broken,
  bytesAt,
  changedOf,
  cleanup,
  copies,
  ids,
  idsIn,
  latin,
  onePathEach,
  openedBefore,
  put,
  putBytes,
  putContracts,
  createSeed,
} from './support';
import type { Kind } from './support';

afterEach(cleanup);
const CONTRACTS_PATH_Z = 'schemas/z.contracts.json';

interface Answer {
  ok: boolean;
  error?: { code: string };
}
type Act = (one: Window) => Promise<Answer>;

/** The shared file and `project.json` as the application opens them now: no word of a file with several entries. */
async function calm(world: World): Promise<void> {
  await onePathEach(world);
  expect((await world.open()).project.manifest.schemas.map((entry) => entry.id)).toEqual(
    await ids(world),
  );
}

describe.each(KINDS)('%s', (kind: Kind) => {
  const gone = (world: World) => put(world, null);
  const stranger = (world: World) => put(world, { id: 'sch_q' });

  interface Spoiled {
    label: string;
    spoil: (world: World) => Promise<void>;
    action: string;
    act: Act;
    code: string;
    changes: string[];
  }

  const SPOILED: Spoiled[] = [
    {
      label: 'is gone',
      spoil: gone,
      action: 'create a schema',
      act: (one) => one.create('N'),
      code: 'manifest_unreadable',
      changes: [],
    },
    {
      label: 'is gone',
      spoil: gone,
      action: 'delete Z',
      act: (one) => one.drop(SCHEMA_Z.id),
      code: 'manifest_unreadable',
      changes: [],
    },
    {
      label: 'is gone',
      spoil: gone,
      action: 'write contracts of Z',
      act: (one) => one.contracts(SCHEMA_Z.id, '/n'),
      code: 'manifest_unreadable',
      changes: [],
    },
    {
      label: 'is gone',
      spoil: gone,
      action: 'start over Z',
      act: (one) => one.startOver(SCHEMA_Z.id),
      code: 'manifest_unreadable',
      changes: [],
    },
    {
      label: 'is gone',
      spoil: gone,
      action: 'save Z',
      act: (one) => one.save(SCHEMA_Z.id, 'edit'),
      code: 'manifest_unreadable',
      changes: [SCHEMA_Z.file],
    },
    {
      label: 'is gone',
      spoil: gone,
      action: 'rename Y',
      act: (one) => one.rename(SCHEMA_Y.id, 'N'),
      code: 'not_found',
      changes: [],
    },
    {
      label: 'is of a stranger',
      spoil: stranger,
      action: 'save Y',
      act: (one) => one.save(SCHEMA_Y.id, 'edit'),
      code: 'manifest_unreadable',
      changes: [],
    },
    {
      label: 'is of a stranger',
      spoil: stranger,
      action: 'rename Y',
      act: (one) => one.rename(SCHEMA_Y.id, 'N'),
      code: 'manifest_unreadable',
      changes: [],
    },
    {
      label: 'is of a stranger',
      spoil: stranger,
      action: 'delete Y',
      act: (one) => one.drop(SCHEMA_Y.id),
      code: 'manifest_unreadable',
      changes: [],
    },
  ];

  for (const { label, spoil, action, act, code, changes } of SPOILED) {
    it(`S-7 the shared file ${label}: ${action}`, async () => {
      const world = await broken({ kind });

      await putContracts(world, SCHEMA_Z);
      const one = await world.open();

      await spoil(world);
      const before = await world.snap();
      const answer = await act(one);

      expect(answer).toMatchObject({ ok: false, error: { code } });

      if (changes.length > 0) {
        expect(answer).toMatchObject({ error: { isSchemaWritten: true, reason: 'corrupt' } });
        expect(markOf(JSON.parse(await world.get(SCHEMA_Z.file)) as never)).toBe('edit');
      } else {
        expect(answer.error).not.toHaveProperty('isSchemaWritten');
      }

      expect(changedOf(before, await world.snap())).toEqual(changes);
      expect(await backupCopies(world)).toEqual([]);
    });
  }

  interface FirstWrite {
    act: Act;
    left: string[];
    files: string[];
  }

  const TOUCHES: [string, FirstWrite][] = [
    [
      'save Y',
      {
        act: (one) => one.save(SCHEMA_Y.id, 'edit'),
        left: [SCHEMA_Z.id, SCHEMA_Y.id],
        files: [SHARED],
      },
    ],
    [
      'save Z',
      {
        act: (one) => one.save(SCHEMA_Z.id, 'edit'),
        left: [SCHEMA_Z.id, SCHEMA_Y.id],
        files: [SCHEMA_Z.file],
      },
    ],
    [
      'rename Y',
      {
        act: (one) => one.rename(SCHEMA_Y.id, 'New'),
        left: [SCHEMA_Z.id, SCHEMA_Y.id],
        files: [SHARED],
      },
    ],
    [
      'write contracts of Y',
      {
        act: (one) => one.contracts(SCHEMA_Y.id, '/new'),
        left: [SCHEMA_Z.id, SCHEMA_Y.id],
        files: [PLACE],
      },
    ],
    [
      'start over Y',
      {
        act: (one) => one.startOver(SCHEMA_Y.id),
        left: [SCHEMA_Z.id, SCHEMA_Y.id],
        files: ['schemas/x.contracts.20261225T100000Z.bak.json', PLACE],
      },
    ],
    [
      'create N',
      {
        act: (one) => one.create('N'),
        left: [SCHEMA_Z.id, SCHEMA_Y.id, 'N'],
        files: ['schemas/n.json'],
      },
    ],
    [
      'delete Z',
      {
        act: (one) => one.drop(SCHEMA_Z.id),
        left: [SCHEMA_Y.id],
        files: [CONTRACTS_PATH_Z, SCHEMA_Z.file],
      },
    ],
    [
      'delete Y',
      { act: (one) => one.drop(SCHEMA_Y.id), left: [SCHEMA_Z.id], files: [PLACE, SHARED] },
    ],
  ];

  it.each(TOUCHES)(
    'S-11 the first write is %s: project.json is put right',
    async (_, { act, left, files }) => {
      const world = await broken({ kind });

      await putContracts(world, SCHEMA_Y);
      await putContracts(world, SCHEMA_Z);
      const one = await world.open();
      const before = await world.snap();

      ok((await act(one)) as never);
      expect(
        (await world.entries()).map((entry) => (left.includes(entry.id) ? entry.id : entry.name)),
      ).toEqual(left);
      expect(changedOf(before, await world.snap())).toEqual(['project.json', ...files].sort());
      await calm(world);
    },
  );

  it.each<[string, Pick<Seed, 'id'>, string[]]>([
    ['is of Y', SCHEMA_Y, [SCHEMA_Z.id]],
    ['is of X by now', SCHEMA_X, [SCHEMA_X.id, SCHEMA_Z.id]],
  ])('S-17 Y is deleted, the shared file %s', async (_, inside, left) => {
    const world = await broken({ kind });
    const one = await world.open();

    await put(world, inside);
    const sheetNow = await bytesAt(world, SHARED);

    ok(await one.drop(SCHEMA_Y.id));
    expect(await bytesAt(world, SHARED)).toBe(inside === SCHEMA_X ? sheetNow : undefined);
    expect(await ids(world)).toEqual(left);
    await calm(world);
  });

  /** Contracts of Y as another program left them: a BOM, a key the application does not know. */
  const OF_Y = Buffer.from(
    `\uFEFF${toJsonText({ 'x-team': 'платежи', ...contractsOf(SCHEMA_Y.id) })}`,
  );

  it.each<[string, (one: Window, base: ContractsBase) => Promise<unknown>, 'copy' | 'place']>([
    [
      'the contracts of X are written twice',
      async (one, base) => {
        const first = ok(await one.contracts(SCHEMA_X.id, '/one', base));

        expect(first.aside).toMatch(/\.bak\.json$/);
        expect(ok(await one.contracts(SCHEMA_X.id, '/two')).aside).toBeNull();
      },
      'copy',
    ],
    ['X starts over', async (one) => ok(await one.startOver(SCHEMA_X.id)), 'copy'],
    ['X is deleted', async (one) => ok(await one.drop(SCHEMA_X.id)), 'place'],
  ])('S-18 the contracts of Y stay when %s', async (_, act, where) => {
    const world = await broken({ kind, inside: SCHEMA_X });

    await putBytes(world, PLACE, OF_Y);
    const before = await world.snap();
    const one = await world.open();
    const seen = ok(await one.loadContracts(SCHEMA_X.id));

    expect(seen.kind).toBe('leftover');
    expect(seen).not.toHaveProperty('doc');
    expect(await world.snap()).toEqual(before);
    await act(one, seen as ContractsBase);
    expect(await copies(world)).toEqual(where === 'copy' ? [latin(OF_Y)] : []);

    if (where === 'place') {
      expect(await bytesAt(world, PLACE)).toBe(latin(OF_Y));
    } else {
      expect(JSON.parse(await world.get(PLACE))).toMatchObject({ schemaId: SCHEMA_X.id });
    }
  });
});

describe('S-8 a save puts the lost shared file back', () => {
  interface SavingWindow {
    one: Seed;
    inside: string | null;
    left: string[];
  }

  it.each<[string, SavingWindow]>([
    [
      'Y, opened after the damage, the file is gone',
      { one: SCHEMA_Y, inside: null, left: [SCHEMA_Z.id, SCHEMA_Y.id] },
    ],
    [
      'Y, opened after the damage, the file is not JSON',
      { one: SCHEMA_Y, inside: '<<<<', left: [SCHEMA_Z.id, SCHEMA_Y.id] },
    ],
    [
      'X, opened before the damage, the file is gone',
      { one: SCHEMA_X, inside: null, left: [SCHEMA_X.id, SCHEMA_Z.id] },
    ],
  ])('%s', async (_, { one, inside, left }) => {
    let chosen;

    if (one === SCHEMA_X) {
      chosen = await openedBefore(SCHEMA_X, SCHEMA_Y).then((result) => ({
        world: result.world,
        window: result.one,
      }));
    } else {
      chosen = await broken().then(async (made) => ({ world: made, window: await made.open() }));
    }

    const { world, window } = chosen;

    await put(world, inside);
    ok(await window.save(one.id, 'edit'));
    expect(JSON.parse(await world.get(SHARED))).toMatchObject({ id: one.id });
    expect(await world.markIn(one.id)).toBe('edit');
    expect(await ids(world)).toEqual(left);
    expect(await world.names()).toEqual(['x.json', 'z.json']);
    await calm(world);
  });
});

it.each(KINDS)(
  'S-10 [%s] looking writes nothing but takes the leftover of a write away',
  async (kind) => {
    const world = await broken({ kind });

    await putContracts(world, SCHEMA_Y);
    const before = await world.snap();
    const temp = 'schemas/.x.json.0123abcd.tmp';

    await world.put(temp, 'half');
    const one = await world.open();

    for (const { id } of [SCHEMA_Z, SCHEMA_Y]) {
      ok(await one.load(id));
      ok(await one.loadContracts(id));
    }

    const again = await world.open();

    expect(idsIn(again)).toEqual([SCHEMA_Z.id, SCHEMA_Y.id]);
    expect(await world.snap()).toEqual(before);
    const writes = [...one.storage.log, ...again.storage.log].filter((call) =>
      /^(write|mkdir)/.test(call.op),
    );

    expect(writes).toEqual([]);
  },
);

describe('S-12 unknown fields and long numbers', () => {
  // Twenty digits each: a number of JavaScript cannot hold one of them
  const bigNumberText = (index: number): string => `1234567890123456789${index}`;
  const entry = (one: Seed, index: number, at?: string): string => {
    const stamped = at === undefined ? [] : [`      "updatedAt": "${at}",`];

    return [
      '    {',
      `      "id": "${one.id}",`,
      `      "file": "${one.file}",`,
      `      "name": "${one.name}",`,
      ...stamped,
      `      "x-n": ${bigNumberText(index)},`,
      `      "x-deep": { "list": [${bigNumberText(index)}, 1.5, "ж"] }`,
      '    }',
    ].join('\n');
  };

  const manifest = (entries: string[], at: string): string =>
    `{\n  "formatVersion": 1,\n  "id": "prj_1",\n  "name": "Shop",\n  "createdAt": "2026-01-01T00:00:00.000Z",\n  "updatedAt": "${at}",\n  "x-n": ${bigNumberText(0)},\n  "schemas": [\n${entries.join(',\n')}\n  ]\n}\n`;
  /** What the text says, every number as it is written: `#1234...`. The order of the keys is not promised. */
  const exact = (value: string): { schemas: unknown[] } =>
    (
      JSON.parse as (
        text: string,
        reviver: (key: string, item: unknown, context: { source?: string }) => unknown,
      ) => never
    )(value, (_key, item, context) => (typeof item === 'number' ? `#${context.source}` : item));
  const WAS = '2026-02-02T00:00:00.000Z';

  it.each<[string, Act, number]>([
    ['Y is saved', (one) => one.save(SCHEMA_Y.id, 'edit'), 3],
    ['Z is saved', (one) => one.save(SCHEMA_Z.id, 'edit'), 2],
    ['the contracts of Y are written', (one) => one.contracts(SCHEMA_Y.id, '/n'), 3],
  ])(
    '%s: all but the entry of X and the dates is as it was, digit by digit',
    async (_, act, own) => {
      const world = await broken();
      const all = [entry(SCHEMA_X, 1, WAS), entry(SCHEMA_Z, 2, WAS), entry(SCHEMA_Y, 3, WAS)];

      await world.put('project.json', manifest(all, WAS));
      const one = await world.open();

      ok((await act(one)) as never);
      const left = [
        entry(SCHEMA_Z, 2, own === 2 ? HOLIDAY : WAS),
        entry(SCHEMA_Y, 3, own === 3 ? HOLIDAY : WAS),
      ];
      const written = await world.get('project.json');

      expect(exact(written)).toEqual(exact(manifest(left, HOLIDAY)));
      expect(written).not.toContain(bigNumberText(1));
      // The control: the comparison tells the last digit
      expect(exact(written)).not.toEqual(
        exact(manifest(left, HOLIDAY).replaceAll(bigNumberText(3), bigNumberText(4))),
      );
    },
  );
});

it('S-13 project.json is not written: nothing is put right, the next opening leaves X out again', async () => {
  const world = await broken();
  const one = await world.open();
  const before = await world.snap();

  one.storage.break('writeText', 'project.json');
  expect(await one.rename(SCHEMA_Z.id, 'New')).toMatchObject({ ok: false, error: { code: 'io' } });
  expect(await world.snap()).toEqual(before);
  one.storage.mend();
  const again = await world.open();

  expect(idsIn(again)).toEqual([SCHEMA_Z.id, SCHEMA_Y.id]);
  ok(await again.rename(SCHEMA_Z.id, 'New'));
  expect((await world.entries()).map((entry) => entry.name)).toEqual(['New', SCHEMA_Y.name]);
});

it('the entry that stays lives on: renamed, saved, given contracts and deleted, one after another', async () => {
  const world = await broken({
    entries: [SCHEMA_X, SCHEMA_Z, SCHEMA_Y, createSeed('sch_w', 'W', SHARED)],
  });
  const one = await world.open();

  ok(await one.rename(SCHEMA_Y.id, 'New'));
  ok(await one.save(SCHEMA_Y.id, 'edit'));
  ok(await one.contracts(SCHEMA_Y.id, '/new', { kind: 'absent' }));
  const again = await world.open();

  expect(again.name(SCHEMA_Y.id)).toBe('New');
  expect(markOf(ok(await again.load(SCHEMA_Y.id)) as never)).toBe('edit');
  expect(ok(await again.loadContracts(SCHEMA_Y.id))).toMatchObject({ kind: 'ours' });
  ok(await again.drop(SCHEMA_Y.id));
  expect(await ids(world)).toEqual([SCHEMA_Z.id]);
  expect(await world.names()).toEqual(['z.json']);
});
