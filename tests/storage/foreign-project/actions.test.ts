// @vitest-environment node
// SSD-799 (tester): S-1 … S-7. Another project lies in the folder of the window. The expectations are those of the
// ticket, the files are put and read past the window.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  T9,
  X,
  Z,
  contractsOf,
  markOf,
  ok,
  schemaOf,
  text,
  at,
} from '@tests/storage/stale-project/support';
import type { Seed, Window } from '@tests/storage/stale-project/support';
import { saveContracts } from '@/storage/projects';
import {
  ACTS,
  KINDS,
  MANIFEST,
  NEW_ID,
  V,
  XC,
  Y,
  callsOf,
  cleanup,
  moveDir,
  refusal,
  scene,
  theirTree,
  theirs,
  treeOf,
} from './support';
import type { Scene, Tree } from './support';

afterEach(cleanup);
const latin = (value: string) => Buffer.from(value).toString('latin1');

describe.each(KINDS)('S-1 no action changes the other project: %s', (kind) => {
  it.each(Object.keys(ACTS))('%s', async (label) => {
    const s = await scene(kind);

    await s.swap();
    const old = await treeOf(s.inner, s.aside);
    const held = s.one.project;

    expect(await ACTS[label]!(s.one)).toStrictEqual(refusal(s, label));
    await s.intact();
    expect(await treeOf(s.inner, s.aside)).toEqual(old);
    expect(s.one.project).toBe(held);
  });

  it.each(Object.keys(ACTS))('%s, the names of all the files are the same', async (label) => {
    const s = await scene(kind, { tree: theirTree([Y, V]) });

    await s.swap();
    expect(await ACTS[label]!(s.one)).toStrictEqual(refusal(s, label));
    await s.intact();
  });
});

it('S-1 on a real disk not one file of the other project is even written anew', async () => {
  const s = await scene('disk', { tree: theirTree([Y, V]) });

  await s.swap();
  const stamps = async () => {
    const out: Record<string, string> = {};

    for (const rel of ['', ...Object.keys(s.theirs)]) {
      const { ino, mtimeNs } = await fs.stat(path.join(s.dir, rel), { bigint: true });

      out[rel] = `${ino} ${mtimeNs}`;
    }

    return out;
  };

  const before = await stamps();

  for (const [label, act] of Object.entries(ACTS)) {
    expect(await act(s.one)).toStrictEqual(refusal(s, label));
  }

  expect(await stamps()).toEqual(before);
});

it.each(['creates W', 'saves X', 'writes the contracts of X'])(
  'S-2 the other project has no schemas folder, and none appears: %s',
  async (label) => {
    const s = await scene('disk', { tree: { [MANIFEST]: latin(theirs([])) } });

    await s.swap();
    expect(await ACTS[label]!(s.one)).toStrictEqual(refusal(s, label));
    expect(await fs.readdir(s.dir)).toEqual([MANIFEST]);
    await s.intact();
  },
);

describe('S-3 the refusals that need no disk stay first', () => {
  const held = (one: Window, change: (e: { id: string; file: string }) => object) => {
    const { manifest } = one.project;
    const schemas = manifest.schemas.map((e) => ({ ...e, ...change(e) }));

    one.project = { ...one.project, manifest: { ...manifest, schemas } };
  };

  const rows: [string, string, (one: Window) => Promise<{ ok: boolean }>][] = [
    ['creates a schema named with spaces', 'invalid_name', (one) => one.create('   ')],
    ['renames X to spaces', 'invalid_name', (one) => one.rename(X.id, '   ')],
    ['saves a schema the window has not', 'schema_not_found', (one) => one.save('sch_no', 'e')],
    ['deletes a schema the window has not', 'schema_not_found', (one) => one.drop('sch_no')],
    [
      'saves a schema whose path leads out of schemas/',
      'unsafe_path',
      (one) => {
        held(one, (e) => (e.id === X.id ? { file: '../x.json' } : {}));

        return one.save(X.id, 'edit');
      },
    ],
    [
      'writes contracts whose path is the file of a schema',
      'contracts_path_conflict',
      (one) => {
        held(one, (e) => (e.id === Z.id ? { file: XC } : {}));

        return one.contracts(X.id, '/edit');
      },
    ],
    [
      'writes the document of Z under X',
      'schema_mismatch',
      (one) =>
        saveContracts(
          { adapter: one.st, project: one.project },
          { schemaId: X.id, doc: contractsOf(Z.id), base: { kind: 'absent' } },
          at,
        ),
    ],
  ];

  it.each(rows)('%s: %s', async (_label, code, act) => {
    const s = await scene();

    await s.swap();
    expect(await act(s.one)).toMatchObject({ ok: false, error: { code } });
    expect(callsOf(s)).toEqual([]);
    await s.intact();
  });
});

describe('S-4 the state of the schema file does not hide the reason', () => {
  const states: Record<string, string | null> = {
    'not JSON': '<<<<<<< ours\n{',
    'the id of X, a newer format': text({ ...schemaOf(X.id, 'x'), formatVersion: 99 }),
    'the id of X, other content': text(schemaOf(X.id, 'x', 'other')),
    'cannot be read': null,
  };

  it.each(Object.keys(states))('%s', async (state) => {
    const tree = theirTree();
    const content = states[state]!;

    if (content !== null) {
      tree[X.file] = latin(content);
    }

    const s = await scene('memory', { tree });

    await s.swap();

    if (content === null) {
      s.one.st.break('readBytes', X.file);
    }

    for (const label of ['saves X', 'renames X', 'writes the contracts of X']) {
      expect(await ACTS[label]!(s.one), label).toStrictEqual(refusal(s, label));
    }

    expect(await s.now()).toEqual(tree);
  });
});

it.each([
  ['the case of a letter', 'prj_1', 'PRJ_1'],
  ['a space at the end', 'prj_1', 'prj_1 '],
  ['one letter written with two signs', 'prj_\u0439', 'prj_\u0438\u0306'],
])('S-5 ids that differ only in %s are two projects', async (_label, id, other) => {
  expect(other).not.toBe(id);
  const s = await scene('memory', { id, tree: theirTree([Y], { id: other }) });

  expect(s.one.project.manifest.id).toBe(id);
  await s.swap();
  expect(await s.one.save(X.id, 'edit')).toStrictEqual(refusal(s));
  await s.intact();
});

describe.each(KINDS)('S-6 the same id is the same project: %s', (kind) => {
  const Q: Seed = { id: 'sch_q', name: 'q', file: 'schemas/q.json' };
  const arrange: Record<string, (s: Scene) => Promise<void>> = {
    async 'a copy with another name and one schema more'(s) {
      await s.w.put(Q.file, text(schemaOf(Q.id, Q.name)));
      const raw = await s.w.raw();
      const schemas = [...raw.schemas, { id: Q.id, file: Q.file, name: Q.name }];
      const createdAt = '2020-01-01T00:00:00.000Z';

      await s.w.put(MANIFEST, text({ ...raw, name: 'Copy', createdAt, schemas }));
      // another folder with another number, the same bytes
      const tree = await treeOf(s.inner, s.dir);

      await moveDir(s.inner, s.dir, s.aside);
      const { lay } = await import('./support');

      await lay(s.inner, s.dir, tree);
    },
    async 'a backup made before the last saves of X'(s) {
      const tree: Tree = await treeOf(s.inner, s.dir);

      ok(await s.one.save(X.id, 'later'));
      ok(await s.one.save(X.id, 'latest'));
      await s.inner.remove(s.dir);
      const { lay } = await import('./support');

      await lay(s.inner, s.dir, tree);
    },
    async 'the folder itself, taken away and brought back'(s) {
      await s.swap();
      expect(await s.one.save(X.id, 'refused')).toStrictEqual(refusal(s));
      await s.back();
    },
  };

  it.each(Object.keys(arrange))('%s', async (what) => {
    const s = await scene(kind);

    await arrange[what]!(s);
    ok(await s.one.save(X.id, 'edit'));
    const made = ok(await s.one.create('w'));

    expect(await s.w.markIn(X.id)).toBe('edit');
    expect(JSON.parse(await s.w.get('schemas/w.json'))).toMatchObject({ id: made.schema.id });
    const ids = (await s.w.entries()).map((e) => e.id);

    expect(ids).toEqual(expect.arrayContaining([X.id, Z.id, made.schema.id]));

    if (what.startsWith('a copy')) {
      expect(ids).toContain(Q.id);
      expect(markOf(JSON.parse(await s.w.get(Q.file)) as never)).toBeUndefined();
      expect((await s.w.raw()).name).toBe('Copy');
    }

    expect((await s.w.raw()).id).toBe('prj_1');
    await s.w.healthy();
  });
});

describe('S-7 project.json is not there or cannot be read: the rules of before', () => {
  const ofY = { ...theirTree() };
  const without = (tree: Tree): Tree =>
    Object.fromEntries(Object.entries(tree).filter(([rel]) => rel !== MANIFEST));
  const withManifest = (content: string): Tree => ({ ...ofY, [MANIFEST]: latin(content) });
  const bare = JSON.parse(theirs([Y])) as Record<string, unknown>;

  it('the own folder without project.json: it is created with the id of the window', async () => {
    const s = await scene();

    await s.w.remove(MANIFEST);
    ok(await s.one.save(X.id, 'edit'));
    expect(await s.w.raw()).toMatchObject({ id: 'prj_1', updatedAt: T9 });
    expect(await s.w.markIn(X.id)).toBe('edit');
  });

  it.each(KINDS)('there is no folder at all, and none is made: %s', async (kind) => {
    const s = await scene(kind);

    await moveDir(s.inner, s.dir, s.aside);
    expect(await s.one.save(X.id, 'edit')).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    expect((await s.inner.list(s.root)).map((e) => e.name)).toEqual(['proj-old']);
  });

  it.each<[string, Tree, object]>([
    ['Y in x.json, no project.json', without(ofY), { code: 'schema_mismatch' }],
    ['not JSON', withManifest('<<<<'), { code: 'manifest_unreadable', reason: 'corrupt' }],
    [
      'no id',
      withManifest(text({ ...bare, id: undefined })),
      { code: 'manifest_unreadable', reason: 'corrupt' },
    ],
    [
      'an empty id',
      withManifest(text({ ...bare, id: '' })),
      { code: 'manifest_unreadable', reason: 'corrupt' },
    ],
    [
      'the id is a number',
      withManifest(text({ ...bare, id: 7 })),
      { code: 'manifest_unreadable', reason: 'corrupt' },
    ],
    [
      'a newer format',
      withManifest(text({ ...bare, formatVersion: 99 })),
      { code: 'manifest_unreadable', reason: 'newer_version' },
    ],
  ])('%s', async (_label, tree, error) => {
    const s = await scene('memory', { tree });

    await s.swap();
    const result = await s.one.save(X.id, 'edit');

    expect(result).toMatchObject({ ok: false, error });
    expect(result).not.toHaveProperty('error.schemaWritten');
    expect(await s.now()).toEqual(tree);
  });

  it('control: the same folder with a good project.json is refused as another project', async () => {
    const s = await scene('memory', { tree: withManifest(text(bare)) });

    await s.swap();
    expect(bare.id).toBe(NEW_ID);
    expect(await s.one.save(X.id, 'edit')).toStrictEqual(refusal(s));
  });
});
