// @vitest-environment node
// SSD-796 (tester): writes of a project that was opened with entries left out: S-7, S-8, S-10 ... S-13, S-17, S-18 of
// the ticket. What a call answers, what lies on the disk after it, and which files it must not touch.
import { afterEach, describe, expect, it } from 'vitest';
import type { ContractsBase } from '@/common/types/storage/contracts';
import { T9, contractsOf, markOf, ok, text } from '@tests/storage/stale-project/support';
import type { Seed, Window, World } from '@tests/storage/stale-project/support';
import {
  KINDS,
  PLACE,
  SHARED,
  X,
  Y,
  Z,
  broken,
  bytesAt,
  changedOf,
  cleanup,
  copies,
  copyNames,
  ids,
  idsIn,
  latin,
  onePathEach,
  openedBefore,
  put,
  putBytes,
  putContracts,
  seed,
} from './support';
import type { Kind } from './support';

afterEach(cleanup);
const ZC = 'schemas/z.contracts.json';

type Answer = { ok: boolean; error?: { code: string } };
type Act = (one: Window) => Promise<Answer>;

/** The shared file and `project.json` as the application opens them now: no word of a file with several entries. */
async function calm(w: World): Promise<void> {
  await onePathEach(w);
  expect((await w.open()).project.manifest.schemas.map((e) => e.id)).toEqual(await ids(w));
}

describe.each(KINDS)('%s', (kind: Kind) => {
  const gone = (w: World) => put(w, null);
  const stranger = (w: World) => put(w, { id: 'sch_q' });

  it.each<[string, (w: World) => Promise<void>, string, Act, string, string[]]>([
    ['is gone', gone, 'create a schema', (one) => one.create('N'), 'manifest_unreadable', []],
    ['is gone', gone, 'delete Z', (one) => one.drop(Z.id), 'manifest_unreadable', []],
    [
      'is gone',
      gone,
      'write contracts of Z',
      (one) => one.contracts(Z.id, '/n'),
      'manifest_unreadable',
      [],
    ],
    ['is gone', gone, 'start over Z', (one) => one.startOver(Z.id), 'manifest_unreadable', []],
    ['is gone', gone, 'save Z', (one) => one.save(Z.id, 'edit'), 'manifest_unreadable', [Z.file]],
    ['is gone', gone, 'rename Y', (one) => one.rename(Y.id, 'N'), 'not_found', []],
    [
      'is of a stranger',
      stranger,
      'save Y',
      (one) => one.save(Y.id, 'edit'),
      'manifest_unreadable',
      [],
    ],
    [
      'is of a stranger',
      stranger,
      'rename Y',
      (one) => one.rename(Y.id, 'N'),
      'manifest_unreadable',
      [],
    ],
    ['is of a stranger', stranger, 'delete Y', (one) => one.drop(Y.id), 'manifest_unreadable', []],
  ])('S-7 the shared file %s: %s%s', async (_l, spoil, _a, act, code, changes) => {
    const w = await broken({ kind });

    await putContracts(w, Z);
    const one = await w.open();

    await spoil(w);
    const before = await w.snap();
    const answer = await act(one);

    expect(answer).toMatchObject({ ok: false, error: { code } });

    if (changes.length > 0) {
      expect(answer).toMatchObject({ error: { isSchemaWritten: true, reason: 'corrupt' } });
      expect(markOf(JSON.parse(await w.get(Z.file)) as never)).toBe('edit');
    } else {
      expect(answer.error).not.toHaveProperty('isSchemaWritten');
    }

    expect(changedOf(before, await w.snap())).toEqual(changes);
    expect(await copyNames(w)).toEqual([]);
  });

  const TOUCHES: [string, Act, string[], string[]][] = [
    ['save Y', (one) => one.save(Y.id, 'edit'), [Z.id, Y.id], [SHARED]],
    ['save Z', (one) => one.save(Z.id, 'edit'), [Z.id, Y.id], [Z.file]],
    ['rename Y', (one) => one.rename(Y.id, 'New'), [Z.id, Y.id], [SHARED]],
    ['write contracts of Y', (one) => one.contracts(Y.id, '/new'), [Z.id, Y.id], [PLACE]],
    [
      'start over Y',
      (one) => one.startOver(Y.id),
      [Z.id, Y.id],
      ['schemas/x.contracts.20261225T100000Z.bak.json', PLACE],
    ],
    ['create N', (one) => one.create('N'), [Z.id, Y.id, 'N'], ['schemas/n.json']],
    ['delete Z', (one) => one.drop(Z.id), [Y.id], [ZC, Z.file]],
    ['delete Y', (one) => one.drop(Y.id), [Z.id], [PLACE, SHARED]],
  ];

  it.each(TOUCHES)(
    'S-11 the first write is %s: project.json is put right',
    async (_l, act, left, files) => {
      const w = await broken({ kind });

      await putContracts(w, Y);
      await putContracts(w, Z);
      const one = await w.open();
      const before = await w.snap();

      ok((await act(one)) as never);
      expect((await w.entries()).map((e) => (left.includes(e.id) ? e.id : e.name))).toEqual(left);
      expect(changedOf(before, await w.snap())).toEqual(['project.json', ...files].sort());
      await calm(w);
    },
  );

  it.each<[string, Pick<Seed, 'id'>, string[]]>([
    ['is of Y', Y, [Z.id]],
    ['is of X by now', X, [X.id, Z.id]],
  ])('S-17 Y is deleted, the shared file %s', async (_l, inside, left) => {
    const w = await broken({ kind });
    const one = await w.open();

    await put(w, inside);
    const sheetNow = await bytesAt(w, SHARED);

    ok(await one.drop(Y.id));
    expect(await bytesAt(w, SHARED)).toBe(inside === X ? sheetNow : undefined);
    expect(await ids(w)).toEqual(left);
    await calm(w);
  });

  /** Contracts of Y as another program left them: a BOM, a key the application does not know. */
  const OF_Y = Buffer.from(`\uFEFF${text({ 'x-team': 'платежи', ...contractsOf(Y.id) })}`);

  it.each<[string, (one: Window, base: ContractsBase) => Promise<unknown>, 'copy' | 'place']>([
    [
      'the contracts of X are written twice',
      async (one, base) => {
        const first = ok(await one.contracts(X.id, '/one', base));

        expect(first.aside).toMatch(/\.bak\.json$/);
        expect(ok(await one.contracts(X.id, '/two')).aside).toBeNull();
      },
      'copy',
    ],
    ['X starts over', async (one) => ok(await one.startOver(X.id)), 'copy'],
    ['X is deleted', async (one) => ok(await one.drop(X.id)), 'place'],
  ])('S-18 the contracts of Y stay when %s', async (_l, act, where) => {
    const w = await broken({ kind, inside: X });

    await putBytes(w, PLACE, OF_Y);
    const before = await w.snap();
    const one = await w.open();
    const seen = ok(await one.loadContracts(X.id));

    expect(seen.kind).toBe('leftover');
    expect(seen).not.toHaveProperty('doc');
    expect(await w.snap()).toEqual(before);
    await act(one, seen as ContractsBase);
    expect(await copies(w)).toEqual(where === 'copy' ? [latin(OF_Y)] : []);

    if (where === 'place') {
      expect(await bytesAt(w, PLACE)).toBe(latin(OF_Y));
    } else {
      expect(JSON.parse(await w.get(PLACE))).toMatchObject({ schemaId: X.id });
    }
  });
});

describe('S-8 a save puts the lost shared file back', () => {
  it.each<[string, Seed, string | null, string[]]>([
    ['Y, opened after the damage, the file is gone', Y, null, [Z.id, Y.id]],
    ['Y, opened after the damage, the file is not JSON', Y, '<<<<', [Z.id, Y.id]],
    ['X, opened before the damage, the file is gone', X, null, [X.id, Z.id]],
  ])('%s', async (_l, one, inside, left) => {
    const { w, window } =
      one === X
        ? await openedBefore(X, Y).then((r) => ({ w: r.w, window: r.one }))
        : await broken().then(async (made) => ({ w: made, window: await made.open() }));

    await put(w, inside);
    ok(await window.save(one.id, 'edit'));
    expect(JSON.parse(await w.get(SHARED))).toMatchObject({ id: one.id });
    expect(await w.markIn(one.id)).toBe('edit');
    expect(await ids(w)).toEqual(left);
    expect(await w.names()).toEqual(['x.json', 'z.json']);
    await calm(w);
  });
});

it.each(KINDS)(
  'S-10 [%s] looking writes nothing but takes the leftover of a write away',
  async (kind) => {
    const w = await broken({ kind });

    await putContracts(w, Y);
    const before = await w.snap();
    const temp = 'schemas/.x.json.0123abcd.tmp';

    await w.put(temp, 'half');
    const one = await w.open();

    for (const { id } of [Z, Y]) {
      ok(await one.load(id));
      ok(await one.loadContracts(id));
    }

    const again = await w.open();

    expect(idsIn(again)).toEqual([Z.id, Y.id]);
    expect(await w.snap()).toEqual(before);
    const writes = [...one.st.log, ...again.st.log].filter((c) => /^(write|mkdir)/.test(c.op));

    expect(writes).toEqual([]);
  },
);

describe('S-12 unknown fields and long numbers', () => {
  // twenty digits each: a number of JavaScript cannot hold one of them
  const num = (n: number): string => `1234567890123456789${n}`;
  const entry = (one: Seed, n: number, at?: string): string =>
    [
      '    {',
      `      "id": "${one.id}",`,
      `      "file": "${one.file}",`,
      `      "name": "${one.name}",`,
      ...(at === undefined ? [] : [`      "updatedAt": "${at}",`]),
      `      "x-n": ${num(n)},`,
      `      "x-deep": { "list": [${num(n)}, 1.5, "ж"] }`,
      '    }',
    ].join('\n');
  const manifest = (entries: string[], at: string): string =>
    `{\n  "formatVersion": 1,\n  "id": "prj_1",\n  "name": "Shop",\n  "createdAt": "2026-01-01T00:00:00.000Z",\n  "updatedAt": "${at}",\n  "x-n": ${num(0)},\n  "schemas": [\n${entries.join(',\n')}\n  ]\n}\n`;
  /** What the text says, every number as it is written: `#1234...`. The order of the keys is not promised. */
  const exact = (value: string): { schemas: unknown[] } =>
    (
      JSON.parse as (
        t: string,
        r: (k: string, v: unknown, c: { source?: string }) => unknown,
      ) => never
    )(value, (_key, v, context) => (typeof v === 'number' ? `#${context.source}` : v));
  const WAS = '2026-02-02T00:00:00.000Z';

  it.each<[string, Act, number]>([
    ['Y is saved', (one) => one.save(Y.id, 'edit'), 3],
    ['Z is saved', (one) => one.save(Z.id, 'edit'), 2],
    ['the contracts of Y are written', (one) => one.contracts(Y.id, '/n'), 3],
  ])(
    '%s: all but the entry of X and the dates is as it was, digit by digit',
    async (_l, act, own) => {
      const w = await broken();
      const all = [entry(X, 1, WAS), entry(Z, 2, WAS), entry(Y, 3, WAS)];

      await w.put('project.json', manifest(all, WAS));
      const one = await w.open();

      ok((await act(one)) as never);
      const left = [entry(Z, 2, own === 2 ? T9 : WAS), entry(Y, 3, own === 3 ? T9 : WAS)];
      const written = await w.get('project.json');

      expect(exact(written)).toEqual(exact(manifest(left, T9)));
      expect(written).not.toContain(num(1));
      // the control: the comparison tells the last digit
      expect(exact(written)).not.toEqual(exact(manifest(left, T9).replaceAll(num(3), num(4))));
    },
  );
});

it('S-13 project.json is not written: nothing is put right, the next opening leaves X out again', async () => {
  const w = await broken();
  const one = await w.open();
  const before = await w.snap();

  one.st.break('writeText', 'project.json');
  expect(await one.rename(Z.id, 'New')).toMatchObject({ ok: false, error: { code: 'io' } });
  expect(await w.snap()).toEqual(before);
  one.st.mend();
  const again = await w.open();

  expect(idsIn(again)).toEqual([Z.id, Y.id]);
  ok(await again.rename(Z.id, 'New'));
  expect((await w.entries()).map((e) => e.name)).toEqual(['New', Y.name]);
});

it('the entry that stays lives on: renamed, saved, given contracts and deleted, one after another', async () => {
  const w = await broken({ entries: [X, Z, Y, seed('sch_w', 'W', SHARED)] });
  const one = await w.open();

  ok(await one.rename(Y.id, 'New'));
  ok(await one.save(Y.id, 'edit'));
  ok(await one.contracts(Y.id, '/new', { kind: 'absent' }));
  const again = await w.open();

  expect(again.name(Y.id)).toBe('New');
  expect(markOf(ok(await again.load(Y.id)) as never)).toBe('edit');
  expect(ok(await again.loadContracts(Y.id))).toMatchObject({ kind: 'ours' });
  ok(await again.drop(Y.id));
  expect(await ids(w)).toEqual([Z.id]);
  expect(await w.names()).toEqual(['z.json']);
});
