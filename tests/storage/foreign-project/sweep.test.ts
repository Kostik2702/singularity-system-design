// @vitest-environment node
// SSD-799 (tester): the folder is swapped right before every single call an operation makes to the storage, one call
// after another. What must hold is said by the order of the calls alone: once the window has read the project.json of
// the other project, it changes nothing there. What was already under way when the folder went is typed in by hand
// (`UNDER_WAY`): the accepted limits of Р-31, and nothing else may appear among them.
import { afterEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { createProject, openProject } from '@/storage/projects';
import { Tap, X, at, contractsOf, text } from '@tests/storage/stale-project/support';
import {
  ACTS,
  KINDS,
  MANIFEST,
  V,
  XC,
  Y,
  cleanup,
  lay,
  moveDir,
  rootOf,
  scene,
  theirTree,
  treeOf,
} from './support';
import type { Act, Kind, Scene, Tree } from './support';

afterEach(cleanup);
const CHANGES = /^(write|remove|mkdir)/;

/** Every call is counted, `run` comes right before the call number `n`. */
function numbered(inner: StorageAdapter, n: number, run: () => Promise<void>) {
  const calls: string[] = [];
  const st = new Proxy(inner, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown;

      if (typeof value !== 'function') {
        return value;
      }

      if (key === 'join') {
        return value.bind(target) as unknown;
      }

      return async (...args: unknown[]) => {
        calls.push(`${String(key)} ${String(args[0])}`);

        if (calls.length === n) {
          await run();
        }

        return (value as (...a: unknown[]) => Promise<unknown>).apply(target, args);
      };
    },
  });

  return { st, calls };
}

const moved = (s: Scene) => async () => {
  // the third program works in the folder of the window only
  if ((await s.w.raw()).id !== 'prj_1') {
    return;
  }

  await s.w.move(X.file, 'schemas/moved.json');
  await s.w.move(XC, 'schemas/moved.contracts.json');
  await s.w.edit((all) =>
    all.map((e) => (e.id === X.id ? { ...e, file: 'schemas/moved.json' } : e)),
  );
};

interface Case {
  act: Act;
  /** Done by a third program in the folder of the window, before its second reading of project.json. */
  middle?: (s: Scene) => () => Promise<void>;
  before?: (s: Scene) => Promise<void>;
}
const CASES: Record<string, Case> = {
  ...Object.fromEntries(Object.entries(ACTS).map(([label, act]) => [label, { act }])),
  'writes the contracts of X, copying what lies there': {
    act: (one) => one.contracts(X.id, '/edit', { kind: 'absent' }),
  },
  'saves X, whose files move meanwhile': { act: ACTS['saves X']!, middle: moved },
  'renames X, whose files move meanwhile': { act: ACTS['renames X']!, middle: moved },
  'writes the contracts of X, whose files move meanwhile': {
    act: ACTS['writes the contracts of X']!,
    middle: moved,
  },
  'saves X, whose entry is gone': {
    act: ACTS['saves X']!,
    before: (s) => s.w.edit((all) => all.filter((e) => e.id !== X.id)),
  },
  'saves X, no project.json': { act: ACTS['saves X']!, before: (s) => s.w.remove(MANIFEST) },
};

/**
 * By the call the swap came before: how the operation ended and the files of the other project that differ after it.
 * Every line is one of: the file the operation was about to write when the folder went (Р-31); project.json written
 * after its last reading (Р-31); the files of a deleted schema, whose names the other project has too (Р-31). Its
 * contracts name another schema and stay (SSD-804), unless the removal was decided before the folder went.
 */
const UNDER_WAY: Record<string, Record<string, string[]>> = {
  'saves X': {
    'writeText schemas/x.json': ['project_mismatch', 'schemas/x.json'],
    'writeText project.json': ['ok', 'project.json'],
  },
  'saves Z': {
    'writeText schemas/z.json': ['project_mismatch', 'schemas/z.json'],
    'writeText project.json': ['ok', 'project.json'],
  },
  'creates W': {
    'mkdir schemas': ['project_mismatch', 'schemas/w.json'],
    'list schemas': ['project_mismatch', 'schemas/w.json'],
    'writeText schemas/w.json': ['project_mismatch', 'schemas/w.json'],
    'writeText project.json': ['ok', 'project.json'],
  },
  'renames X': {
    'writeText schemas/x.json': ['project_mismatch', 'schemas/x.json'],
    'writeText project.json': ['ok', 'project.json'],
  },
  'renames Z': {
    'writeText schemas/z.json': ['project_mismatch', 'schemas/z.json'],
    'writeText project.json': ['ok', 'project.json'],
  },
  'deletes X': {
    'writeText project.json': ['ok', 'project.json', 'schemas/x.json'],
    'readBytes schemas/x.json': ['ok', 'schemas/x.json'],
    'readBytes schemas/x.contracts.json': ['ok', 'schemas/x.json'],
    'remove schemas/x.json': ['ok', 'schemas/x.contracts.json', 'schemas/x.json'],
    'remove schemas/x.contracts.json': ['ok', 'schemas/x.contracts.json'],
  },
  'deletes Z': {
    'writeText project.json': ['ok', 'project.json', 'schemas/z.json'],
    'readBytes schemas/z.json': ['ok', 'schemas/z.json'],
    'readBytes schemas/z.contracts.json': ['ok', 'schemas/z.json'],
    'remove schemas/z.json': ['ok', 'schemas/z.contracts.json', 'schemas/z.json'],
    'remove schemas/z.contracts.json': ['ok', 'schemas/z.contracts.json'],
  },
  'writes the contracts of X': {
    'writeText schemas/x.contracts.json': ['project_mismatch', 'schemas/x.contracts.json'],
    'writeText project.json': ['ok', 'project.json'],
  },
  'writes the contracts of Z': {
    'writeText schemas/z.contracts.json': ['project_mismatch', 'schemas/z.contracts.json'],
    'writeText project.json': ['ok', 'project.json'],
  },
  'starts the contracts of X over': {
    'readBytes schemas/x.contracts.json': [
      'project_mismatch',
      'schemas/x.contracts.20261225T100000Z.bak.json',
      'schemas/x.contracts.json',
    ],
    'list schemas': [
      'project_mismatch',
      'schemas/x.contracts.20261225T100000Z.bak.json',
      'schemas/x.contracts.json',
    ],
    'writeBytes schemas/x.contracts.20261225T100000Z.bak.json': [
      'project_mismatch',
      'schemas/x.contracts.20261225T100000Z.bak.json',
      'schemas/x.contracts.json',
    ],
    'writeText schemas/x.contracts.json': ['project_mismatch', 'schemas/x.contracts.json'],
    'writeText project.json': ['ok', 'project.json'],
  },
  'writes the contracts of X, copying what lies there': {
    'readBytes schemas/x.contracts.json': [
      'project_mismatch',
      'schemas/x.contracts.20261225T100000Z.bak.json',
      'schemas/x.contracts.json',
    ],
    'list schemas': [
      'project_mismatch',
      'schemas/x.contracts.20261225T100000Z.bak.json',
      'schemas/x.contracts.json',
    ],
    'writeBytes schemas/x.contracts.20261225T100000Z.bak.json': [
      'project_mismatch',
      'schemas/x.contracts.20261225T100000Z.bak.json',
      'schemas/x.contracts.json',
    ],
    'writeText schemas/x.contracts.json': ['project_mismatch', 'schemas/x.contracts.json'],
    'writeText project.json': ['ok', 'project.json'],
  },
  'saves X, whose files move meanwhile': {
    'writeText schemas/x.json': ['project_mismatch', 'schemas/x.json'],
    'readBytes schemas/moved.json': ['project_mismatch', 'schemas/moved.json'],
    'writeText schemas/moved.json': ['project_mismatch', 'schemas/moved.json'],
    'writeText project.json': ['ok', 'project.json'],
  },
  'renames X, whose files move meanwhile': {
    'writeText schemas/x.json': ['project_mismatch', 'schemas/x.json'],
    'writeText schemas/moved.json': ['project_mismatch', 'schemas/moved.json'],
    'writeText project.json': ['ok', 'project.json'],
  },
  'writes the contracts of X, whose files move meanwhile': {
    'writeText schemas/x.contracts.json': ['project_mismatch', 'schemas/x.contracts.json'],
    'readBytes schemas/moved.contracts.json': ['project_mismatch', 'schemas/moved.contracts.json'],
    'writeText schemas/moved.contracts.json': ['project_mismatch', 'schemas/moved.contracts.json'],
    'writeText project.json': ['ok', 'project.json'],
  },
  'saves X, whose entry is gone': {
    'readBytes schemas/x.json': ['project_mismatch', 'schemas/x-2.json'],
    'writeText schemas/x.json': ['project_mismatch', 'schemas/x.json'],
    'writeText project.json': ['ok', 'project.json'],
  },
  'saves X, no project.json': {
    'writeText schemas/x.json': ['project_mismatch', 'schemas/x.json'],
    'writeText project.json': ['ok', 'project.json'],
  },
};

const changed = (was: Tree, is: Tree) =>
  [...new Set([...Object.keys(was), ...Object.keys(is)])].filter((k) => was[k] !== is[k]).sort();

/** One pass; `n` = 0: nobody swaps anything, the calls are only counted. */
async function pass(kind: Kind, one: Case, n: number) {
  const s = await scene(kind, { tree: theirTree([Y, V]) });

  await one.before?.(s);
  const tap = new Tap(s.inner);

  if (one.middle) {
    tap.before('readText', MANIFEST, 2, one.middle(s));
  }

  const { st, calls } = numbered(tap, n, s.swap);

  (s.one as { st: unknown }).st = st;
  const answer = await one.act(s.one);

  return { s, calls: calls.map((c) => c.replace(`${s.dir}/`, '')), answer };
}

describe.each(KINDS)('%s: the folder is swapped before every call', (kind) => {
  it.each(Object.keys(CASES))('%s', async (label) => {
    const total = (await pass(kind, CASES[label]!, 0)).calls.length;

    expect(total).toBeGreaterThan(3);
    const under: Record<string, string[]> = {};

    for (let n = 1; n <= total; n += 1) {
      const { s, calls, answer } = await pass(kind, CASES[label]!, n);
      const where = `${label} @ ${n} ${calls[n - 1]}`;
      const seen = calls.findIndex((c, i) => i >= n - 1 && c === `readText ${MANIFEST}`);
      const differs = changed(s.theirs, await s.now());

      if (seen >= 0) {
        // it was seen: the refusal, not one change after that reading, the other project.json as it was
        expect(answer, where).toMatchObject({ ok: false, error: { code: 'project_mismatch' } });
        expect(
          calls.slice(seen + 1).filter((c) => CHANGES.test(c)),
          where,
        ).toEqual([]);
        expect(differs, where).not.toContain(MANIFEST);

        if (label.includes('contracts')) {
          expect(answer.isWritten, where).toBe(false);
        }
      }

      if (label.includes('contracts') && (answer.ok || answer.isWritten)) {
        // "written" is true of the folder of the window
        const old = await treeOf(s.inner, s.aside);
        const files = Object.entries(old).filter(([k]) => k.endsWith('.contracts.json'));
        const doc = label.startsWith('starts') ? '"edges": {}' : '/edit';
        const lies = files.some(([, body]) => body.includes(doc) && body.includes(X.id));
        const ofZ = label.includes('of Z') && files.some(([, body]) => body.includes('/edit'));

        expect(lies || ofZ, where).toBe(true);
      }

      // the number of a file is asked for on the disk only; what follows such a call is the same as after the next one
      if (differs.length > 0 && !calls[n - 1]!.startsWith('fileId')) {
        under[calls[n - 1]!] = [answer.ok ? 'ok' : answer.error!.code, ...differs];
      }
    }

    expect(under).toEqual(UNDER_WAY[label]);
  });

  it('a project is created', async () => {
    const run = async (n: number) => {
      const { inner, root } = await rootOf(kind);
      const chat = inner.join(root, 'chat');
      const tree = theirTree();
      const { st, calls } = numbered(inner, n, async () => {
        if (await inner.exists(chat)) {
          await moveDir(inner, chat, inner.join(root, 'aside'));
        }

        await lay(inner, chat, tree);
      });
      const answer = await createProject(st, { root, name: 'Chat' }, at);
      const now = n === 0 ? {} : await treeOf(inner, chat);

      return { calls: calls.map((c) => c.replace(root, '')), answer, tree, now };
    };

    const total = (await run(0)).calls.length;
    const under: Record<string, unknown> = {};

    for (let n = 1; n <= total; n += 1) {
      const { calls, answer, tree, now } = await run(n);

      under[`${n} ${calls[n - 1]}`] = [
        answer.ok ? answer.value.dir.split('/').pop() : answer.error.code,
        ...changed(tree, now),
      ];
    }

    // the project under creation goes to the next name, is refused, or (Р-31) was past its last reading
    expect(under).toEqual({
      '1 mkdir ': ['chat-2'],
      '2 list ': ['chat-2'],
      '3 exists /chat': ['project_mismatch'],
      '4 mkdir /chat/schemas': ['project_mismatch'],
      '5 readText /chat/project.json': ['project_mismatch'],
      '6 writeText /chat/project.json': ['chat', 'project.json'],
    });
  });

  it('a project with an orphan is opened', async () => {
    const orphan = 'schemas/w.contracts.json';
    const content = text(contractsOf('sch_gone'));
    const tree = { ...theirTree([Y, V]), [orphan]: Buffer.from(content).toString('latin1') };
    const under: Record<string, unknown> = {};

    for (let n = 1, total = 1; n <= total; n += 1) {
      const s = await scene(kind, { tree });

      await s.w.put(orphan, content);
      const { st, calls } = numbered(s.inner, n, s.swap);
      const answer = await openProject(st, s.dir);

      total = Math.max(total, calls.length);
      const differs = changed(tree, await s.now());

      // swapped before the first reading, the other project is the one that is opened, and tidied as its own
      expect(answer).toMatchObject({
        ok: true,
        value: { manifest: { id: n === 1 ? 'prj_2' : 'prj_1' } },
      });

      if (n > 1 && differs.length > 0) {
        under[calls[n - 1]!.replace(`${s.dir}/`, '')] = differs;
      }
    }

    // SSD-804: the opening changes no contracts file, in whichever folder
    expect(under).toEqual({});
  });
});
