// @vitest-environment node
// SSD-799 (tester): S-8 … S-12, S-14, S-24 and S-27: a project created, opened and its schemas read while another
// project comes into the folder; and the folder swapped between two readings of project.json.
import { afterEach, describe, expect, it } from 'vitest';
import { createProject, openProject } from '@/storage/projects';
import {
  Tap,
  X,
  Z,
  at,
  contractsOf,
  ok,
  schemaOf,
  text,
} from '@tests/storage/stale-project/support';
import {
  ACTS,
  KINDS,
  MANIFEST,
  XC,
  Y,
  callsOf,
  cleanup,
  lay,
  ofContracts,
  refusal,
  rootOf,
  scene,
  theirTree,
  treeOf,
} from './support';
import type { Scene, Tree } from './support';

afterEach(cleanup);
const latin = (value: string) => Buffer.from(value).toString('latin1');

describe.each(KINDS)('S-8 another project comes while the project is created: %s', (kind) => {
  it.each<[string, Tree]>([
    [
      'without schemas, the folder schemas is empty',
      { 'schemas/': '', [MANIFEST]: theirTree([])[MANIFEST]! },
    ],
    ['with Y and its contracts', theirTree()],
  ])('%s', async (_label, tree) => {
    const { inner, root } = await rootOf(kind);
    const st = new Tap(inner);
    const chat = inner.join(root, 'chat');

    st.before('readText', `chat/${MANIFEST}`, 1, () => lay(inner, chat, tree));
    expect(await createProject(st, { root, name: 'Chat' }, at)).toStrictEqual({
      ok: false,
      error: { code: 'project_mismatch', path: inner.join(chat, MANIFEST) },
    });
    expect(await treeOf(inner, chat)).toEqual(tree);
    const again = ok(await createProject(st, { root, name: 'Chat' }, at));

    expect(again.dir).toBe(inner.join(root, 'chat-2'));
    expect(await treeOf(inner, chat)).toEqual(tree);
    expect((await inner.list(root)).map((e) => e.name).sort()).toEqual(['chat', 'chat-2']);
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
    const st = new Tap(inner);
    const chat = inner.join(root, 'chat');
    const tree: Tree = { 'schemas/': '', [MANIFEST]: latin(content) };

    if (label.startsWith('closed')) {
      st.break('readText', `chat/${MANIFEST}`);
    }

    st.before('readText', `chat/${MANIFEST}`, 1, () => lay(inner, chat, tree));
    expect(await createProject(st, { root, name: 'Chat' }, at)).toMatchObject({
      ok: false,
      error: { code: 'manifest_unreadable', reason },
    });
    expect(await treeOf(inner, chat)).toEqual(tree);
  },
);

it('control: a creation that fails by itself still takes its empty folder away', async () => {
  const { inner, root } = await rootOf('memory');
  const st = new Tap(inner);

  st.break('writeText', MANIFEST);
  expect(await createProject(st, { root, name: 'Chat' }, at)).toMatchObject({ ok: false });
  expect(await inner.list(root)).toEqual([]);
});

describe('S-9 a schema opened in the window names the other project', () => {
  it.each([X, Z])('$name', async (seed) => {
    const s = await scene();

    await s.swap();
    expect(await s.one.load(seed.id)).toStrictEqual(refusal(s));
    await s.intact();
  });
});

it.each([
  ['not JSON', '<<<<'],
  ['of a newer format', text({ ...schemaOf(Y.id, 'y'), formatVersion: 99 })],
  ['cannot be read', null],
])('S-10 the schema file of the other project is %s: its project is told', async (_l, content) => {
  const tree = theirTree();

  if (content !== null) {
    tree[X.file] = latin(content);
  }

  const s = await scene('memory', { tree });

  await s.swap();

  if (content === null) {
    s.one.st.break('readText', X.file);
  }

  expect(await s.one.load(X.id)).toStrictEqual(refusal(s));
  expect(await s.now()).toEqual(tree);
});

describe('S-11 an opening that failed answers as before in the own project or in one nobody knows', () => {
  const ofY = text(schemaOf(Y.id, 'y'));

  it.each<[string, string, (s: Scene) => Promise<void>]>([
    ['the own project, no file of X', 'not_found', (s) => s.w.remove(X.file)],
    [
      'the own project, Z inside x.json',
      'corrupt',
      (s) => s.w.put(X.file, text(schemaOf(Z.id, 'z'))),
    ],
    [
      'no file of X and no project.json',
      'not_found',
      async (s) => {
        await s.w.remove(X.file);
        await s.w.remove(MANIFEST);
      },
    ],
    [
      'Y inside x.json, project.json is not JSON',
      'corrupt',
      async (s) => {
        await s.w.put(X.file, ofY);
        await s.w.put(MANIFEST, '<<<<');
      },
    ],
  ])('%s: %s', async (_label, code, arrange) => {
    const s = await scene();

    await arrange(s);
    const result = await s.one.load(X.id);

    expect(result).toMatchObject({ ok: false, error: { code, path: s.w.path(X.file) } });
  });
});

describe.each(KINDS)(
  'S-12 the folder is swapped between two readings of project.json: %s',
  (kind) => {
    const written: Record<string, string> = {
      'saves X': X.file,
      'renames X': X.file,
      'creates W': 'schemas/w.json',
      'writes the contracts of X': XC,
      'starts the contracts of X over': XC,
    };

    it.each([
      ...Object.keys(written).map((label) => ['found the project', label] as const),
      ['found no file', 'saves X'] as const,
    ])('the first one %s: %s', async (first, label) => {
      const s = await scene(kind);

      if (first === 'found no file') {
        await s.w.remove(MANIFEST);
      }

      s.one.st.before('readText', MANIFEST, 2, async () => {
        expect(callsOf(s)).toContain(`writeText ${written[label]!}`);
        await s.swap();
      });
      const answer = await ACTS[label]!(s.one);
      const { copies, last } = {
        copies: Object.keys(await treeOf(s.inner, s.aside)).filter((n) => n.endsWith('.bak.json')),
        last: callsOf(s).at(-1),
      };

      expect(answer).toMatchObject({
        ok: false,
        error: { code: 'project_mismatch', path: s.w.path(MANIFEST) },
      });
      expect(answer).not.toHaveProperty('error.schemaLost');

      if (ofContracts(label)) {
        const copy = label.startsWith('starts') ? s.w.path(`schemas/${copies[0]?.slice(8)}`) : null;

        expect(answer).toMatchObject({ isWritten: false, aside: copy });
        expect(copies).toHaveLength(copy === null ? 0 : 1);
      }

      // the reading is the last thing the window asks of the folder
      expect(last).toBe(`readText ${MANIFEST}`);
      await s.intact();
    });
  },
);

describe('S-12 what the folder of the window lacked before the swap is not said of the other one', () => {
  it.each<[string, (s: Scene) => Promise<void>]>([
    ['the file of X was gone', (s) => s.w.remove(X.file)],
    [
      'the entry and the file of X were gone',
      async (s) => {
        await s.w.edit((all) => all.filter((e) => e.id !== X.id));
        await s.w.remove(X.file);
      },
    ],
  ])('%s: the refusal does not call X lost', async (_label, arrange) => {
    const s = await scene();

    await arrange(s);
    s.one.st.before('readText', MANIFEST, 2, s.swap);
    // what was written lies in the folder of the window: that is a fact, and all that is said beside the reason
    expect(await ACTS['saves X']!(s.one)).toStrictEqual({
      ok: false,
      error: { code: 'project_mismatch', path: s.w.path(MANIFEST), isSchemaWritten: true },
    });
    await s.intact();
  });

  it('a rename is not taken back in a copy of the project whose id was changed by hand', async () => {
    const tree = theirTree([Y]);

    tree[X.file] = latin(text(schemaOf(X.id, 'x', 'theirs')));
    const s = await scene('memory', { tree });

    s.one.st.before('readText', MANIFEST, 2, s.swap);
    expect(await ACTS['renames X']!(s.one)).toStrictEqual(refusal(s));
    expect(await s.now()).toEqual(tree);
  });
});

describe.each(KINDS)('S-14 the tidying at the opening: %s', (kind) => {
  it.each(['swapped', 'left alone'])('the folder is %s', async (what) => {
    const orphan = 'schemas/w.contracts.json';
    const content = text(contractsOf('sch_gone'));
    const s = await scene(kind, { tree: { ...theirTree(), [orphan]: latin(content) } });

    await s.w.put(orphan, content);
    const st = new Tap(s.inner);
    let reached = false;

    st.before('list', '/schemas', 1, async () => {
      if (what === 'swapped') {
        await s.swap();
      }

      reached = true;
    });
    const before = await s.now();

    await openProject(st, s.dir);
    expect(reached).toBe(true);

    // SSD-804: the contracts of a schema that is in no project stay in either folder, and nobody asks for them
    if (what === 'swapped') {
      await s.intact();
    } else {
      expect(await s.now()).toEqual(before);
    }

    expect(st.log.filter((c) => c.path.includes('.contracts.'))).toEqual([]);
  });
});

// The lists were taken on ea23468, before the ticket, by this very file; the opening has one `list` less since SSD-804. The other rows of S-24 (save, create, rename,
// delete, contracts, "Start over", a new project) are typed in ../stale-project/journal.test.ts and root.test.ts.
describe('S-24 the calls to the disk in the own project', () => {
  it('opens the project', async () => {
    const s = await scene();
    const st = new Tap(s.inner);

    ok(await openProject(st, s.dir));
    expect(st.log.map((c) => `${c.op} ${c.path.slice(s.dir.length + 1) || '.'}`)).toEqual([
      'readText project.json',
      'list .',
      'list schemas',
    ]);
  });
  it('opens X', async () => {
    const s = await scene();

    ok(await s.one.load(X.id));
    expect(callsOf(s)).toEqual([`readText ${X.file}`]);
  });
  it('opens X whose file is gone: one reading of project.json more at the most', async () => {
    const s = await scene();

    await s.w.remove(X.file);
    expect(await s.one.load(X.id)).toMatchObject({ ok: false, error: { code: 'not_found' } });
    const [first, ...more] = callsOf(s);

    expect(first).toBe(`readText ${X.file}`);
    expect([[], [`readText ${MANIFEST}`]]).toContainEqual(more);
  });
});
