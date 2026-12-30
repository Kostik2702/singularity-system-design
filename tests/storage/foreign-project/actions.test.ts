// @vitest-environment node
// Another project lies in the folder of the window; files are put and read past the window.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  markOf,
  ok,
  schemaOf,
  toJsonText,
  at,
} from '@tests/storage/stale-project/support';
import type { Seed, Window } from '@tests/storage/stale-project/support';
import { saveContracts } from '@/storage/projects';
import type { FileTexts } from '@/storage/testing/file-texts';
import { HOLIDAY } from '@/storage/testing/clock';
import { latin } from '@tests/storage/other-branch/support';
import {
  ACTS,
  KINDS,
  MANIFEST,
  NEW_ID,
  SCHEMA_V,
  CONTRACTS_PATH_X,
  SCHEMA_Y,
  callsOf,
  cleanup,
  moveDir,
  refusal,
  createScene,
  theirTree,
  theirs,
  treeOf,
} from './support';
import type { Scene } from './support';

afterEach(cleanup);

describe.each(KINDS)('S-1 no action changes the other project: %s', (kind) => {
  it.each(Object.keys(ACTS))('%s', async (label) => {
    const scene = await createScene(kind);

    await scene.swap();
    const old = await treeOf(scene.inner, scene.aside);
    const held = scene.one.project;

    expect(await ACTS[label]!(scene.one)).toStrictEqual(refusal(scene, label));
    await scene.intact();
    expect(await treeOf(scene.inner, scene.aside)).toEqual(old);
    expect(scene.one.project).toBe(held);
  });

  it.each(Object.keys(ACTS))('%s, the names of all the files are the same', async (label) => {
    const scene = await createScene(kind, { tree: theirTree([SCHEMA_Y, SCHEMA_V]) });

    await scene.swap();
    expect(await ACTS[label]!(scene.one)).toStrictEqual(refusal(scene, label));
    await scene.intact();
  });
});

it('S-1 on a real disk not one file of the other project is even written anew', async () => {
  const scene = await createScene('disk', { tree: theirTree([SCHEMA_Y, SCHEMA_V]) });

  await scene.swap();
  const stamps = async () => {
    const out: Record<string, string> = {};

    for (const relativePath of ['', ...Object.keys(scene.theirs)]) {
      const { ino, mtimeNs } = await fs.stat(path.join(scene.dir, relativePath), { bigint: true });

      out[relativePath] = `${ino} ${mtimeNs}`;
    }

    return out;
  };

  const before = await stamps();

  for (const [label, act] of Object.entries(ACTS)) {
    expect(await act(scene.one)).toStrictEqual(refusal(scene, label));
  }

  expect(await stamps()).toEqual(before);
});

it.each(['creates W', 'saves X', 'writes the contracts of X'])(
  'S-2 the other project has no schemas folder, and none appears: %s',
  async (label) => {
    const scene = await createScene('disk', { tree: { [MANIFEST]: latin(theirs([])) } });

    await scene.swap();
    expect(await ACTS[label]!(scene.one)).toStrictEqual(refusal(scene, label));
    expect(await fs.readdir(scene.dir)).toEqual([MANIFEST]);
    await scene.intact();
  },
);

describe('S-3 the refusals that need no disk stay first', () => {
  const held = (one: Window, change: (entry: { id: string; file: string }) => object) => {
    const { manifest } = one.project;
    const schemas = manifest.schemas.map((entry) => ({ ...entry, ...change(entry) }));

    one.project = { ...one.project, manifest: { ...manifest, schemas } };
  };

  const rows: [string, string, (one: Window) => Promise<{ ok: boolean }>][] = [
    ['creates a schema named with spaces', 'invalid_name', (one) => one.create('   ')],
    ['renames X to spaces', 'invalid_name', (one) => one.rename(SCHEMA_X.id, '   ')],
    ['saves a schema the window has not', 'schema_not_found', (one) => one.save('sch_no', 'e')],
    ['deletes a schema the window has not', 'schema_not_found', (one) => one.drop('sch_no')],
    [
      'saves a schema whose path leads out of schemas/',
      'unsafe_path',
      (one) => {
        held(one, (entry) => (entry.id === SCHEMA_X.id ? { file: '../x.json' } : {}));

        return one.save(SCHEMA_X.id, 'edit');
      },
    ],
    [
      'writes contracts whose path is the file of a schema',
      'contracts_path_conflict',
      (one) => {
        held(one, (entry) => (entry.id === SCHEMA_Z.id ? { file: CONTRACTS_PATH_X } : {}));

        return one.contracts(SCHEMA_X.id, '/edit');
      },
    ],
    [
      'writes the document of Z under X',
      'schema_mismatch',
      (one) =>
        saveContracts(
          { adapter: one.storage, project: one.project },
          { schemaId: SCHEMA_X.id, doc: contractsOf(SCHEMA_Z.id), base: { kind: 'absent' } },
          at,
        ),
    ],
  ];

  it.each(rows)('%s: %s', async (_label, code, act) => {
    const scene = await createScene();

    await scene.swap();
    expect(await act(scene.one)).toMatchObject({ ok: false, error: { code } });
    expect(callsOf(scene)).toEqual([]);
    await scene.intact();
  });
});

describe('S-4 the state of the schema file does not hide the reason', () => {
  const states: Record<string, string | null> = {
    'not JSON': '<<<<<<< ours\n{',
    'the id of X, a newer format': toJsonText({ ...schemaOf(SCHEMA_X.id, 'x'), formatVersion: 99 }),
    'the id of X, other content': toJsonText(schemaOf(SCHEMA_X.id, 'x', 'other')),
    'cannot be read': null,
  };

  it.each(Object.keys(states))('%s', async (state) => {
    const tree = theirTree();
    const content = states[state]!;

    if (content !== null) {
      tree[SCHEMA_X.file] = latin(content);
    }

    const scene = await createScene('memory', { tree });

    await scene.swap();

    if (content === null) {
      scene.one.storage.break('readBytes', SCHEMA_X.file);
    }

    for (const label of ['saves X', 'renames X', 'writes the contracts of X']) {
      expect(await ACTS[label]!(scene.one), label).toStrictEqual(refusal(scene, label));
    }

    expect(await scene.now()).toEqual(tree);
  });
});

it.each([
  ['the case of a letter', 'prj_1', 'PRJ_1'],
  ['a space at the end', 'prj_1', 'prj_1 '],
  ['one letter written with two signs', 'prj_\u0439', 'prj_\u0438\u0306'],
])('S-5 ids that differ only in %s are two projects', async (_label, id, other) => {
  expect(other).not.toBe(id);
  const scene = await createScene('memory', { id, tree: theirTree([SCHEMA_Y], { id: other }) });

  expect(scene.one.project.manifest.id).toBe(id);
  await scene.swap();
  expect(await scene.one.save(SCHEMA_X.id, 'edit')).toStrictEqual(refusal(scene));
  await scene.intact();
});

describe.each(KINDS)('S-6 the same id is the same project: %s', (kind) => {
  const schemaQ: Seed = { id: 'sch_q', name: 'q', file: 'schemas/q.json' };
  const arrange: Record<string, (scene: Scene) => Promise<void>> = {
    async 'a copy with another name and one schema more'(scene) {
      await scene.world.put(schemaQ.file, toJsonText(schemaOf(schemaQ.id, schemaQ.name)));
      const raw = await scene.world.raw();
      const schemas = [...raw.schemas, { id: schemaQ.id, file: schemaQ.file, name: schemaQ.name }];
      const createdAt = '2020-01-01T00:00:00.000Z';

      await scene.world.put(MANIFEST, toJsonText({ ...raw, name: 'Copy', createdAt, schemas }));
      // Another folder with another number, the same bytes
      const tree = await treeOf(scene.inner, scene.dir);

      await moveDir(scene.inner, scene.dir, scene.aside);
      const { lay } = await import('./support');

      await lay(scene.inner, scene.dir, tree);
    },
    async 'a backup made before the last saves of X'(scene) {
      const tree: FileTexts = await treeOf(scene.inner, scene.dir);

      ok(await scene.one.save(SCHEMA_X.id, 'later'));
      ok(await scene.one.save(SCHEMA_X.id, 'latest'));
      await scene.inner.remove(scene.dir);
      const { lay } = await import('./support');

      await lay(scene.inner, scene.dir, tree);
    },
    async 'the folder itself, taken away and brought back'(scene) {
      await scene.swap();
      expect(await scene.one.save(SCHEMA_X.id, 'refused')).toStrictEqual(refusal(scene));
      await scene.back();
    },
  };

  it.each(Object.keys(arrange))('%s', async (what) => {
    const scene = await createScene(kind);

    await arrange[what]!(scene);
    ok(await scene.one.save(SCHEMA_X.id, 'edit'));
    const made = ok(await scene.one.create('w'));

    expect(await scene.world.markIn(SCHEMA_X.id)).toBe('edit');
    expect(JSON.parse(await scene.world.get('schemas/w.json'))).toMatchObject({
      id: made.schema.id,
    });
    const ids = (await scene.world.entries()).map((entry) => entry.id);

    expect(ids).toEqual(expect.arrayContaining([SCHEMA_X.id, SCHEMA_Z.id, made.schema.id]));

    if (what.startsWith('a copy')) {
      expect(ids).toContain(schemaQ.id);
      expect(markOf(JSON.parse(await scene.world.get(schemaQ.file)) as never)).toBeUndefined();
      expect((await scene.world.raw()).name).toBe('Copy');
    }

    expect((await scene.world.raw()).id).toBe('prj_1');
    await scene.world.healthy();
  });
});

describe('S-7 project.json is not there or cannot be read: the rules of before', () => {
  const ofY = { ...theirTree() };
  const without = (tree: FileTexts): FileTexts =>
    Object.fromEntries(Object.entries(tree).filter(([relativePath]) => relativePath !== MANIFEST));
  const withManifest = (content: string): FileTexts => ({ ...ofY, [MANIFEST]: latin(content) });
  const bare = JSON.parse(theirs([SCHEMA_Y])) as Record<string, unknown>;

  it('the own folder without project.json: it is created with the id of the window', async () => {
    const scene = await createScene();

    await scene.world.remove(MANIFEST);
    ok(await scene.one.save(SCHEMA_X.id, 'edit'));
    expect(await scene.world.raw()).toMatchObject({ id: 'prj_1', updatedAt: HOLIDAY });
    expect(await scene.world.markIn(SCHEMA_X.id)).toBe('edit');
  });

  it.each(KINDS)('there is no folder at all, and none is made: %s', async (kind) => {
    const scene = await createScene(kind);

    await moveDir(scene.inner, scene.dir, scene.aside);
    expect(await scene.one.save(SCHEMA_X.id, 'edit')).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    expect((await scene.inner.list(scene.root)).map((entry) => entry.name)).toEqual(['proj-old']);
  });

  it.each<[string, FileTexts, object]>([
    ['Y in x.json, no project.json', without(ofY), { code: 'schema_mismatch' }],
    ['not JSON', withManifest('<<<<'), { code: 'manifest_unreadable', reason: 'corrupt' }],
    [
      'no id',
      withManifest(toJsonText({ ...bare, id: undefined })),
      { code: 'manifest_unreadable', reason: 'corrupt' },
    ],
    [
      'an empty id',
      withManifest(toJsonText({ ...bare, id: '' })),
      { code: 'manifest_unreadable', reason: 'corrupt' },
    ],
    [
      'the id is a number',
      withManifest(toJsonText({ ...bare, id: 7 })),
      { code: 'manifest_unreadable', reason: 'corrupt' },
    ],
    [
      'a newer format',
      withManifest(toJsonText({ ...bare, formatVersion: 99 })),
      { code: 'manifest_unreadable', reason: 'newer_version' },
    ],
  ])('%s', async (_label, tree, error) => {
    const scene = await createScene('memory', { tree });

    await scene.swap();
    const result = await scene.one.save(SCHEMA_X.id, 'edit');

    expect(result).toMatchObject({ ok: false, error });
    expect(result).not.toHaveProperty('error.schemaWritten');
    expect(await scene.now()).toEqual(tree);
  });

  it('control: the same folder with a good project.json is refused as another project', async () => {
    const scene = await createScene('memory', { tree: withManifest(toJsonText(bare)) });

    await scene.swap();
    expect(bare.id).toBe(NEW_ID);
    expect(await scene.one.save(SCHEMA_X.id, 'edit')).toStrictEqual(refusal(scene));
  });
});
