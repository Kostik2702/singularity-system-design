// @vitest-environment node
// SSD-829 with FR-19 and FR-21 (tester): the first pass of an operation has written, project.json names another file for X
// by the second read, and the repeat is refused by what that file holds. What lies at the new path is whole, project.json
// is as the other program left it, a rename puts its first file back. What the first pass of a save wrote stays, and
// the save says so with `isSchemaWritten` (SSD-828, AC-22).
import { expect, it } from 'vitest';
import {
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  markOf,
  memoryWorld,
  part,
  schemaOf,
  toJsonText,
} from './support';
import type { Window, World } from './support';

const CONTRACTS_PATH_X = 'schemas/x.contracts.json';
const MOVED = 'schemas/moved.json';
const MOVED_CONTRACTS = 'schemas/moved.contracts.json';
const OPS: [string, string, (one: Window) => Promise<unknown>][] = [
  ['save', SCHEMA_X.file, (one) => one.save(SCHEMA_X.id, 'edit')],
  ['rename', SCHEMA_X.file, (one) => one.rename(SCHEMA_X.id, 'New')],
  ['contracts', CONTRACTS_PATH_X, (one) => one.contracts(SCHEMA_X.id, '/edit')],
  ['start over', CONTRACTS_PATH_X, (one) => one.startOver(SCHEMA_X.id, CONTRACTS_PATH_X)],
];
const THERE: [string, string, (world: World, one: Window) => Promise<unknown>][] = [
  [
    'Z',
    'schema_mismatch',
    (world) => world.put(MOVED, toJsonText(schemaOf(SCHEMA_Z.id, 'z', 'work of Z'))),
  ],
  [
    'a schema not in the project',
    'schema_mismatch',
    (world) => world.put(MOVED, toJsonText(schemaOf('sch_third', 'third', 'work'))),
  ],
  [
    'X of a newer format',
    'newer_version',
    (world) =>
      world.put(MOVED, toJsonText({ ...schemaOf(SCHEMA_X.id, 'x', 'theirs'), formatVersion: 2 })),
  ],
  [
    'what cannot be read',
    'io',
    async (world, one) => {
      await world.put(MOVED, toJsonText(schemaOf(SCHEMA_X.id, 'x', 'theirs')));
      one.storage.break('readBytes', MOVED);
    },
  ],
];
const WHEN = ['before the write', 'after the write'] as const;

it.each(
  OPS.flatMap((op) =>
    THERE.flatMap((there) => WHEN.map((when) => [op[0], there[0], when, op, there] as const)),
  ),
)('%s, the new path holds %s, changed %s', async (name, _, when, [, file, act], [, code, put]) => {
  const world = await memoryWorld([SCHEMA_X, SCHEMA_Z]);
  const one = await world.open();
  const first = await world.snap();
  let left: Record<string, string> = {};
  const change = async () => {
    await put(world, one);
    await world.put(MOVED_CONTRACTS, toJsonText(contractsOf(SCHEMA_Z.id, '/theirs')));
    await world.edit((all) =>
      all.map((entry) => (entry.id === SCHEMA_X.id ? { ...entry, file: MOVED } : entry)),
    );
    left = await world.snap();
  };

  if (when === 'before the write') {
    one.storage.before({ op: 'writeText', ends: file, nth: 1 }, change);
  } else {
    one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, change);
  }

  const result = (await act(one)) as { error: object; isWritten?: boolean };

  expect(result).toMatchObject({ ok: false, error: { code, path: world.path(MOVED) } });

  if (name === 'save') {
    expect(result.error).toHaveProperty('isSchemaWritten', true);
  } else {
    expect(result.error).not.toHaveProperty('isSchemaWritten');
  }

  const after = await world.snap();
  const rest = [MOVED, MOVED_CONTRACTS, 'project.json', SCHEMA_Z.file, 'schemas/z.contracts.json'];

  expect(part(after, rest)).toEqual(part(left, rest));
  // the window keeps its own path: nothing was accepted
  expect(one.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);

  if (name === 'rename') {
    expect(after[SCHEMA_X.file]).toBe(first[SCHEMA_X.file]);
  }

  if (name === 'save') {
    expect(markOf(JSON.parse(after[SCHEMA_X.file]!))).toBe('edit');
  }

  if (result.isWritten !== undefined) {
    expect(result.isWritten).toBe(false);
    expect(after[SCHEMA_X.file]).toBe(first[SCHEMA_X.file]);
  }

  if (name === 'start over') {
    expect(
      Object.entries(after)
        .filter(([key]) => key.endsWith('.bak.json'))
        .map(([, content]) => content),
    ).toEqual([first[CONTRACTS_PATH_X]]);
  }

  // project.json was read once in each pass before its write, and once more by the first
  expect(
    one.storage.log.filter((call) => call.path.endsWith('project.json')).map((call) => call.op),
  ).toEqual(Array(3).fill('readText'));
  // the disk is put right: the operation goes through where the entry points
  one.storage.mend();
  await world.put(MOVED, toJsonText(schemaOf(SCHEMA_X.id, 'x')));
  await world.put(MOVED_CONTRACTS, toJsonText(contractsOf(SCHEMA_X.id)));
  expect(await act(name === 'start over' ? await world.open() : one)).toMatchObject(
    name === 'start over'
      ? { ok: false, error: { code: 'contracts_path_conflict' } }
      : { ok: true },
  );
});
