// The schema is written, the `project.json` stamp is not: an undone reversal goes off the disk in both files.
import { promises as fs, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { loadContracts, loadSchema, openProject } from '@/storage/projects';
import { advanceTime } from '@/storage/testing/tasks';
import { unwrap } from '@/storage/testing/results';
import {
  bytes,
  calm,
  closeWindow,
  direction,
  diskOf,
  half,
  reverse,
  untilReal,
  createWorld,
  type World,
} from '@tests/storage/reverse-edge/support';
import { openState } from '@tests/storage/reverse-edge/open-state';
import {
  AUTOSAVE_DELAY_MS,
  STRAIGHT,
  REVERSED,
  status,
  unsaved,
  save,
  schemaOnDisk,
  nameOnDisk,
  renameNode,
  fakeClock,
  failedAtLastStamp,
} from './reversal-steps';

async function contractsOnDisk(world: World) {
  return JSON.parse(await fs.readFile(world.contractsAbsolutePath, 'utf8')) as ContractsFile;
}

async function titleOnDisk(world: World) {
  return ((await contractsOnDisk(world)).edges.in as { id: string; title?: string }[]).find(
    (contract) => contract.id === 'b',
  )?.title;
}

function moveNode(world: World) {
  expect(
    openState(world).dispatch({
      type: 'moveNodes',
      moves: [{ id: 'orders', x: 996, y: 996 }],
    } as never),
  ).toMatchObject({ ok: true });
}

function editContract(world: World, value = 'Edited title') {
  expect(
    openState(world).dispatch({
      type: 'setContractValue',
      edgeId: 'in',
      contractId: 'b',
      path: ['title'],
      value,
    } as never),
  ).toMatchObject({ ok: true });
}

const NAMES: Record<string, string> = {
  C: 'contracts',
  'C-stamp': 'project.json',
  S: 'schema',
  'S-stamp': 'project.json',
};

function inOrder(written: string[]) {
  return written.map((point) => NAMES[point] ?? point);
}

afterEach(() => vi.useRealTimers());

describe('a reversal undone after the last stamp failed goes off the disk in both files', () => {
  it('nothing says "saved" before it, and one more "Save" writes nothing', async () => {
    const { world, disk } = await failedAtLastStamp();

    expect(await direction(world)).toEqual(REVERSED);

    openState(world).undo();
    expect({
      status: status(world),
      isUnsaved: unsaved(world),
    }).toEqual({
      status: 'error',
      isUnsaved: true,
    });
    const closing = closeWindow(world);

    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    closing.guard.answer('cancel');
    await closing.done;
    expect(closing.closed()).toBe(false);

    await save(world);
    expect({
      direction: await direction(world),
      status: status(world),
      isUnsaved: unsaved(world),
    }).toEqual({
      direction: STRAIGHT,
      status: 'saved',
      isUnsaved: false,
    });

    const again = unwrap(await openProject(world.adapter, world.dir));
    const schema = unwrap(await loadSchema(world.adapter, again, world.id));

    expect(schema.edges.find((edge) => edge.id === 'in')!.from.node).toBe('orders');
    const contracts = await loadContracts({ adapter: world.adapter, project: again }, world.id);

    expect(JSON.stringify(contracts)).toContain('"direction":"forward"');
    expect(JSON.stringify(contracts)).not.toContain('"direction":"backward"');

    disk.written.length = 0;
    await save(world);
    expect(disk.written).toEqual([]);
  });
});

interface NextSave {
  act: (world: World) => void;
  writes: string[];
  pair: typeof STRAIGHT;
  marks: { name?: string; title?: string };
}

describe('the next save writes exactly what the disk does not have', () => {
  const CONTRACTS_FIRST = ['contracts', 'project.json', 'schema', 'project.json'];
  const SCHEMA_ONLY = ['schema', 'project.json'];

  it.each<[string, NextSave]>([
    ['nothing', { act: () => {}, writes: SCHEMA_ONLY, pair: REVERSED, marks: {} }],
    [
      'undone',
      {
        act: (world) => openState(world).undo(),
        writes: CONTRACTS_FIRST,
        pair: STRAIGHT,
        marks: {},
      },
    ],
    [
      'undone and redone',
      {
        act: (world) => {
          openState(world).undo();
          openState(world).redo();
        },
        writes: SCHEMA_ONLY,
        pair: REVERSED,
        marks: {},
      },
    ],
    [
      'a node renamed',
      {
        act: (world) => renameNode(world),
        writes: SCHEMA_ONLY,
        pair: REVERSED,
        marks: { name: 'Renamed' },
      },
    ],
    [
      'a contract edited',
      {
        act: (world) => editContract(world),
        writes: ['schema', 'project.json', 'contracts', 'project.json'],
        pair: REVERSED,
        marks: { title: 'Edited title' },
      },
    ],
    [
      'undone and a node renamed',
      {
        act: (world) => {
          openState(world).undo();
          renameNode(world);
        },
        writes: CONTRACTS_FIRST,
        pair: STRAIGHT,
        marks: { name: 'Renamed' },
      },
    ],
  ])('%s', async (_title, { act, writes, pair, marks }) => {
    const { world, disk } = await failedAtLastStamp();
    const was = { name: await nameOnDisk(world), title: await titleOnDisk(world) };

    act(world);
    await save(world);
    expect(inOrder(disk.written)).toEqual(writes);
    expect(await direction(world)).toEqual(pair);
    expect({ name: await nameOnDisk(world), title: await titleOnDisk(world) }).toEqual({
      ...was,
      ...marks,
    });
    expect(status(world)).toBe('saved');
    expect(unsaved(world)).toBe(false);
  });
});

describe('an undone edit is not left on disk under "saved"', () => {
  it.each<[string, boolean, (world: World) => void]>([
    ['a node renamed', false, (world) => renameNode(world)],
    ['a node moved', true, moveNode],
    ['a reversal', true, reverse],
  ])('%s, autosave %s', async (_what, autosave, edit) => {
    const world = await createWorld({ autosave });
    const before = await bytes(world);

    fakeClock();
    const disk = diskOf(world);
    const run = () => (autosave ? advanceTime(AUTOSAVE_DELAY_MS) : void save(world));

    disk.failing.add('S-stamp');
    edit(world);
    await run();
    await untilReal(() => expect(status(world)).toBe('error'));
    expect((await bytes(world)).schemaText).not.toBe(before.schemaText);
    disk.failing.clear();

    // What lies in the file at every moment the status turns
    const seen: [string, boolean][] = [];

    world
      .open()
      .persistence.subscribe(() =>
        seen.push([
          status(world),
          readFileSync(world.schemaAbsolutePath, 'utf8') === before.schemaText,
        ]),
      );
    openState(world).undo();
    expect(status(world)).toBe('error');

    if (autosave) {
      await advanceTime(AUTOSAVE_DELAY_MS - 1);
      await calm();
      expect(status(world)).toBe('error');
      await advanceTime(1);
    } else {
      await run();
    }

    await untilReal(() => expect(status(world)).toBe('saved'));
    expect(seen).toEqual([
      ['saving', false],
      ['saved', true],
    ]);
    expect(await bytes(world)).toEqual(before);
  });
});

describe('the disk holds what went to the write, not what the editor has when it fails', () => {
  it.each<[string, (world: World) => void, [string, string]]>([
    ['the reversal undone', (world) => openState(world).undo(), ['straight', 'straight']],
    ['a second edge reversed', (world) => reverse(world, 'elsewhere'), ['reversed', 'reversed']],
  ])('%s during the write of the schema', async (_what, meanwhile, end) => {
    const world = await createWorld();
    /** The two halves of one edge, against the files before the test. */
    const was = { schema: await schemaOnDisk(world), contracts: await contractsOnDisk(world) };
    const sides = async (id: string) => {
      const now = { schema: await schemaOnDisk(world), contracts: await contractsOnDisk(world) };
      const flipped = [
        now.schema.edges.find((edge) => edge.id === id)!.from.node !==
          was.schema.edges.find((edge) => edge.id === id)!.from.node,
        JSON.stringify(now.contracts.edges[id]) !== JSON.stringify(was.contracts.edges[id]),
      ];

      if (flipped[0] !== flipped[1]) {
        return 'half';
      }

      return flipped[0] ? 'reversed' : 'straight';
    };

    const disk = diskOf(world);
    const held = disk.hold('S');

    reverse(world);
    const saving = save(world);

    await held.reached;
    meanwhile(world);
    disk.failing.add('S-stamp');
    held.release();
    await saving;
    expect(await sides('in')).toBe('reversed');
    expect(await sides('elsewhere')).toBe('straight');
    expect(half(world)).toBe(false);
    expect(unsaved(world)).toBe(true);
    expect(status(world)).toBe('error');

    disk.failing.clear();
    await save(world);
    expect(status(world)).toBe('saved');
    expect([await sides('in'), await sides('elsewhere')]).toEqual([
      end[0],
      end[0] === 'straight' ? 'straight' : end[1],
    ]);
  });
});
