// @vitest-environment node
// SSD-789, part 1 (tester), NFR-1: the calls to the storage in ordinary work. The lists were taken on the commit before
// the ticket (42eb96c) by this very file and typed in: the ticket adds no call where nobody interferes. SSD-829 (NFR-1)
// adds exactly one: the schema file is read once, after project.json and before the first write, by a save of the
// schema and by a write of its contracts.
import { expect, it } from 'vitest';
import { A, B, X, Z, memoryWorld, ok } from './support';
import type { Window, World } from './support';

const calls = (w: World, one: Window): string[] =>
  one.st.log.map((c) => `${c.op} ${c.path.slice(w.dir.length + 1)}`);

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
    (one) => one.save(A.id, 'edit'),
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
    (one) => one.rename(A.id, 'New'),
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
    (one) => one.contracts(A.id, '/edit'),
    [
      'readText project.json',
      'readBytes schemas/a.json',
      'writeText schemas/a.contracts.json',
      'readText project.json',
      'writeText project.json',
    ],
  ],
  [
    'saveContracts, absent',
    (one) => one.contracts(A.id, '/edit', { kind: 'absent' }),
    [
      'readText project.json',
      'readBytes schemas/a.json',
      'readBytes schemas/a.contracts.json',
      'list schemas',
      'writeBytes schemas/a.contracts.20261225T100000Z.bak.json',
      'writeText schemas/a.contracts.json',
      'readText project.json',
      'writeText project.json',
    ],
  ],
  [
    'setAsideContracts',
    (one) => one.startOver(A.id),
    [
      'readText project.json',
      'readBytes schemas/a.json',
      'readBytes schemas/a.contracts.json',
      'list schemas',
      'writeBytes schemas/a.contracts.20261225T100000Z.bak.json',
      'writeText schemas/a.contracts.json',
      'readText project.json',
      'writeText project.json',
    ],
  ],
  [
    'deleteSchema',
    (one) => one.drop(A.id),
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
  const w = await memoryWorld([A, B]);
  const one = await w.open();

  expect((await act(one)).ok).toBe(true);
  expect(calls(w, one)).toEqual(expected);
});

// The own entry costs nothing more: its file is read once whether the entry is there or not (SSD-829, NFR-1).
// SSD-798, FR-21: a write of the contracts looks at them once before the lost entry comes back.
it.each<[string, number, (one: Window) => Promise<{ ok: boolean }>, string?]>([
  ['saves Z', 1, (one) => one.save(Z.id, 'edit')],
  ['saves X itself', 0, (one) => one.save(X.id, 'edit')],
  ['renames Z', 1, (one) => one.rename(Z.id, 'New')],
  ['writes the contracts of Z', 1, (one) => one.contracts(Z.id, '/edit')],
  [
    'writes the contracts of X itself',
    0,
    (one) => one.contracts(X.id, '/edit'),
    'readBytes schemas/x.contracts.json',
  ],
  ['deletes Z', 1, (one) => one.drop(Z.id)],
])(
  'a lost entry with its file in place: %s, %i more read(s) of it',
  async (label, more, act, also) => {
    const run = async (lost: boolean): Promise<string[]> => {
      const w = await memoryWorld([X, Z]);
      const one = await w.open();

      if (lost) {
        await w.edit((all) => all.filter((e) => e.id !== X.id));
      }

      expect((await act(one)).ok, label).toBe(true);
      expect((await w.places()).map(([id]) => id)).toContain(X.id);

      return calls(w, one).sort();
    };

    const [ordinary, lost] = [await run(false), await run(true)];
    const read = 'readBytes schemas/x.json';

    expect(lost).toEqual(
      [...ordinary, ...Array<string>(more).fill(read), ...(also ? [also] : [])].sort(),
    );
    expect(lost.filter((c) => c === read)).toHaveLength(1);
  },
);

it('an entry that stays only in the list costs one read per action, and no more listing', async () => {
  const w = await memoryWorld([X, Z]);
  const one = await w.open();
  const two = await w.open();

  ok(await two.drop(X.id));
  ok(await two.create('x'));
  ok(await one.save(Z.id, '1'));
  one.st.log = [];
  ok(await one.save(Z.id, '2'));
  expect(calls(w, one).filter((c) => !c.endsWith('project.json') && !c.endsWith('z.json'))).toEqual(
    ['readBytes schemas/x-2.json'],
  );
});
