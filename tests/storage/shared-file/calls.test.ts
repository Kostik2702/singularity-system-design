// @vitest-environment node
// SSD-796 (tester): S-26, how many times the storage is asked. The numbers and the order are those of NFR-1 and NFR-2.
import { describe, expect, it } from 'vitest';
import { listProjects, openProject } from '@/storage/projects';
import { Tap, ok } from '@tests/storage/stale-project/support';
import type { Seed, Window, World } from '@tests/storage/stale-project/support';
import { SHARED, X, Y, Z, broken, seed, sheet } from './support';

const [A, B] = [seed('sch_a', 'A', 'schemas/a.json'), seed('sch_b', 'B', 'schemas/a.json')];
const W = seed('sch_w', 'W', SHARED);
const PROJECTS: Record<string, readonly Seed[]> = {
  sound: [Z, Y],
  'one shared file': [X, Z, Y],
  'three entries of one file': [X, Z, Y, W],
  'two shared files': [A, X, Z, B, Y],
};
const JSON_READ = 'readText project.json';
const ASK = `readBytes ${SHARED}`;
/** One look at the project that is put right: project.json and the shared file. */
const LOOK = [JSON_READ, ASK];

type Act = (w: World, tap: Tap, one: Window) => Promise<unknown>;
const ACTS: Record<string, Act> = {
  open: async (w, tap) => ok(await openProject(tap, w.dir)),
  list: async (w, tap) => ok(await listProjects(tap, w.root)),
  'save Y': async (_w, _t, one) => ok(await one.save(Y.id, 'edit')),
  'rename Y': async (_w, _t, one) => ok(await one.rename(Y.id, 'New')),
  create: async (_w, _t, one) => ok(await one.create('N')),
  'write contracts of Y': async (_w, _t, one) => ok(await one.contracts(Y.id, '/n')),
  'delete Z': async (_w, _t, one) => ok(await one.drop(Z.id)),
};

async function callsOf(project: string, act: string): Promise<string[]> {
  const w = await broken({ entries: PROJECTS[project]! });

  if (project.startsWith('two')) {
    await w.put(A.file, sheet(B));
  }

  const one = await w.open();
  const tap = new Tap(w.inner);

  await ACTS[act]!(w, tap, one);

  return [...tap.log, ...one.st.log].map((c) => {
    const rel = c.path === w.root ? '/' : c.path.slice(w.dir.length + 1) || '.';

    return `${c.op} ${rel}`;
  });
}

const OPENING = ['list .', 'list schemas'];
const WRITES = [`writeText ${SHARED}`, JSON_READ, 'writeText project.json'];

it.each<[string, string, string[]]>([
  ['sound', 'open', [JSON_READ, ...OPENING]],
  ['sound', 'list', ['list /', 'exists project.json', JSON_READ]],
  ['sound', 'save Y', [JSON_READ, ASK, ...WRITES]],
  ['sound', 'rename Y', [ASK, JSON_READ, ...WRITES]],
  [
    'sound',
    'create',
    [
      'exists project.json',
      JSON_READ,
      'mkdir schemas',
      'list schemas',
      'writeText schemas/n.json',
      JSON_READ,
      'writeText project.json',
    ],
  ],
  ['one shared file', 'open', [...LOOK, ...OPENING]],
  ['three entries of one file', 'open', [...LOOK, ...OPENING]],
  ['two shared files', 'open', [JSON_READ, `readBytes ${A.file}`, ASK, ...OPENING]],
  ['one shared file', 'list', ['list /', 'exists project.json', ...LOOK]],
  [
    'one shared file',
    'save Y',
    [...LOOK, ASK, `writeText ${SHARED}`, ...LOOK, 'writeText project.json'],
  ],
  [
    'one shared file',
    'rename Y',
    [ASK, ...LOOK, `writeText ${SHARED}`, ...LOOK, 'writeText project.json'],
  ],
  [
    'one shared file',
    'create',
    [
      'exists project.json',
      ...LOOK,
      'mkdir schemas',
      'list schemas',
      'writeText schemas/n.json',
      ...LOOK,
      'writeText project.json',
    ],
  ],
])('S-26 %s, %s: these calls and no other', async (project, act, calls) => {
  expect(await callsOf(project, act)).toEqual(calls);
});

describe('S-26 the totals of the ticket', () => {
  it.each<[string, string, number]>([
    ['sound', 'open', 3],
    ['sound', 'list', 3],
    ['sound', 'save Y', 5],
    ['sound', 'rename Y', 5],
    ['sound', 'create', 7],
    ['one shared file', 'open', 4],
    ['three entries of one file', 'open', 4],
    ['two shared files', 'open', 5],
    ['one shared file', 'list', 4],
    ['one shared file', 'save Y', 7],
    ['one shared file', 'rename Y', 7],
    ['one shared file', 'create', 9],
  ])('%s, %s: %i', async (project, act, total) => {
    expect(await callsOf(project, act)).toHaveLength(total);
  });

  it.each(['write contracts of Y', 'delete Z'])(
    '%s: two more than in a sound project, both of the shared file',
    async (act) => {
      const [sound, one] = [await callsOf('sound', act), await callsOf('one shared file', act)];
      const looks = act.startsWith('delete') ? 1 : 2;

      expect(one).toHaveLength(sound.length + looks);
      const asks = (calls: string[]) => calls.filter((c) => c === ASK).length;

      expect(asks(one)).toBe(asks(sound) + looks);
    },
  );
});
