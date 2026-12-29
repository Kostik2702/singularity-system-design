// @vitest-environment node
// SSD-796 (tester): what a project with several entries of one schema file opens as, and when it does not. Scenarios
// S-1 ... S-6 and the storage part of S-9 of the ticket.
import { afterEach, describe, expect, it } from 'vitest';
import type { ProjectOpenResult, ProjectListing } from '@/common/types/storage/project';
import { listProjects, openProject } from '@/storage/projects';
import { Tap, contractsOf, ok, schemaOf, text } from '@tests/storage/stale-project/support';
import type { Seed, World } from '@tests/storage/stale-project/support';
import {
  KINDS,
  PLACE,
  SHARED,
  X,
  Y,
  Z,
  broken,
  cleanup,
  entryOf,
  idsIn,
  namesIn,
  put,
  putContracts,
  seed,
  sheet,
} from './support';

afterEach(cleanup);

async function openWith(w: World) {
  const tap = new Tap(w.inner);

  return { tap, answer: await openProject(tap, w.dir) };
}

async function listWith(w: World) {
  const tap = new Tap(w.inner);
  const all = ok(await listProjects(tap, w.root));

  expect(all).toHaveLength(1);

  return { tap, listed: all[0]! };
}

const codeOf = (one: ProjectOpenResult | ProjectListing): string | undefined =>
  'error' in one ? one.error.code : undefined;
const readsInSchemas = (tap: Tap): string[] =>
  tap.log.filter((c) => /^read/.test(c.op) && c.path.includes('/schemas/')).map((c) => c.path);

describe.each(KINDS)('%s', (kind) => {
  it.each<[string, Seed, Seed[], Seed]>([
    ['Y', Y, [Z, Y], X],
    ['X', X, [X, Z], Y],
  ])(
    'S-1 the sheet of %s is in the file: its entry stays in its place',
    async (_l, inside, left, out) => {
      const w = await broken({ kind, inside });

      await putContracts(w, inside);
      const { answer } = await openWith(w);

      expect(answer).toMatchObject({
        ok: true,
        shared: [{ file: SHARED, kept: inside.name, removed: [out.name] }],
      });
      const one = await w.open();

      expect(namesIn(one)).toEqual(left.map((s) => s.name));
      expect(one.project.manifest.schemas).toEqual(left.map(entryOf));

      for (const { id } of left) {
        expect(ok(await one.load(id)).nodes[0]!.name).toBe(`Of ${id}`);
      }

      expect(ok(await one.loadContracts(inside.id))).toEqual({
        kind: 'ours',
        doc: contractsOf(inside.id),
      });
      expect((await one.load(out.id)).ok).toBe(false);
    },
  );

  it.each<[string, (w: World) => Promise<unknown>, Seed[]?]>([
    ['there is no shared file', (w) => put(w, null)],
    ['it is not JSON', (w) => put(w, '<<<<<<< HEAD\n{"id":"sch_y"}')],
    ['it has no `id`', (w) => put(w, '{"formatVersion":1,"nodes":[{"id":"sch_y"}]}')],
    ['its `id` is empty', (w) => put(w, sheet({ id: '' }))],
    [
      'its `id` is the number 123, that of X the string "123"',
      (w) => put(w, sheet(Y, { id: 123 })),
      [{ ...X, id: '123' }, Z, Y],
    ],
    ['its `id` is of no schema of the project', (w) => put(w, sheet({ id: 'sch_q' }))],
    ['its `id` is that of Z, which has a file of its own', (w) => put(w, Z)],
    ['its `id` is `constructor`', (w) => put(w, sheet({ id: 'constructor' }))],
    ['its `id` is `__proto__`', (w) => put(w, sheet({ id: '__proto__' }))],
    [
      'the entries name a contracts file, its `schemaId` is Y',
      (w) => w.put(PLACE, text(contractsOf(Y.id))),
      [{ ...X, file: PLACE }, Z, { ...Y, file: PLACE }],
    ],
    [
      'two shared files, the owner is found for the first alone',
      (w) => w.put('schemas/a.json', sheet({ id: 'sch_q' })),
      [X, Z, Y, seed('sch_a', 'A', 'schemas/a.json'), seed('sch_b', 'B', 'schemas/a.json')],
    ],
    [
      'two shared files, the owner is found for the second alone',
      (w) => w.put('schemas/a.json', sheet({ id: 'sch_q' })),
      [seed('sch_a', 'A', 'schemas/a.json'), seed('sch_b', 'B', 'schemas/a.json'), X, Z, Y],
    ],
  ])('S-4 the owner is not seen, %s: corrupt, every file whole', async (_l, arrange, entries) => {
    const w = await broken({ kind, entries });

    await arrange(w);
    const before = await w.snap();
    const { answer } = await openWith(w);
    const { listed } = await listWith(w);

    for (const one of [answer, listed]) {
      expect(one).toMatchObject({
        error: {
          code: 'corrupt',
          path: w.path('project.json'),
          formatErrors: expect.arrayContaining([
            expect.objectContaining({ code: 'duplicate_file' }),
          ]) as unknown,
        },
      });
    }

    expect(await w.snap()).toEqual(before);
  });

  it('S-4 the control: the owner comes back, and the same project opens', async () => {
    const w = await broken({ kind, entries: [{ ...X, id: '123' }, Z, Y] });

    for (const inside of [null, '<<<<', sheet(Y, { id: 123 }), { id: 'constructor' }]) {
      await put(w, inside);
      expect((await openWith(w)).answer.ok).toBe(false);
      await put(w, Y);
      expect((await openWith(w)).answer.ok).toBe(true);
    }
  });
});

const many = (n: number, one: Seed, file = SHARED) =>
  Array.from({ length: n }, (_, i) => seed(`${one.id}_${i}`, `${one.name} ${i}`, file));

describe('S-2 more entries and more shared files', () => {
  const W = seed('sch_w', 'Склад', SHARED);
  const [A, B] = [seed('sch_a', 'A', 'schemas/a.json'), seed('sch_b', 'B', 'schemas/a.json')];

  it.each<[string, readonly Seed[], string[], object[]]>([
    [
      'three of one file, the owner in the middle',
      [X, Y, Z, W],
      [Y.id, Z.id],
      [{ file: SHARED, kept: Y.name, removed: [X.name, W.name] }],
    ],
    [
      'two files of two entries each, mixed',
      [A, X, Z, B, Y],
      [Z.id, B.id, Y.id],
      [
        { file: A.file, kept: 'B', removed: ['A'] },
        { file: SHARED, kept: Y.name, removed: [X.name] },
      ],
    ],
    [
      'X and Y of one name',
      [{ ...X, name: Y.name }, Z, Y],
      [Z.id, Y.id],
      [{ file: SHARED, kept: Y.name, removed: [Y.name] }],
    ],
    [
      'X and Y of x.json and W of X.json',
      [X, Z, Y, { ...W, file: 'schemas/X.json' }],
      [Z.id, Y.id, W.id],
      [{ file: SHARED, kept: Y.name, removed: [X.name] }],
    ],
    [
      'twenty of one file, the owner the last',
      [...many(19, X), Y, Z],
      [Y.id, Z.id],
      [{ file: SHARED, kept: Y.name, removed: many(19, X).map((e) => e.name) }],
    ],
  ])('%s', async (_l, entries, left, shared) => {
    const w = await broken({ entries });

    if (entries.includes(A)) {
      await w.put(A.file, sheet(B));
    }

    const { answer } = await openWith(w);

    expect(answer).toMatchObject({ ok: true, shared });
    expect((answer as ProjectOpenResult).shared).toHaveLength(shared.length);
    const one = await w.open();

    expect(idsIn(one)).toEqual(left);

    // every one of them opens with what is its own
    for (const id of left) {
      expect(ok(await one.load(id)).nodes[0]!.name).toBe(`Of ${id}`);
    }

    const { listed } = await listWith(w);

    expect(listed).toMatchObject({ manifest: { schemas: left.map((id) => ({ id })) } });
  });

  it('entries of X.json and x.json alone are no damage (G-4)', async () => {
    const w = await broken({ entries: [X, Z, { ...Y, file: 'schemas/X.json' }], inside: X });
    const { tap, answer } = await openWith(w);

    expect(answer).not.toHaveProperty('shared');
    expect(answer).toMatchObject({ value: { manifest: { schemas: { length: 3 } } } });
    expect(readsInSchemas(tap)).toEqual([]);
  });
});

describe('S-3 only the id is asked of the shared file', () => {
  const { nodes, edges, layout } = schemaOf(Y.id, 'Старое') as unknown as Record<string, object[]>;
  const big = {
    formatVersion: 1,
    kind: 'architecture',
    name: 'Старое',
    nodes,
    edges,
    layout,
    'x-big': 'ы'.repeat(2_700_000),
  };

  it.each<[string, string, string?]>([
    ['starts with a BOM', `\uFEFF${sheet(Y)}`],
    ['is over 5 MB, the key `id` the last', text({ ...big, id: Y.id })],
    ['has a key `schemaId` with the id of X too', sheet(Y, { schemaId: X.id })],
    [
      'has an edge to a node that is not there',
      sheet(Y, {
        edges: [{ id: 'e_1', type: 'http', from: { node: 'n_1' }, to: { node: 'n_404' } }],
      }),
      'corrupt',
    ],
    ['is of a newer format', sheet(Y, { formatVersion: 99 }), 'newer_version'],
  ])('%s', async (label, content, refusal) => {
    if (label.includes('5 MB')) {
      expect(Buffer.byteLength(content)).toBeGreaterThan(5_000_000);
    }

    const w = await broken({ inside: content });
    const one = await w.open();

    expect(idsIn(one)).toEqual([Z.id, Y.id]);
    const y = await one.load(Y.id);

    if (refusal === undefined) {
      expect(ok(y).id).toBe(Y.id);
    } else {
      expect(y).toMatchObject({ ok: false, error: { code: refusal, path: w.path(SHARED) } });
      expect((y as { error: { formatErrors: unknown[] } }).error.formatErrors).not.toEqual([]);
    }

    expect(ok(await one.load(Z.id)).nodes[0]!.name).toBe(`Of ${Z.id}`);
  });
});

describe('S-5 the shared file cannot be read: io, never "damaged", and asked again', () => {
  it.each<[string, (tap: Tap, w: World) => Promise<unknown>, object]>([
    [
      'the list',
      async (tap, w) => ok(await listProjects(tap, w.root))[0],
      { error: { code: 'io', path: `/work/proj/${SHARED}` } },
    ],
    [
      'the opening',
      (tap, w) => openProject(tap, w.dir),
      { ok: false, error: { code: 'io', path: `/work/proj/${SHARED}` } },
    ],
  ])('%s', async (_l, act, answer) => {
    const w = await broken();
    const before = await w.snap();
    const tap = new Tap(w.inner);

    tap.break('readBytes', SHARED);
    tap.break('readText', SHARED);
    expect(await act(tap, w)).toMatchObject(answer);
    expect(await w.snap()).toEqual(before);
    tap.mend();
    const good = await act(tap, w);

    expect(good).not.toHaveProperty('error');
    expect(await w.snap()).toEqual(before);
  });

  it('a creation in the open project', async () => {
    const w = await broken();
    const one = await w.open();
    const before = await w.snap();

    one.st.break('readBytes', SHARED);
    expect(await one.create('N')).toMatchObject({
      ok: false,
      error: { code: 'manifest_unreadable', reason: 'io', path: w.path('project.json') },
    });
    expect(await w.snap()).toEqual(before);
    one.st.mend();
    ok(await one.create('N'));
    expect((await w.entries()).map((e) => e.name)).toEqual([Z.name, Y.name, 'N']);
  });
});

describe('S-6 a shared file beside another damage is not repaired', () => {
  const raw = (w: World, change: (all: Record<string, unknown>) => object) => async () =>
    w.put('project.json', text(change(await w.raw())));
  const OUT = 'schemas/../x.json';

  it.each<[string, readonly Seed[], ((w: World) => Promise<unknown>) | null, string]>([
    ['the entry of Y twice', [X, Z, Y, Y], null, 'corrupt'],
    [
      'a second entry of Z with another file',
      [X, Z, Y, { ...Z, file: 'schemas/z2.json' }],
      null,
      'corrupt',
    ],
    ['an entry with the id `constructor`', [X, Z, Y, seed('constructor', 'C')], null, 'corrupt'],
    [
      'the key `__proto__` in the root',
      [X, Z, Y],
      async (w) =>
        w.put('project.json', (await w.get('project.json')).replace('{', '{"__proto__":{"a":1},')),
      'corrupt',
    ],
    [
      'an entry without `name`',
      [X, Z, Y],
      (w) =>
        raw(w, (all) => ({
          ...all,
          schemas: [...(all.schemas as object[]), { id: 'sch_n', file: 'schemas/n.json' }],
        }))(),
      'corrupt',
    ],
    [
      'a newer `formatVersion`',
      [X, Z, Y],
      (w) => raw(w, (all) => ({ ...all, formatVersion: 99 }))(),
      'newer_version',
    ],
    [
      'the path leads out of schemas/',
      [{ ...X, file: OUT }, Z, { ...Y, file: OUT }],
      null,
      'corrupt',
    ],
    [
      'the path of the second shared file leads out of schemas/',
      [X, Z, Y, seed('sch_a', 'A', OUT), seed('sch_b', 'B', OUT)],
      null,
      'corrupt',
    ],
  ])('%s', async (_l, entries, arrange, code) => {
    const w = await broken({ entries: [X, Z, Y] });

    await w.put('x.json', sheet(Y));
    await w.edit(() => entries.map(entryOf) as never);
    await arrange?.(w);
    const before = await w.snap();
    const { tap, answer } = await openWith(w);
    const { tap: of, listed } = await listWith(w);

    expect([codeOf(answer), codeOf(listed)]).toEqual([code, code]);
    expect(await w.snap()).toEqual(before);
    expect([...readsInSchemas(tap), ...readsInSchemas(of)]).toEqual([]);
    expect([...tap.log, ...of.log].map((c) => c.path)).not.toContain(w.path('x.json'));
  });

  it('the control: the same journal sees the read of a project that is repaired', async () => {
    const w = await broken();

    expect(readsInSchemas((await openWith(w)).tap)).toEqual([w.path(SHARED)]);
    expect(readsInSchemas((await listWith(w)).tap)).toEqual([w.path(SHARED)]);
  });
});

it('S-9 the list: the broken project keeps its place by date, with the schemas that stay', async () => {
  const A = seed('sch_a', 'A', 'schemas/a.json');
  const w = await broken({ entries: [X, A, Z, Y, { ...A, id: 'sch_b' }] });

  await w.put(A.file, sheet(A));
  const older = w.inner.join(w.root, 'older');

  await w.inner.mkdir(older);
  await w.inner.writeText(
    w.inner.join(older, 'project.json'),
    text({
      ...(await w.raw()),
      id: 'prj_o',
      name: 'Older',
      updatedAt: '2020-01-01T00:00:00.000Z',
      schemas: [],
    }),
  );
  const all = ok(await listProjects(new Tap(w.inner), w.root));

  expect(all.map((p) => 'manifest' in p && [p.manifest.name, p.manifest.schemas.length])).toEqual([
    ['Proj', 3],
    ['Older', 0],
  ]);
  // S-10: neither the list nor the opening writes
  expect(await w.raw()).toMatchObject({ schemas: { length: 5 } });
});
