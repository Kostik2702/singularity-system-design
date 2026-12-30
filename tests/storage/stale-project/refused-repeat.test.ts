// @vitest-environment node
// The first pass has written, project.json names another file for X by the second read, and that file refuses the
// repeat. What lies at the new path and in project.json stays as the other program left it.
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
const NEW_FILES: [string, string, (world: World, one: Window) => Promise<unknown>][] = [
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

type Op = (typeof OPS)[number];
type NewFile = (typeof NEW_FILES)[number];

interface RepeatCase {
  name: string;
  there: string;
  when: (typeof WHEN)[number];
  op: Op;
  newFile: NewFile;
}

const CASES: RepeatCase[] = OPS.flatMap((op) =>
  NEW_FILES.flatMap((newFile) =>
    WHEN.map((when) => ({ name: op[0], there: newFile[0], when, op, newFile })),
  ),
);

async function refusedRepeat({ when, op, newFile }: RepeatCase) {
  const [, file, act] = op;
  const [, code, put] = newFile;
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

  return { world, one, act, code, first, left, result };
}

function expectSchemaWritten(name: string, error: object): void {
  if (name === 'save') {
    expect(error).toHaveProperty('isSchemaWritten', true);
  } else {
    expect(error).not.toHaveProperty('isSchemaWritten');
  }
}

for (const repeatCase of CASES) {
  const { name, there, when } = repeatCase;

  it(`${name}, the new path holds ${there}, changed ${when}`, async () => {
    const { world, one, code, first, left, result } = await refusedRepeat(repeatCase);

    expect(result).toMatchObject({ ok: false, error: { code, path: world.path(MOVED) } });

    expectSchemaWritten(name, result.error);

    const after = await world.snap();
    const rest = [
      MOVED,
      MOVED_CONTRACTS,
      'project.json',
      SCHEMA_Z.file,
      'schemas/z.contracts.json',
    ];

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
  });

  it(`${name}, the new path holds ${there}, changed ${when}: put right, it goes through`, async () => {
    const { world, one, act } = await refusedRepeat(repeatCase);

    // the disk is put right: the operation goes through where the entry points
    one.storage.mend();
    await world.put(MOVED, toJsonText(schemaOf(SCHEMA_X.id, 'x')));
    await world.put(MOVED_CONTRACTS, toJsonText(contractsOf(SCHEMA_X.id)));
    const again = await act(name === 'start over' ? await world.open() : one);

    expect(again).toMatchObject(
      name === 'start over'
        ? { ok: false, error: { code: 'contracts_path_conflict' } }
        : { ok: true },
    );
  });
}
