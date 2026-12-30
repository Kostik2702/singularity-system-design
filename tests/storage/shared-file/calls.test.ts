// @vitest-environment node
// SSD-796 (tester): S-26, how many times the storage is asked. The numbers and the order are those of NFR-1 and NFR-2.
import { describe, expect, it } from 'vitest';
import { listProjects, openProject } from '@/storage/projects';
import { Tap, ok } from '@tests/storage/stale-project/support';
import type { Seed, Window, World } from '@tests/storage/stale-project/support';
import { SHARED, SCHEMA_X, SCHEMA_Y, SCHEMA_Z, broken, createSeed, sheet } from './support';

const [schemaA, schemaB] = [
  createSeed('sch_a', 'A', 'schemas/a.json'),
  createSeed('sch_b', 'B', 'schemas/a.json'),
];
const SCHEMA_W = createSeed('sch_w', 'W', SHARED);
const PROJECTS: Record<string, readonly Seed[]> = {
  sound: [SCHEMA_Z, SCHEMA_Y],
  'one shared file': [SCHEMA_X, SCHEMA_Z, SCHEMA_Y],
  'three entries of one file': [SCHEMA_X, SCHEMA_Z, SCHEMA_Y, SCHEMA_W],
  'two shared files': [schemaA, SCHEMA_X, SCHEMA_Z, schemaB, SCHEMA_Y],
};
const JSON_READ = 'readText project.json';
const ASK = `readBytes ${SHARED}`;
/** One look at the project that is put right: project.json and the shared file. */
const LOOK = [JSON_READ, ASK];

type Act = (world: World, tap: Tap, one: Window) => Promise<unknown>;
const ACTS: Record<string, Act> = {
  open: async (world, tap) => ok(await openProject(tap, world.dir)),
  list: async (world, tap) => ok(await listProjects(tap, world.root)),
  'save Y': async (_world, _tap, one) => ok(await one.save(SCHEMA_Y.id, 'edit')),
  'rename Y': async (_world, _tap, one) => ok(await one.rename(SCHEMA_Y.id, 'New')),
  create: async (_world, _tap, one) => ok(await one.create('N')),
  'write contracts of Y': async (_world, _tap, one) => ok(await one.contracts(SCHEMA_Y.id, '/n')),
  'delete Z': async (_world, _tap, one) => ok(await one.drop(SCHEMA_Z.id)),
};

async function callsOf(project: string, act: string): Promise<string[]> {
  const world = await broken({ entries: PROJECTS[project]! });

  if (project.startsWith('two')) {
    await world.put(schemaA.file, sheet(schemaB));
  }

  const one = await world.open();
  const tap = new Tap(world.inner);

  await ACTS[act]!(world, tap, one);

  return [...tap.log, ...one.storage.log].map((call) => {
    const relativePath =
      call.path === world.root ? '/' : call.path.slice(world.dir.length + 1) || '.';

    return `${call.op} ${relativePath}`;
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
  ['two shared files', 'open', [JSON_READ, `readBytes ${schemaA.file}`, ASK, ...OPENING]],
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
      const asks = (calls: string[]) => calls.filter((call) => call === ASK).length;

      expect(asks(one)).toBe(asks(sound) + looks);
    },
  );
});
