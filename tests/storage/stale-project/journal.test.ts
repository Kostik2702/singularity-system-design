// @vitest-environment node
// The storage calls of ordinary work: where nobody interferes, one read of the schema file, and for the contracts the
// asks of the mark. See docs/code/testing.md, "tests/storage/stale-project".
import { expect, it } from 'vitest';
import { SCHEMA_A, SCHEMA_B, SCHEMA_X, SCHEMA_Z, memoryWorld, ok } from './support';
import type { Window } from './support';
import { callsOfWindow } from './observe';

const ORDINARY: [string, (one: Window) => Promise<{ ok: boolean }>, string[]][] = [
  [
    'createSchema',
    (one) => one.create('c'),
    [
      'exists project.json',
      'readText project.json',
      'mkdir schemas',
      'list schemas',
      'writeText schemas/c.json',
      'readText project.json',
      'writeText project.json',
    ],
  ],
  [
    'saveSchema',
    (one) => one.save(SCHEMA_A.id, 'edit'),
    [
      'readText project.json',
      'readBytes schemas/a.json',
      'writeText schemas/a.json',
      'readText project.json',
      'writeText project.json',
    ],
  ],
  [
    'renameSchema',
    (one) => one.rename(SCHEMA_A.id, 'New'),
    [
      'readBytes schemas/a.json',
      'readText project.json',
      'writeText schemas/a.json',
      'readText project.json',
      'writeText project.json',
    ],
  ],
  [
    'saveContracts, ours',
    (one) => one.contracts(SCHEMA_A.id, '/edit'),
    [
      'readText project.json',
      'readBytes schemas/a.json',
      'fileMark schemas/a.contracts.json',
      'writeText schemas/a.contracts.json',
      'fileMark schemas/a.contracts.json',
      'readText project.json',
      'writeText project.json',
    ],
  ],
  [
    'saveContracts, absent',
    (one) => one.contracts(SCHEMA_A.id, '/edit', { kind: 'absent' }),
    [
      'readText project.json',
      'readBytes schemas/a.json',
      'fileMark schemas/a.contracts.json',
      'readBytes schemas/a.contracts.json',
      'list schemas',
      'writeBytes schemas/a.contracts.20261225T100000Z.bak.json',
      'fileMark schemas/a.contracts.json',
      'writeText schemas/a.contracts.json',
      'fileMark schemas/a.contracts.json',
      'readText project.json',
      'writeText project.json',
    ],
  ],
  [
    'setAsideContracts',
    (one) => one.startOver(SCHEMA_A.id),
    [
      'readText project.json',
      'readBytes schemas/a.json',
      'readBytes schemas/a.contracts.json',
      'list schemas',
      'writeBytes schemas/a.contracts.20261225T100000Z.bak.json',
      'writeText schemas/a.contracts.json',
      'fileMark schemas/a.contracts.json',
      'readText project.json',
      'writeText project.json',
    ],
  ],
  [
    'deleteSchema',
    (one) => one.drop(SCHEMA_A.id),
    [
      'readText project.json',
      'writeText project.json',
      'readBytes schemas/a.json',
      'readBytes schemas/a.contracts.json',
      'remove schemas/a.json',
      'remove schemas/a.contracts.json',
    ],
  ],
];

it.each(ORDINARY)('%s', async (_name, act, expected) => {
  const world = await memoryWorld([SCHEMA_A, SCHEMA_B]);
  const one = await world.open();

  expect((await act(one)).ok).toBe(true);
  expect(callsOfWindow(world, one)).toEqual(expected);
});

// The own entry costs nothing more: its file is read once whether the entry is there or not. A write of the contracts
// looks at them once before the lost entry comes back.
interface JournalCase {
  act: (one: Window) => Promise<{ ok: boolean }>;
  also?: string;
}

it.each<[string, number, JournalCase]>([
  ['saves Z', 1, { act: (one) => one.save(SCHEMA_Z.id, 'edit') }],
  ['saves X itself', 0, { act: (one) => one.save(SCHEMA_X.id, 'edit') }],
  ['renames Z', 1, { act: (one) => one.rename(SCHEMA_Z.id, 'New') }],
  ['writes the contracts of Z', 1, { act: (one) => one.contracts(SCHEMA_Z.id, '/edit') }],
  [
    'writes the contracts of X itself',
    0,
    {
      act: (one) => one.contracts(SCHEMA_X.id, '/edit'),
      also: 'readBytes schemas/x.contracts.json',
    },
  ],
  ['deletes Z', 1, { act: (one) => one.drop(SCHEMA_Z.id) }],
])(
  'a lost entry with its file in place: %s, %i more read(s) of it',
  async (label, more, { act, also }) => {
    const run = async (isLost: boolean): Promise<string[]> => {
      const world = await memoryWorld([SCHEMA_X, SCHEMA_Z]);
      const one = await world.open();

      if (isLost) {
        await world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
      }

      expect((await act(one)).ok, label).toBe(true);
      expect((await world.places()).map(([id]) => id)).toContain(SCHEMA_X.id);

      return callsOfWindow(world, one).sort();
    };

    const [ordinary, lost] = [await run(false), await run(true)];
    const read = 'readBytes schemas/x.json';

    const expected = [...ordinary, ...Array<string>(more).fill(read)];

    if (also) {
      expected.push(also);
    }

    expect(lost).toEqual(expected.sort());
    expect(lost.filter((content) => content === read)).toHaveLength(1);
  },
);

it('an entry that stays only in the list costs one read per action, and no more listing', async () => {
  const world = await memoryWorld([SCHEMA_X, SCHEMA_Z]);
  const one = await world.open();
  const two = await world.open();

  ok(await two.drop(SCHEMA_X.id));
  ok(await two.create('x'));
  ok(await one.save(SCHEMA_Z.id, '1'));
  one.storage.log = [];
  ok(await one.save(SCHEMA_Z.id, '2'));
  expect(
    callsOfWindow(world, one).filter(
      (call) => !call.endsWith('project.json') && !call.endsWith('z.json'),
    ),
  ).toEqual(['readBytes schemas/x-2.json']);
});
