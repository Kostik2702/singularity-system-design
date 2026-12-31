// @vitest-environment node
// The folder is swapped before every storage call of an operation. Once the window has read the project.json of the
// other project, it changes nothing there; what was under way is typed by hand in `UNDER_WAY`.
import { afterEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { createProject, openProject } from '@/storage/projects';
import { Tap, SCHEMA_X, at, contractsOf, toJsonText } from '@tests/storage/stale-project/support';
import type { FileTexts } from '@/storage/testing/file-texts';
import {
  ACTS,
  KINDS,
  MANIFEST,
  SCHEMA_V,
  CONTRACTS_PATH_X,
  SCHEMA_Y,
  cleanup,
  lay,
  moveDir,
  rootOf,
  createScene,
  theirTree,
  treeOf,
} from './support';
import type { Act, Kind, Scene } from './support';

afterEach(cleanup);
const CHANGES = /^(write|remove|mkdir)/;

/** Every call is counted, `run` comes right before the call number `count`. */
function numbered(inner: StorageAdapter, count: number, run: () => Promise<void>) {
  const calls: string[] = [];
  const storage = new Proxy(inner, {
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

        if (calls.length === count) {
          await run();
        }

        return (value as (...args: unknown[]) => Promise<unknown>).apply(target, args);
      };
    },
  });

  return { storage, calls };
}

function moved(scene: Scene) {
  return async () => {
    // The third program works in the folder of the window only
    const { id } = await scene.world.raw();

    if (id !== 'prj_1') {
      return;
    }

    await scene.world.move(SCHEMA_X.file, 'schemas/moved.json');
    await scene.world.move(CONTRACTS_PATH_X, 'schemas/moved.contracts.json');
    await scene.world.edit((all) =>
      all.map((entry) =>
        entry.id === SCHEMA_X.id ? { ...entry, file: 'schemas/moved.json' } : entry,
      ),
    );
  };
}

interface Case {
  act: Act;
  /** Done by a third program in the folder of the window, before its second reading of project.json. */
  middle?: (scene: Scene) => () => Promise<void>;
  before?: (scene: Scene) => Promise<void>;
}

const CASES: Record<string, Case> = {
  ...Object.fromEntries(Object.entries(ACTS).map(([label, act]) => [label, { act }])),
  'writes the contracts of X, copying what lies there': {
    act: (one) => one.contracts(SCHEMA_X.id, '/edit', { kind: 'absent' }),
  },
  'saves X, whose files move meanwhile': { act: ACTS['saves X']!, middle: moved },
  'renames X, whose files move meanwhile': { act: ACTS['renames X']!, middle: moved },
  'writes the contracts of X, whose files move meanwhile': {
    act: ACTS['writes the contracts of X']!,
    middle: moved,
  },
  'saves X, whose entry is gone': {
    act: ACTS['saves X']!,
    before: (scene) => scene.world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id)),
  },
  'saves X, no project.json': {
    act: ACTS['saves X']!,
    before: (scene) => scene.world.remove(MANIFEST),
  },
};

/**
 * Per call the swap came before: the outcome and the files that differ. Accepted: the file about to be written,
 * project.json after its last reading, files of a deleted schema (its contracts name another schema and stay).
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
    'fileMark schemas/x.contracts.json': [
      'project_mismatch',
      'schemas/x.contracts.20261225T100000Z.bak.json',
      'schemas/x.contracts.json',
    ],
    'writeText schemas/x.contracts.json': ['project_mismatch', 'schemas/x.contracts.json'],
    'writeText project.json': ['ok', 'project.json'],
  },
  'writes the contracts of Z': {
    'fileMark schemas/z.contracts.json': [
      'project_mismatch',
      'schemas/z.contracts.20261225T100000Z.bak.json',
      'schemas/z.contracts.json',
    ],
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
    'fileMark schemas/x.contracts.json': [
      'project_mismatch',
      'schemas/x.contracts.20261225T100000Z.bak.json',
      'schemas/x.contracts.json',
    ],
    'readBytes schemas/x.contracts.json': [
      'project_mismatch',
      'schemas/x.contracts.20261225T100000Z.bak.json',
      'schemas/x.contracts.json',
    ],
    // Their file differs from the one copied: the second ask of the mark sends for it again
    'list schemas': [
      'project_mismatch',
      'schemas/x.contracts.20261225T100000Z-2.bak.json',
      'schemas/x.contracts.20261225T100000Z.bak.json',
      'schemas/x.contracts.json',
    ],
    // Their file differs from the one copied: the second ask of the mark sends for it again
    'writeBytes schemas/x.contracts.20261225T100000Z.bak.json': [
      'project_mismatch',
      'schemas/x.contracts.20261225T100000Z-2.bak.json',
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
    'fileMark schemas/x.contracts.json': [
      'project_mismatch',
      'schemas/x.contracts.20261225T100000Z.bak.json',
      'schemas/x.contracts.json',
    ],
    'fileMark schemas/moved.contracts.json': ['project_mismatch', 'schemas/moved.contracts.json'],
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

function changed(was: FileTexts, is: FileTexts) {
  return [...new Set([...Object.keys(was), ...Object.keys(is)])]
    .filter((key) => was[key] !== is[key])
    .sort();
}

/** One pass; `count` = 0: nobody swaps anything, the calls are only counted. */
async function pass(kind: Kind, one: Case, count: number) {
  const scene = await createScene(kind, { tree: theirTree([SCHEMA_Y, SCHEMA_V]) });

  await one.before?.(scene);
  const tap = new Tap(scene.inner);

  if (one.middle) {
    tap.before({ op: 'readText', ends: MANIFEST, nth: 2 }, one.middle(scene));
  }

  const { storage, calls } = numbered(tap, count, scene.swap);

  (scene.one as { storage: unknown }).storage = storage;
  const answer = await one.act(scene.one);

  return { scene, calls: calls.map((call) => call.replace(`${scene.dir}/`, '')), answer };
}

interface Passed {
  label: string;
  where: string;
}

interface Seen extends Passed {
  answer: Awaited<ReturnType<typeof pass>>['answer'];
  differs: string[];
  later: string[];
}

/** The swap was seen: the refusal, not one change after that reading, the other project.json as it was. */
function expectRefused({ label, where, answer, differs, later }: Seen) {
  expect(answer, where).toMatchObject({ ok: false, error: { code: 'project_mismatch' } });
  expect(
    later.filter((call) => CHANGES.test(call)),
    where,
  ).toEqual([]);
  expect(differs, where).not.toContain(MANIFEST);

  if (label.includes('contracts')) {
    expect(answer.isWritten, where).toBe(false);
  }
}

/** "Written" is true of the folder of the window. */
async function expectTrulyWritten(
  scene: Awaited<ReturnType<typeof createScene>>,
  { label, where }: Passed,
) {
  const old = await treeOf(scene.inner, scene.aside);
  const files = Object.entries(old).filter(([key]) => key.endsWith('.contracts.json'));
  const doc = label.startsWith('starts') ? '"edges": {}' : '/edit';
  const isThere = files.some(([, body]) => body.includes(doc) && body.includes(SCHEMA_X.id));
  const isOfSchemaZ = label.includes('of Z') && files.some(([, body]) => body.includes('/edit'));

  expect(isThere || isOfSchemaZ, where).toBe(true);
}

/**
 * The mark is asked last: only a swap right before the write is not seen. Contracts of theirs replaced after any
 * earlier one lie whole in a copy.
 */
function expectKept(where: string, theirs: FileTexts, now: FileTexts) {
  const isSeen = where.startsWith('writes') && !/@ \d+ writeText/.test(where);
  const replaced = changed(theirs, now).filter((name) => name.endsWith('.contracts.json'));

  for (const file of replaced.filter((name) => isSeen && theirs[name] !== undefined)) {
    expect(Object.values(now), `${where}: ${file}`).toContain(theirs[file]);
  }
}

describe.each(KINDS)('%s: the folder is swapped before every call', (kind) => {
  it.each(Object.keys(CASES))('%s', async (label) => {
    const total = (await pass(kind, CASES[label]!, 0)).calls.length;

    expect(total).toBeGreaterThan(3);
    const under: Record<string, string[]> = {};

    for (let index = 1; index <= total; index += 1) {
      const { scene, calls, answer } = await pass(kind, CASES[label]!, index);
      const where = `${label} @ ${index} ${calls[index - 1]}`;
      const seen = calls.findIndex((call, i) => i >= index - 1 && call === `readText ${MANIFEST}`);
      const now = await scene.now();
      const differs = changed(scene.theirs, now);

      expectKept(where, scene.theirs, now);

      if (seen >= 0) {
        expectRefused({ label, where, answer, differs, later: calls.slice(seen + 1) });
      }

      if (label.includes('contracts') && (answer.ok || answer.isWritten)) {
        await expectTrulyWritten(scene, { label, where });
      }

      // The number of a file is asked for on the disk only; what follows such a call is the same as after the next one
      if (differs.length > 0 && !calls[index - 1]!.startsWith('fileId')) {
        under[calls[index - 1]!] = [answer.ok ? 'ok' : answer.error!.code, ...differs];
      }
    }

    expect(under).toEqual(UNDER_WAY[label]);
  });

  it('a project is created', async () => {
    const run = async (count: number) => {
      const { inner, root } = await rootOf(kind);
      const chat = inner.join(root, 'chat');
      const tree = theirTree();
      const { storage, calls } = numbered(inner, count, async () => {
        const isMade = await inner.exists(chat);

        if (isMade) {
          await moveDir(inner, chat, inner.join(root, 'aside'));
        }

        await lay(inner, chat, tree);
      });
      const answer = await createProject(storage, { root, name: 'Chat' }, at);
      const now = count === 0 ? {} : await treeOf(inner, chat);

      return { calls: calls.map((call) => call.replace(root, '')), answer, tree, now };
    };

    const total = (await run(0)).calls.length;
    const under: Record<string, unknown> = {};

    for (let index = 1; index <= total; index += 1) {
      const { calls, answer, tree, now } = await run(index);

      under[`${index} ${calls[index - 1]}`] = [
        answer.ok ? answer.value.dir.split('/').pop() : answer.error.code,
        ...changed(tree, now),
      ];
    }

    // The project under creation goes to the next name, is refused, or was past its last reading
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
    const content = toJsonText(contractsOf('sch_gone'));
    const tree = {
      ...theirTree([SCHEMA_Y, SCHEMA_V]),
      [orphan]: Buffer.from(content).toString('latin1'),
    };
    const under: Record<string, unknown> = {};

    for (let index = 1, total = 1; index <= total; index += 1) {
      const scene = await createScene(kind, { tree });

      await scene.world.put(orphan, content);
      const { storage, calls } = numbered(scene.inner, index, scene.swap);
      const answer = await openProject(storage, scene.dir);

      total = Math.max(total, calls.length);
      const differs = changed(tree, await scene.now());

      // Swapped before the first reading, the other project is the one that is opened, and tidied as its own
      expect(answer).toMatchObject({
        ok: true,
        value: { manifest: { id: index === 1 ? 'prj_2' : 'prj_1' } },
      });

      if (index > 1 && differs.length > 0) {
        under[calls[index - 1]!.replace(`${scene.dir}/`, '')] = differs;
      }
    }

    // The opening changes no contracts file, in whichever folder
    expect(under).toEqual({});
  });
});
