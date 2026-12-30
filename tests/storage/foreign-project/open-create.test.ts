// @vitest-environment node
// SSD-799 (tester): S-8 … S-12, S-14, S-24 and S-27: a project created, opened and its schemas read while another
// project comes into the folder; and the folder swapped between two readings of project.json.
import { afterEach, describe, expect, it } from 'vitest';
import { createProject, openProject } from '@/storage/projects';
import {
  Tap,
  SCHEMA_X,
  SCHEMA_Z,
  at,
  contractsOf,
  ok,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import {
  ACTS,
  KINDS,
  MANIFEST,
  CONTRACTS_PATH_X,
  SCHEMA_Y,
  callsOf,
  cleanup,
  lay,
  ofContracts,
  refusal,
  rootOf,
  createScene,
  theirTree,
  treeOf,
} from './support';
import type { Scene, Tree } from './support';

afterEach(cleanup);

function latin(value: string) {
  return Buffer.from(value).toString('latin1');
}

describe.each(KINDS)('S-8 another project comes while the project is created: %s', (kind) => {
  it.each<[string, Tree]>([
    [
      'without schemas, the folder schemas is empty',
      { 'schemas/': '', [MANIFEST]: theirTree([])[MANIFEST]! },
    ],
    ['with Y and its contracts', theirTree()],
  ])('%s', async (_label, tree) => {
    const { inner, root } = await rootOf(kind);
    const storage = new Tap(inner);
    const chat = inner.join(root, 'chat');

    storage.before({ op: 'readText', ends: `chat/${MANIFEST}`, nth: 1 }, () =>
      lay(inner, chat, tree),
    );
    expect(await createProject(storage, { root, name: 'Chat' }, at)).toStrictEqual({
      ok: false,
      error: { code: 'project_mismatch', path: inner.join(chat, MANIFEST) },
    });
    expect(await treeOf(inner, chat)).toEqual(tree);
    const again = ok(await createProject(storage, { root, name: 'Chat' }, at));

    expect(again.dir).toBe(inner.join(root, 'chat-2'));
    expect(await treeOf(inner, chat)).toEqual(tree);
    expect((await inner.list(root)).map((entry) => entry.name).sort()).toEqual(['chat', 'chat-2']);
  });
});

it.each<[string, string, string]>([
  ['not JSON', '{broken', 'corrupt'],
  ['empty', '', 'corrupt'],
  ['of a newer format', '{"formatVersion":99}', 'newer_version'],
  ['closed to reading', '{}', 'io'],
])(
  'S-27 a project.json that came and is %s: the empty schemas stays',
  async (label, content, reason) => {
    const { inner, root } = await rootOf('memory');
    const storage = new Tap(inner);
    const chat = inner.join(root, 'chat');
    const tree: Tree = { 'schemas/': '', [MANIFEST]: latin(content) };

    if (label.startsWith('closed')) {
      storage.break('readText', `chat/${MANIFEST}`);
    }

    storage.before({ op: 'readText', ends: `chat/${MANIFEST}`, nth: 1 }, () =>
      lay(inner, chat, tree),
    );
    expect(await createProject(storage, { root, name: 'Chat' }, at)).toMatchObject({
      ok: false,
      error: { code: 'manifest_unreadable', reason },
    });
    expect(await treeOf(inner, chat)).toEqual(tree);
  },
);

it('control: a creation that fails by itself still takes its empty folder away', async () => {
  const { inner, root } = await rootOf('memory');
  const storage = new Tap(inner);

  storage.break('writeText', MANIFEST);
  expect(await createProject(storage, { root, name: 'Chat' }, at)).toMatchObject({ ok: false });
  expect(await inner.list(root)).toEqual([]);
});

describe('S-9 a schema opened in the window names the other project', () => {
  it.each([SCHEMA_X, SCHEMA_Z])('$name', async (seed) => {
    const scene = await createScene();

    await scene.swap();
    expect(await scene.one.load(seed.id)).toStrictEqual(refusal(scene));
    await scene.intact();
  });
});

it.each([
  ['not JSON', '<<<<'],
  ['of a newer format', toJsonText({ ...schemaOf(SCHEMA_Y.id, 'y'), formatVersion: 99 })],
  ['cannot be read', null],
])('S-10 the schema file of the other project is %s: its project is told', async (_, content) => {
  const tree = theirTree();

  if (content !== null) {
    tree[SCHEMA_X.file] = latin(content);
  }

  const scene = await createScene('memory', { tree });

  await scene.swap();

  if (content === null) {
    scene.one.storage.break('readText', SCHEMA_X.file);
  }

  expect(await scene.one.load(SCHEMA_X.id)).toStrictEqual(refusal(scene));
  expect(await scene.now()).toEqual(tree);
});

describe('S-11 an opening that failed answers as before in the own project or in one nobody knows', () => {
  const ofY = toJsonText(schemaOf(SCHEMA_Y.id, 'y'));

  it.each<[string, string, (scene: Scene) => Promise<void>]>([
    ['the own project, no file of X', 'not_found', (scene) => scene.world.remove(SCHEMA_X.file)],
    [
      'the own project, Z inside x.json',
      'corrupt',
      (scene) => scene.world.put(SCHEMA_X.file, toJsonText(schemaOf(SCHEMA_Z.id, 'z'))),
    ],
    [
      'no file of X and no project.json',
      'not_found',
      async (scene) => {
        await scene.world.remove(SCHEMA_X.file);
        await scene.world.remove(MANIFEST);
      },
    ],
    [
      'Y inside x.json, project.json is not JSON',
      'corrupt',
      async (scene) => {
        await scene.world.put(SCHEMA_X.file, ofY);
        await scene.world.put(MANIFEST, '<<<<');
      },
    ],
  ])('%s: %s', async (_label, code, arrange) => {
    const scene = await createScene();

    await arrange(scene);
    const result = await scene.one.load(SCHEMA_X.id);

    expect(result).toMatchObject({
      ok: false,
      error: { code, path: scene.world.path(SCHEMA_X.file) },
    });
  });
});

describe.each(KINDS)(
  'S-12 the folder is swapped between two readings of project.json: %s',
  (kind) => {
    const written: Record<string, string> = {
      'saves X': SCHEMA_X.file,
      'renames X': SCHEMA_X.file,
      'creates W': 'schemas/w.json',
      'writes the contracts of X': CONTRACTS_PATH_X,
      'starts the contracts of X over': CONTRACTS_PATH_X,
    };

    it.each([
      ...Object.keys(written).map((label) => ['found the project', label] as const),
      ['found no file', 'saves X'] as const,
    ])('the first one %s: %s', async (first, label) => {
      const scene = await createScene(kind);

      if (first === 'found no file') {
        await scene.world.remove(MANIFEST);
      }

      scene.one.storage.before({ op: 'readText', ends: MANIFEST, nth: 2 }, async () => {
        expect(callsOf(scene)).toContain(`writeText ${written[label]!}`);
        await scene.swap();
      });
      const answer = await ACTS[label]!(scene.one);
      const { copies, last } = {
        copies: Object.keys(await treeOf(scene.inner, scene.aside)).filter((key) =>
          key.endsWith('.bak.json'),
        ),
        last: callsOf(scene).at(-1),
      };

      expect(answer).toMatchObject({
        ok: false,
        error: { code: 'project_mismatch', path: scene.world.path(MANIFEST) },
      });
      expect(answer).not.toHaveProperty('error.schemaLost');

      if (ofContracts(label)) {
        const copy = label.startsWith('starts')
          ? scene.world.path(`schemas/${copies[0]?.slice(8)}`)
          : null;

        expect(answer).toMatchObject({ isWritten: false, aside: copy });
        expect(copies).toHaveLength(copy === null ? 0 : 1);
      }

      // the reading is the last thing the window asks of the folder
      expect(last).toBe(`readText ${MANIFEST}`);
      await scene.intact();
    });
  },
);

describe('S-12 what the folder of the window lacked before the swap is not said of the other one', () => {
  it.each<[string, (scene: Scene) => Promise<void>]>([
    ['the file of X was gone', (scene) => scene.world.remove(SCHEMA_X.file)],
    [
      'the entry and the file of X were gone',
      async (scene) => {
        await scene.world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
        await scene.world.remove(SCHEMA_X.file);
      },
    ],
  ])('%s: the refusal does not call X lost', async (_label, arrange) => {
    const scene = await createScene();

    await arrange(scene);
    scene.one.storage.before({ op: 'readText', ends: MANIFEST, nth: 2 }, scene.swap);
    // what was written lies in the folder of the window: that is a fact, and all that is said beside the reason
    expect(await ACTS['saves X']!(scene.one)).toStrictEqual({
      ok: false,
      error: { code: 'project_mismatch', path: scene.world.path(MANIFEST), isSchemaWritten: true },
    });
    await scene.intact();
  });

  it('a rename is not taken back in a copy of the project whose id was changed by hand', async () => {
    const tree = theirTree([SCHEMA_Y]);

    tree[SCHEMA_X.file] = latin(toJsonText(schemaOf(SCHEMA_X.id, 'x', 'theirs')));
    const scene = await createScene('memory', { tree });

    scene.one.storage.before({ op: 'readText', ends: MANIFEST, nth: 2 }, scene.swap);
    expect(await ACTS['renames X']!(scene.one)).toStrictEqual(refusal(scene));
    expect(await scene.now()).toEqual(tree);
  });
});

describe.each(KINDS)('S-14 the tidying at the opening: %s', (kind) => {
  it.each(['swapped', 'left alone'])('the folder is %s', async (what) => {
    const orphan = 'schemas/w.contracts.json';
    const content = toJsonText(contractsOf('sch_gone'));
    const scene = await createScene(kind, { tree: { ...theirTree(), [orphan]: latin(content) } });

    await scene.world.put(orphan, content);
    const storage = new Tap(scene.inner);
    let reached = false;

    storage.before({ op: 'list', ends: '/schemas', nth: 1 }, async () => {
      if (what === 'swapped') {
        await scene.swap();
      }

      reached = true;
    });
    const before = await scene.now();

    await openProject(storage, scene.dir);
    expect(reached).toBe(true);

    // SSD-804: the contracts of a schema that is in no project stay in either folder, and nobody asks for them
    if (what === 'swapped') {
      await scene.intact();
    } else {
      expect(await scene.now()).toEqual(before);
    }

    expect(storage.log.filter((call) => call.path.includes('.contracts.'))).toEqual([]);
  });
});

// The lists were taken on ea23468, before the ticket, by this very file; the opening has one `list` less since SSD-804. The other rows of S-24 (save, create, rename,
// delete, contracts, "Start over", a new project) are typed in ../stale-project/journal.test.ts and root.test.ts.
describe('S-24 the calls to the disk in the own project', () => {
  it('opens the project', async () => {
    const scene = await createScene();
    const storage = new Tap(scene.inner);

    ok(await openProject(storage, scene.dir));
    expect(
      storage.log.map((call) => `${call.op} ${call.path.slice(scene.dir.length + 1) || '.'}`),
    ).toEqual(['readText project.json', 'list .', 'list schemas']);
  });
  it('opens X', async () => {
    const scene = await createScene();

    ok(await scene.one.load(SCHEMA_X.id));
    expect(callsOf(scene)).toEqual([`readText ${SCHEMA_X.file}`]);
  });
  it('opens X whose file is gone: one reading of project.json more at the most', async () => {
    const scene = await createScene();

    await scene.world.remove(SCHEMA_X.file);
    expect(await scene.one.load(SCHEMA_X.id)).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    const [first, ...more] = callsOf(scene);

    expect(first).toBe(`readText ${SCHEMA_X.file}`);
    expect([[], [`readText ${MANIFEST}`]]).toContainEqual(more);
  });
});
