// The schema is written, the `project.json` stamp is not: it stays unsaved until the screen is on disk, "Don't save"
// shows only while both files agree. Real files (./support.ts); expected values never come from the code.
import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import type { TFunction } from 'i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { ProjectOpError, projectErrorText } from '@/features/app-context/project-error-text';
import en from '@/i18n/locales/en.json';
import ru from '@/i18n/locales/ru.json';
import uk from '@/i18n/locales/uk.json';
import { StorageError } from '@/storage/errors';
import { loadContracts, loadSchema, openProject, saveSchema } from '@/storage/projects';
import { clockAt } from '@/storage/testing/clock';
import { advanceTime } from '@/storage/testing/tasks';
import { unwrap } from '@/storage/testing/results';
import {
  bytes,
  calm,
  closeWindow,
  countQuestions,
  direction,
  diskOf,
  go,
  half,
  leaveQuestionOf,
  reverse,
  timesDone,
  untilReal,
  WAYS,
  createWorld,
  type Point,
  type Way,
  type World,
  type WorldOptions,
} from './support';
import { openState } from './open-state';

// Written literally from the requirement, not from the constants of the code.
const AUTOSAVE_DELAY_MS = 1000;

const STRAIGHT = { from: 'orders', dir: 'forward', agree: true };
const REVERSED = { from: 'billing', dir: 'backward', agree: true };
/** The contracts are straight again on disk and the edge is not. */
const HALF = { from: 'billing', dir: 'forward', agree: false };

function status(world: World) {
  return world.open().persistence.status;
}

function unsaved(world: World) {
  return world.session.unsavedWork.hasUnsavedChanges();
}

/** The button "Save" and Ctrl+S, to the end of the write. */
function save(world: World) {
  return world.open().persistence.save();
}

async function schemaOnDisk(world: World) {
  return JSON.parse(await fs.readFile(world.schemaAbsolutePath, 'utf8')) as SchemaFile;
}

async function contractsOnDisk(world: World) {
  return JSON.parse(await fs.readFile(world.contractsAbsolutePath, 'utf8')) as ContractsFile;
}

async function nameOnDisk(world: World) {
  return (await schemaOnDisk(world)).nodes.find((node) => node.id === 'orders')?.name;
}

async function titleOnDisk(world: World) {
  return ((await contractsOnDisk(world)).edges.in as { id: string; title?: string }[]).find(
    (contract) => contract.id === 'b',
  )?.title;
}

function renameNode(world: World, name = 'Renamed') {
  expect(openState(world).dispatch({ type: 'updateNode', id: 'orders', patch: { name } })).toEqual({
    ok: true,
  });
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

function fileOf(world: World, error: Error | null | undefined) {
  return error instanceof ProjectOpError ? path.relative(world.dir, error.projectError.path) : null;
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

/** Only the timers of the app are fake: the files are real and need the real clock. */
function fakeClock() {
  return vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
}

afterEach(() => vi.useRealTimers());

/** An edit is saved, and the write fails at the last stamp; then the disk works again. */
async function failedAtLastStamp(
  edit: (world: World) => void = reverse,
  options: WorldOptions = {},
) {
  const world = await createWorld({ hasOtherSchema: true, ...options });
  const disk = diskOf(world);

  edit(world);
  disk.failing.add('S-stamp');
  await save(world);
  expect(status(world)).toBe('error');
  disk.failing.clear();
  disk.written.length = 0;

  return { world, disk };
}

/** Fails the next write at `point`, once: a creation that follows writes `project.json` too. */
function failOnce(world: World, disk: ReturnType<typeof diskOf>, point: Point) {
  disk.failing.add(point);
  const { failWrite } = world.adapter;

  world.adapter.failWrite = (filePath) => {
    if (!failWrite!(filePath)) {
      return false;
    }

    disk.failing.clear();

    return true;
  };
}

describe('S-1: a reversal undone after the last stamp failed goes off the disk in both files', () => {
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

describe('S-2: the next save writes exactly what the disk does not have', () => {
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

describe('S-3: an undone edit is not left on disk under "saved"', () => {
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

describe('S-4: the disk holds what went to the write, not what the editor has when it fails', () => {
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

describe('S-5: "the schema file is written" says what is on disk', () => {
  const NEWER = JSON.stringify({ formatVersion: 99, schemas: [] });
  /** Runs `act` right before the second reading of project.json: the one after the schema file. */
  const beforeSecondRead = (world: World, act: () => Promise<void>) => {
    let reads = 0;

    world.adapter.beforeRead = async (filePath) => {
      if (filePath === world.manifestAbsolutePath && ++reads === 2) {
        await act();
      }
    };
  };

  interface RefusalCase {
    arrange: (world: World) => Promise<void> | void;
    isSchemaWritten: boolean;
    code: string;
  }

  const rows: [string, RefusalCase][] = [
    [
      'project.json is of a newer version before the write',
      {
        arrange: (world) => fs.writeFile(world.manifestAbsolutePath, NEWER),
        isSchemaWritten: false,
        code: 'manifest_unreadable',
      },
    ],
    [
      'the schema file cannot be written',
      {
        arrange: (world) => {
          world.adapter.failWrite = (filePath) => filePath === world.schemaAbsolutePath;
        },
        isSchemaWritten: false,
        code: 'io',
      },
    ],
    [
      'the schema file cannot be read before the write',
      {
        arrange: (world) => {
          const { readBytes } = world.adapter;

          world.adapter.readBytes = (filePath) =>
            filePath === world.schemaAbsolutePath
              ? Promise.reject(new StorageError('io', `io: ${filePath}`, { path: filePath }))
              : readBytes.call(world.adapter, filePath);
        },
        isSchemaWritten: false,
        code: 'io',
      },
    ],
    [
      'project.json is damaged before the write',
      {
        arrange: (world) => fs.writeFile(world.manifestAbsolutePath, '{'),
        isSchemaWritten: true,
        code: 'manifest_unreadable',
      },
    ],
    [
      'project.json turns into a newer version after the schema file',
      {
        arrange: (world) =>
          beforeSecondRead(world, () => fs.writeFile(world.manifestAbsolutePath, NEWER)),
        isSchemaWritten: true,
        code: 'manifest_unreadable',
      },
    ],
    [
      'project.json cannot be read after the schema file',
      {
        arrange: (world) => {
          let reads = 0;

          world.adapter.failRead = (filePath) =>
            filePath === world.manifestAbsolutePath && ++reads === 2;
        },
        isSchemaWritten: true,
        code: 'manifest_unreadable',
      },
    ],
    [
      'project.json cannot be written',
      {
        arrange: (world) => {
          world.adapter.failWrite = (filePath) => filePath === world.manifestAbsolutePath;
        },
        isSchemaWritten: true,
        code: 'io',
      },
    ],
  ];

  it.each(rows)('%s', async (_title, { arrange, isSchemaWritten, code }) => {
    const world = await createWorld();
    const project = unwrap(await openProject(world.adapter, world.dir));
    const schema = unwrap(await loadSchema(world.adapter, project, world.id));
    const before = (await bytes(world)).schemaText;

    await arrange(world);
    const result = await saveSchema(
      { adapter: world.adapter, project },
      { ...schema, name: 'Edited' },
      clockAt('2026-02-01T00:00:00.000Z'),
    );

    if (result.ok) {
      return expect.fail('the save went through');
    }

    expect(result.error.code).toBe(code);
    expect(result.error.isSchemaWritten).toBe(isSchemaWritten ? true : undefined);
    const after = (await bytes(world)).schemaText;

    if (isSchemaWritten) {
      expect((JSON.parse(after) as SchemaFile).name).toBe('Edited');
    } else {
      expect(after).toBe(before);
    }
  });

  it('there is no such schema in the project', async () => {
    const world = await createWorld();
    const project = unwrap(await openProject(world.adapter, world.dir));
    const schema = unwrap(await loadSchema(world.adapter, project, world.id));
    const before = await bytes(world);
    const result = await saveSchema(
      { adapter: world.adapter, project },
      { ...schema, id: 'sch_none' },
      clockAt('2026-02-01T00:00:00.000Z'),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'schema_not_found' } });
    expect(result).not.toHaveProperty('error.schemaWritten');
    expect(await bytes(world)).toEqual(before);
    expect(world.adapter.writes).toEqual([]);
  });
});

describe('S-6: project.json is damaged between the contracts and the schema', () => {
  it('the undone reversal is written only when project.json is right again', async () => {
    const world = await createWorld();
    const disk = diskOf(world);
    const held = disk.hold('S');

    reverse(world);
    const saving = save(world);

    await held.reached;
    const good = await fs.readFile(world.manifestAbsolutePath, 'utf8');

    await fs.writeFile(world.manifestAbsolutePath, '{broken');
    held.release();
    await saving;
    expect(status(world)).toBe('error');
    expect(await direction(world)).toEqual(REVERSED);

    openState(world).undo();
    const before = await bytes(world);

    await save(world);
    expect(await bytes(world)).toEqual(before);
    expect(await fs.readFile(world.manifestAbsolutePath, 'utf8')).toBe('{broken');
    expect(await direction(world)).toEqual(REVERSED);
    expect(status(world)).toBe('error');

    await fs.writeFile(world.manifestAbsolutePath, good);
    await save(world);
    expect(await direction(world)).toEqual(STRAIGHT);
    expect(status(world)).toBe('saved');
  });
});

describe('S-7: the repeat after the undo fails once more', () => {
  it.each<[Point, typeof STRAIGHT, boolean]>([
    ['C', REVERSED, true],
    ['C-stamp', HALF, false],
    ['S', HALF, false],
    ['S-stamp', STRAIGHT, true],
  ])('at %s', async (point, pair, isOffered) => {
    const { world, disk } = await failedAtLastStamp();

    openState(world).undo();
    disk.failing.add(point);
    await save(world);
    expect(await direction(world)).toEqual(pair);
    expect(status(world)).toBe('error');
    world.session.leave();
    expect(leaveQuestionOf(world)).not.toBeNull();
    expect(leaveQuestionOf(world)!.hasHalfSavedLink !== true).toBe(isOffered);

    disk.failing.clear();
    world.session.answerLeave('save');
    await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(await direction(world)).toEqual(STRAIGHT);
  });
});

describe('S-8: the mark of the old schema does not go over to the one that replaced it in the editor', () => {
  it.each<[string, (world: World) => void]>([
    ['an ordinary edit', (world) => renameNode(world)],
    ['a reversal', reverse],
  ])('%s', async (_what, edit) => {
    const world = await createWorld();
    const disk = diskOf(world);
    const held = disk.hold('S');

    edit(world);
    const saving = save(world);

    await held.reached;
    openState(world).replaceSchema({ ...openState(world).schema, name: 'Another one' });
    disk.failing.add('S-stamp');
    held.release();
    await saving;
    expect(disk.written.at(-1)).toBe('S');
    expect(half(world)).toBe(false);
    expect(unsaved(world)).toBe(false);

    disk.failing.clear();
    disk.written.length = 0;
    await save(world);
    expect(disk.written).toEqual([]);
  });
});

interface DiscardCase {
  what: string;
  way: Way | 'window';
  edit: (world: World) => void;
  then: (world: World) => void;
}

async function expectAskedOnLeave(world: World) {
  world.session.leave();
  await untilReal(() => expect(leaveQuestionOf(world)).not.toBeNull());
  // The quiet save wrote the straight pair and failed at the last stamp again
  expect(leaveQuestionOf(world)!.hasHalfSavedLink).toBeUndefined();
  expect(fileOf(world, leaveQuestionOf(world)!.error)).toBe('project.json');
}

async function expectAskedOnClose(world: World) {
  const closing = closeWindow(world);

  await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
  expect(closing.guard.getState().hasHalfSavedLink).toBeUndefined();

  return closing;
}

describe('S-9: "Don\'t save" with both files written and the last stamp not (G-4)', () => {
  const undo = (world: World) => openState(world).undo();

  it.each<[string, DiscardCase]>([
    ['reversed, undone, leave', { what: 'reversed', way: 'leave', edit: reverse, then: undo }],
    ['reversed, undone, select', { what: 'reversed', way: 'select', edit: reverse, then: undo }],
    [
      'reversed, left as it is, create',
      { what: 'reversed', way: 'create', edit: reverse, then: () => {} },
    ],
    ['reversed, undone, window', { what: 'reversed', way: 'window', edit: reverse, then: undo }],
    [
      'a node renamed, undone, leave',
      { what: 'a node renamed', way: 'leave', edit: (world) => renameNode(world), then: undo },
    ],
  ])('%s', async (_title, { what, way, edit, then }) => {
    const { world, disk } = await failedAtLastStamp(edit);

    then(world);
    const before = await bytes(world);

    if (way === 'window') {
      const closing = closeWindow(world);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      expect(closing.guard.getState().hasHalfSavedLink).toBeUndefined();
      closing.guard.answer('discard');
      await closing.done;
      expect(closing.closed()).toBe(true);
    } else {
      go(world, way);
      expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null });
      world.session.answerLeave('discard');
      await untilReal(() => expect(timesDone(world, way)).toBe(1));
    }

    await calm();
    expect(await bytes(world)).toEqual(before);

    if (what === 'reversed') {
      expect(await direction(world)).toEqual(REVERSED);
    } else {
      expect(await nameOnDisk(world)).toBe('Renamed');
    }

    // The files of the schema that was left; a creation writes the file of the new one and project.json
    expect(disk.written.filter((point) => point === 'S' || point === 'C')).toEqual([]);

    if (way !== 'create') {
      expect(disk.written).toEqual([]);
    }
  });

  it.each(['leave', 'window'] as const)(
    'autosave on, the disk still fails, %s: nothing is written after the answer',
    async (way) => {
      const world = await createWorld({ autosave: true });

      fakeClock();
      const disk = diskOf(world);

      disk.failing.add('S-stamp');
      reverse(world);
      await advanceTime(AUTOSAVE_DELAY_MS);
      await untilReal(() => expect(status(world)).toBe('error'));
      openState(world).undo();
      let closing: ReturnType<typeof closeWindow> | null = null;

      if (way === 'leave') {
        await expectAskedOnLeave(world);
      } else {
        closing = await expectAskedOnClose(world);
      }

      await calm();
      expect(await direction(world)).toEqual(STRAIGHT);
      const before = [...world.adapter.writes];

      if (closing === null) {
        world.session.answerLeave('discard');
        await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
      } else {
        closing.guard.answer('discard');
        await untilReal(() => expect(closing.closed()).toBe(true));
      }

      disk.failing.clear();
      await advanceTime(AUTOSAVE_DELAY_MS * 5);
      await calm();
      expect(world.adapter.writes).toEqual(before);
      expect(await direction(world)).toEqual(STRAIGHT);
    },
  );
});

async function expectEditableAfterCancel(world: World, way: Way) {
  world.session.answerLeave('cancel');
  await calm();
  expect({
    question: leaveQuestionOf(world),
    isBusy: world.session.getSnapshot().isBusy,
    waysOutDone: timesDone(world, way),
    edgeFrom: openState(world).schema.edges.find((edge) => edge.id === 'in')!.from.node,
  }).toEqual({
    question: null,
    isBusy: false,
    waysOutDone: 0,
    edgeFrom: 'billing',
  });
  renameNode(world, 'After cancel');
  expect(openState(world).schema.nodes.find((node) => node.id === 'orders')!.name).toBe(
    'After cancel',
  );
}

describe('S-11: the awaited save fails at the last stamp', () => {
  it.each(WAYS)('one question with its reason and with "Don\'t save": %s', async (way) => {
    const world = await createWorld({ hasOtherSchema: true });
    const questions = countQuestions(world);
    const disk = diskOf(world);
    const held = disk.hold('C');

    reverse(world);
    void save(world);
    await held.reached;
    go(world, way);
    await calm();
    expect(questions.asked).toBe(0);
    disk.failing.add('S-stamp');
    held.release();
    await untilReal(() => expect(leaveQuestionOf(world)).not.toBeNull());
    await calm();
    expect({
      waysOutDone: timesDone(world, way),
      questionsAsked: questions.asked,
      failedFile: fileOf(world, leaveQuestionOf(world)!.error),
      hasHalfSavedLink: leaveQuestionOf(world)!.hasHalfSavedLink,
      direction: await direction(world),
    }).toEqual({
      waysOutDone: 0,
      questionsAsked: 1,
      failedFile: 'project.json',
      hasHalfSavedLink: undefined,
      direction: REVERSED,
    });

    await expectEditableAfterCancel(world, way);
  });
});

describe('S-15: "Don\'t save" while the save made under the question is held, and it fails at the last stamp', () => {
  it.each(WAYS)('the way out is taken after it: %s', async (way) => {
    const world = await createWorld({ hasOtherSchema: true });
    const disk = diskOf(world);

    reverse(world);
    go(world, way);
    expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null });
    const held = disk.hold('C');

    void save(world);
    await held.reached;
    failOnce(world, disk, 'S-stamp');
    world.session.answerLeave('discard');
    await calm();
    expect(timesDone(world, way)).toBe(0);
    held.release();
    await untilReal(() => expect(timesDone(world, way)).toBe(1));
    await calm();
    expect(world.adapter.writes.filter((write) => write.startsWith('FAIL'))).toEqual([
      `FAIL ${world.manifestAbsolutePath}`,
    ]);
    expect(await direction(world)).toEqual(REVERSED);
    // Written once each: nothing of the schema that was left goes to the disk after the failure
    expect(disk.written.filter((point) => point === 'S' || point === 'C')).toEqual(['C', 'S']);
  });
});

describe('S-21: project.json is never written again (G-20)', () => {
  it('the reversal put back and "Save" make "Don\'t save" possible', async () => {
    const { world } = await failedAtLastStamp();

    openState(world).undo();
    world.adapter.beforeWrite = null;
    world.adapter.afterWrite = null;
    world.adapter.failWrite = (filePath) => filePath === world.manifestAbsolutePath;
    await save(world);
    expect(await direction(world)).toEqual(HALF);
    world.session.leave();
    expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null, hasHalfSavedLink: true });

    for (let i = 0; i < 3; i += 1) {
      world.session.answerLeave('save');
      expect(leaveQuestionOf(world)).toBeNull();
      await untilReal(() => expect(leaveQuestionOf(world)).not.toBeNull());
      expect(leaveQuestionOf(world)!.hasHalfSavedLink).toBe(true);
      expect(fileOf(world, leaveQuestionOf(world)!.error)).toBe('project.json');
      expect(world.onLeave).not.toHaveBeenCalled();
    }

    world.session.answerLeave('cancel');
    await calm();
    openState(world).redo();
    await save(world);
    world.session.leave();
    expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null });
    world.session.answerLeave('discard');
    await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(await direction(world)).toEqual(REVERSED);
  });
});

interface AskedAgain {
  closing: ReturnType<typeof closeWindow>;
  point: Point;
  pair: typeof STRAIGHT;
}

async function expectAskedAgain(world: World, { closing, point, pair }: AskedAgain) {
  const asked = closing.guard.getState();

  expect(asked.isBusy).toBe(false);
  expect(asked.open).toBe(true);
  expect(fileOf(world, asked.error)).toBe(
    point === 'S' ? path.relative(world.dir, world.schemaAbsolutePath) : 'project.json',
  );
  expect(asked.hasHalfSavedLink === true).toBe(!pair.agree);
  expect(await direction(world)).toEqual(pair);
}

describe('the window closes after the last stamp failed and the reversal was undone', () => {
  it.each<[Point, typeof STRAIGHT]>([
    ['S', HALF],
    ['S-stamp', STRAIGHT],
  ])(
    '"Save" fails at %s: asked again with the reason, then "Save" closes it',
    async (point, pair) => {
      const { world, disk } = await failedAtLastStamp();

      openState(world).undo();
      const drafts: string[] = [];

      world.session.unsavedWork.setDraftFlusher((request) => drafts.push(request));
      disk.failing.add(point);
      const closing = closeWindow(world);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      expect(closing.guard.getState()).toEqual({ open: true, isBusy: false, error: null });
      // `isBusy` lasts one write: every change is taken from the subscription, a poll can come too late
      const busy: boolean[] = [];
      const unwatch = closing.guard.subscribe(() => {
        const isBusyNow = closing.guard.getState().isBusy;

        if (busy.at(-1) !== isBusyNow) {
          busy.push(isBusyNow);
        }
      });

      closing.guard.answer('save');
      await untilReal(() => expect(busy).toEqual([true, false]));
      unwatch();
      await expectAskedAgain(world, { closing, point, pair });
      expect(drafts).toContain('hold');
      expect(drafts).not.toContain('release');

      disk.failing.clear();
      closing.guard.answer('save');
      await closing.done;
      expect(closing.closed()).toBe(true);
      expect(drafts).not.toContain('release');
      expect(await direction(world)).toEqual(STRAIGHT);
      expect(status(world)).toBe('saved');
      // The window goes: no edit comes after its last write
      reverse(world);
      expect(openState(world).schema.edges.find((edge) => edge.id === 'in')!.from.node).toBe(
        'orders',
      );
    },
  );

  it('"Cancel" keeps the schema unsaved and lets the drafts go', async () => {
    const { world } = await failedAtLastStamp();

    openState(world).undo();
    const drafts: string[] = [];

    world.session.unsavedWork.setDraftFlusher((request) => drafts.push(request));
    const closing = closeWindow(world);

    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    closing.guard.answer('cancel');
    await closing.done;
    expect(closing.closed()).toBe(false);
    expect(drafts.at(-1)).toBe('release');
    expect(unsaved(world)).toBe(true);
    renameNode(world, 'Still open');
    expect(openState(world).schema.nodes.find((node) => node.id === 'orders')!.name).toBe(
      'Still open',
    );
  });
});

describe('autosave with a stamp that never goes through', () => {
  it('writes once for an edit and once for its undo, and waits for the next edit', async () => {
    const world = await createWorld({ autosave: true });

    fakeClock();
    const disk = diskOf(world);

    disk.failing.add('S-stamp');
    const statuses: string[] = [];

    world.open().persistence.subscribe(() => statuses.push(status(world)));
    const minute = async () => {
      disk.written.length = 0;

      for (let index = 0; index < 60; index += 1) {
        await advanceTime(1000);
        await untilReal(() => expect(status(world)).not.toBe('saving'));
      }

      return [...disk.written];
    };

    renameNode(world);
    expect(await minute()).toEqual(['S']);
    expect(statuses).toEqual(['dirty', 'saving', 'error']);
    statuses.length = 0;
    openState(world).undo();
    expect(await minute()).toEqual(['S']);
    expect(await minute()).toEqual([]);
    // The undo does not take the error away: it turns only with the write itself
    expect(statuses).toEqual(['saving', 'error']);
  });
});

describe('what else changes the files of the schema after the last stamp failed', () => {
  it('the schema is renamed in the same session: the undone edit goes off the disk, the new name stays', async () => {
    const { world } = await failedAtLastStamp((world) => renameNode(world, 'Undone'));

    openState(world).undo();
    expect(await world.session.rename(world.id, 'New title')).toEqual({ ok: true });
    expect(await nameOnDisk(world)).toBe('Undone');
    expect(unsaved(world)).toBe(true);
    await save(world);
    expect(status(world)).toBe('saved');
    expect(await nameOnDisk(world)).toBe('orders');
    expect((await schemaOnDisk(world)).name).toBe('New title');
  });

  it('the file now holds another schema: it is not written over, and the schema stays unsaved after the undo', async () => {
    const { world, disk } = await failedAtLastStamp((world) => renameNode(world));
    const foreign = JSON.stringify({ ...(await schemaOnDisk(world)), id: 'sch_foreign' });

    await fs.writeFile(world.schemaAbsolutePath, foreign);
    openState(world).undo();
    await save(world);
    expect(await fs.readFile(world.schemaAbsolutePath, 'utf8')).toBe(foreign);
    expect(disk.written).toEqual([]);
    expect(status(world)).toBe('error');
    expect(unsaved(world)).toBe(true);
  });

  it('the entry is gone and its path is given away: the repeat takes the free name written before', async () => {
    const world = await createWorld();
    const raw = JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8')) as {
      schemas: { id: string }[];
    };
    const other = { ...raw.schemas.find((schema) => schema.id === world.id)!, id: 'sch_other' };

    await fs.writeFile(world.manifestAbsolutePath, JSON.stringify({ ...raw, schemas: [other] }));
    const theirs = JSON.stringify({ ...(await schemaOnDisk(world)), id: 'sch_other' });

    await fs.writeFile(world.schemaAbsolutePath, theirs);
    const folder = path.dirname(world.schemaAbsolutePath);
    const schemas = async () =>
      (await fs.readdir(folder)).filter((name) => !/\.(contracts|bak)\.json$/.test(name)).sort();
    const free = path.basename(world.schemaAbsolutePath).replace(/\.json$/, '-2.json');
    const freeName = async () =>
      (JSON.parse(await fs.readFile(path.join(folder, free), 'utf8')) as SchemaFile).nodes.find(
        (node) => node.id === 'orders',
      )!.name;

    world.adapter.failWrite = (filePath) => filePath === world.manifestAbsolutePath;
    renameNode(world);
    await save(world);
    expect(status(world)).toBe('error');
    expect(await schemas()).toEqual([path.basename(world.schemaAbsolutePath), free].sort());
    expect(await freeName()).toBe('Renamed');
    openState(world).undo();
    expect(unsaved(world)).toBe(true);
    await save(world);
    expect(await schemas()).toEqual([path.basename(world.schemaAbsolutePath), free].sort());

    world.adapter.failWrite = null;
    await save(world);
    expect(status(world)).toBe('saved');
    expect(await schemas()).toEqual([path.basename(world.schemaAbsolutePath), free].sort());
    expect(await freeName()).toBe('orders');
    expect(await fs.readFile(world.schemaAbsolutePath, 'utf8')).toBe(theirs);
    const entries = (
      JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8')) as {
        schemas: { id: string; file: string }[];
      }
    ).schemas;

    expect(entries.find((entry) => entry.id === world.id)?.file).toBe(`schemas/${free}`);
  });
});

describe('the first pass wrote the schema file and the repeat fails, whatever project.json names by then (AC-22)', () => {
  interface Entry {
    id: string;
    file: string;
  }
  const entries = async (world: World, change: (all: Entry[]) => Entry[]) => {
    const raw = JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8')) as {
      schemas: Entry[];
    };

    await fs.writeFile(
      world.manifestAbsolutePath,
      JSON.stringify({ ...raw, schemas: change(raw.schemas) }),
    );
  };

  const inSchemas = (world: World, name: string) =>
    path.join(path.dirname(world.schemaAbsolutePath), name);
  const goesTo = (world: World, name: string) =>
    entries(world, (all) =>
      all.map((entry) => (entry.id === world.id ? { ...entry, file: `schemas/${name}` } : entry)),
    );
  /** Another program moves the files, with what was just written, and names the new place in project.json. */
  const move = async (world: World) => {
    await fs.rename(world.schemaAbsolutePath, inSchemas(world, 'moved.json'));
    await fs.rename(world.contractsAbsolutePath, inSchemas(world, 'moved.contracts.json'));
    await goesTo(world, 'moved.json');
  };

  /** Runs the acts right before the readings of project.json with these numbers (2: after the first write). */
  const atReads = (world: World, acts: Record<number, () => Promise<void>>) => {
    let reads = 0;

    world.adapter.beforeRead = async (filePath) => {
      if (filePath === world.manifestAbsolutePath) {
        await acts[++reads]?.();
      }
    };
  };

  /** Each gives back what puts the disk right. */
  const rows: [string, (world: World) => Promise<() => Promise<void> | void>][] = [
    [
      'the file it was moved to cannot be written',
      async (world) => {
        atReads(world, { 2: () => move(world) });
        world.adapter.failWrite = (filePath) => filePath === inSchemas(world, 'moved.json');

        return () => {
          world.adapter.failWrite = null;
        };
      },
    ],
    [
      'the file it was moved to cannot be read',
      async (world) => {
        atReads(world, { 2: () => move(world) });
        const { readBytes } = world.adapter;

        world.adapter.readBytes = (filePath) =>
          filePath === inSchemas(world, 'moved.json')
            ? Promise.reject(new StorageError('io', `io: ${filePath}`, { path: filePath }))
            : readBytes.call(world.adapter, filePath);

        return () => {
          world.adapter.readBytes = readBytes;
        };
      },
    ],
    [
      'project.json turns into a newer version',
      async (world) => {
        let good = '';

        atReads(world, {
          2: () => move(world),
          3: async () => {
            good = await fs.readFile(world.manifestAbsolutePath, 'utf8');
            await fs.writeFile(
              world.manifestAbsolutePath,
              JSON.stringify({ formatVersion: 99, schemas: [] }),
            );
          },
        });

        return () => fs.writeFile(world.manifestAbsolutePath, good);
      },
    ],
    [
      'project.json names a third file',
      async (world) => {
        const third = async () => {
          await fs.copyFile(inSchemas(world, 'moved.json'), inSchemas(world, 'third.json'));
          await fs.copyFile(
            inSchemas(world, 'moved.contracts.json'),
            inSchemas(world, 'third.contracts.json'),
          );
          await goesTo(world, 'third.json');
        };

        atReads(world, { 2: () => move(world), 4: third });

        return () => {};
      },
    ],
    [
      'its path is given to another schema and the free name cannot be written',
      async (world) => {
        const free = world.schemaAbsolutePath.replace(/\.json$/, '-2.json');

        atReads(world, {
          2: () =>
            entries(world, (all) =>
              all.map((entry) => (entry.id === world.id ? { ...entry, id: 'sch_other' } : entry)),
            ),
        });
        world.adapter.failWrite = (filePath) => filePath === free;

        return () => {
          world.adapter.failWrite = null;
        };
      },
    ],
  ];

  it.each(rows)('%s', async (_what, arrange) => {
    const world = await createWorld();
    const putRight = await arrange(world);

    renameNode(world);
    await save(world);
    expect(status(world)).toBe('error');
    const error = world.open().persistence.lastError as ProjectOpError;

    expect(error.projectError.isSchemaWritten).toBe(true);

    openState(world).undo();
    expect(status(world)).toBe('error');
    expect(unsaved(world)).toBe(true);

    world.adapter.beforeRead = null;
    await putRight();
    await save(world);
    expect(status(world)).toBe('saved');
    expect(unsaved(world)).toBe(false);
    const raw = JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8')) as {
      schemas: Entry[];
    };
    const file = raw.schemas.find((entry) => entry.id === world.id)!.file;
    const named = JSON.parse(await fs.readFile(path.join(world.dir, file), 'utf8')) as SchemaFile;

    expect(named.nodes.find((node) => node.id === 'orders')!.name).toBe('orders');
    world.adapter.writes.length = 0;
    await save(world);
    expect(world.adapter.writes).toEqual([]);
  });

  it('autosave tries once for an edit and once for its undo while the file cannot be written', async () => {
    const world = await createWorld({ autosave: true });

    await rows[0]![1](world);
    fakeClock();
    const minute = async () => {
      world.adapter.writes.length = 0;

      for (let index = 0; index < 60; index += 1) {
        await advanceTime(1000);
        await untilReal(() => expect(status(world)).not.toBe('saving'));
      }

      return world.adapter.writes.map((write) => write.replace(/[^ ]*\//, ''));
    };

    renameNode(world);
    expect(await minute()).toEqual([path.basename(world.schemaAbsolutePath), 'FAIL moved.json']);
    openState(world).undo();
    expect(await minute()).toEqual(['FAIL moved.json']);
    expect(await minute()).toEqual([]);
    expect(status(world)).toBe('error');
  });
});

async function expectNoDiscardOverHalf(world: World, pair: () => Promise<unknown>) {
  const halfway = { from: 'orders', dir: 'backward', agree: false };

  world.session.leave();
  expect(leaveQuestionOf(world)).toEqual({
    name: 'Orders',
    error: null,
    hasHalfSavedLink: true,
  });
  world.session.answerLeave('discard');
  await calm();
  expect(world.onLeave).not.toHaveBeenCalled();
  world.session.answerLeave('cancel');
  await calm();
  const closing = closeWindow(world);

  await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
  expect(closing.guard.getState().hasHalfSavedLink).toBe(true);
  closing.guard.answer('discard');
  await calm();
  expect(closing.decided()).toBe(false);
  closing.guard.answer('cancel');
  await closing.done;
  expect(await pair()).toEqual(halfway);
}

async function expectDiscardGivesUp(world: World, pair: () => Promise<unknown>) {
  renameNode(world, 'Given up');
  world.session.leave();
  expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null });
  world.session.answerLeave('discard');
  await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
  expect(await pair()).toEqual(STRAIGHT);
}

describe('the pair is moved between the contracts and the schema of a reversal (AC-23)', () => {
  /** The reversal is held at the schema, the contracts are written; another program moves both files. */
  async function movedBetween(how: string, options: WorldOptions = {}) {
    const world = await createWorld(options);
    const to = path.join(path.dirname(world.schemaAbsolutePath), 'moved.json');
    const toContractsPath = to.replace(/\.json$/, '.contracts.json');
    const disk = diskOf(world);
    const held = disk.hold('S');

    reverse(world);
    const saving = save(world);

    await held.reached;
    await fs.rename(world.schemaAbsolutePath, to);
    await fs.rename(world.contractsAbsolutePath, toContractsPath);
    const raw = JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8')) as {
      schemas: { id: string; file: string }[];
    };
    const schemas = raw.schemas.map((schema) =>
      schema.id === world.id ? { ...schema, file: 'schemas/moved.json' } : schema,
    );

    await fs.writeFile(world.manifestAbsolutePath, JSON.stringify({ ...raw, schemas }));
    const { failWrite } = world.adapter;
    const { readBytes } = world.adapter;

    if (how === 'written') {
      world.adapter.failWrite = (filePath) => filePath === to;
    } else {
      world.adapter.readBytes = (filePath) =>
        filePath === to
          ? Promise.reject(new StorageError('io', `io: ${filePath}`, { path: filePath }))
          : readBytes.call(world.adapter, filePath);
    }

    return {
      world,
      held,
      saving,
      /** The files project.json names now. */
      pair: () =>
        direction({ ...world, schemaAbsolutePath: to, contractsAbsolutePath: toContractsPath }),
      putRight: () => {
        world.adapter.failWrite = failWrite;
        world.adapter.readBytes = readBytes;
      },
    };
  }

  it.each(['written', 'read'])(
    'the new file cannot be %s: no "Don\'t save" over the half, the next save brings the pair together',
    async (how) => {
      const { world, held, saving, pair, putRight } = await movedBetween(how);

      held.release();
      await saving;
      const halfway = { from: 'orders', dir: 'backward', agree: false };

      expect(status(world)).toBe('error');
      expect(await pair()).toEqual(halfway);

      await expectNoDiscardOverHalf(world, pair);

      putRight();
      openState(world).undo();
      expect(status(world)).toBe('error');
      expect(unsaved(world)).toBe(true);
      await save(world);
      expect(status(world)).toBe('saved');
      expect(unsaved(world)).toBe(false);
      expect(await pair()).toEqual(STRAIGHT);

      await expectDiscardGivesUp(world, pair);
    },
  );

  it('autosave writes the undone reversal by itself, once', async () => {
    const { world, held, saving, pair, putRight } = await movedBetween('written');

    held.release();
    await saving;
    fakeClock();
    world.settings.autosave = true;
    putRight();
    openState(world).undo();
    const seen: string[] = [];

    world.open().persistence.subscribe(() => seen.push(status(world)));
    world.adapter.writes.length = 0;
    await advanceTime(AUTOSAVE_DELAY_MS);
    await untilReal(() => expect(status(world)).toBe('saved'));
    expect(await pair()).toEqual(STRAIGHT);
    expect(seen).toEqual(['saving', 'saved']);
    const names = () => world.adapter.writes.map((write) => path.basename(write));
    const once = ['moved.contracts.json', 'project.json', 'moved.json', 'project.json'];

    expect(names().filter((name) => once.includes(name))).toEqual(once);
    const { length } = world.adapter.writes;

    await advanceTime(60_000);
    await calm();
    expect(world.adapter.writes).toHaveLength(length);
  });

  it('the schema was replaced in the editor meanwhile: the new one is not unsaved', async () => {
    const { world, held, saving } = await movedBetween('written');

    openState(world).replaceSchema({ ...openState(world).schema, name: 'Another one' });
    held.release();
    await saving;
    expect(half(world)).toBe(false);
    expect(unsaved(world)).toBe(false);
    expect(status(world)).toBe('saved');
    world.adapter.writes.length = 0;
    await save(world);
    expect(world.adapter.writes).toEqual([]);
  });
});

describe('the text of the error stays as it was (G-19)', () => {
  const locales = { en, ru, uk };
  const translate = (language: keyof typeof locales) =>
    ((key: string, { path: file }: { path: string }) => {
      const [group, name] = key.split('.') as ['errors', keyof typeof en.errors];

      return locales[language][group][name].replace('{{path}}', file);
    }) as unknown as TFunction;
  // Literal beginnings, by hand from the locales of the commit before the ticket
  const COULD_NOT_WRITE = {
    en: 'Check that the folder is writable and try again. File: ',
    ru: 'Проверьте, что папка доступна для записи, и попробуйте ещё раз. Файл: ',
    uk: 'Перевірте, що тека доступна для запису, і спробуйте ще раз. Файл: ',
  };
  const WRITTEN = {
    en: 'The changes to the diagram were written to its own file, but project.json cannot be read',
    ru: 'Изменения схемы записаны в её файл, но project.json не читается',
    uk: 'Зміни схеми записано в її файл, але project.json не читається',
  };
  const failure = (world: World) => {
    const error = world.open().persistence.lastError;

    if (!(error instanceof ProjectOpError)) {
      return expect.fail('no project error');
    }

    expect(error.projectError.isSchemaWritten).toBe(true);

    return error.projectError;
  };

  it.each(['en', 'ru', 'uk'] as const)('%s', async (language) => {
    const { world, disk } = await failedAtLastStamp((world) => renameNode(world));

    expect(projectErrorText(translate(language), failure(world), 'write')).toBe(
      `${COULD_NOT_WRITE[language]}${world.manifestAbsolutePath}`,
    );
    disk.failing.clear();
    await fs.writeFile(world.manifestAbsolutePath, '{');
    await save(world);
    const said = projectErrorText(translate(language), failure(world), 'write');

    expect(said.startsWith(WRITTEN[language])).toBe(true);
    expect(said.endsWith(world.manifestAbsolutePath)).toBe(true);
  });
});
