// SSD-828 (part B of SSD-801): the schema file is written and the stamp of `project.json` after it is not. The schema
// stays unsaved until what is on the screen is on disk, so an undone change is never left there under "Saved", and
// "Don't save" is there exactly while the two files agree. The production wiring over real files (./support.ts); each
// case names its scenario S-n of the ticket. Expectations come from the scenarios and FR-1…FR-4, FR-10, and the
// direction oracle from FR-138, never from the code under test. S-25 is in ./journal.test.ts.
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
import {
  at,
  bytes,
  calm,
  closeWindow,
  countQuestions,
  direction,
  diskOf,
  go,
  half,
  leaveQ,
  ok,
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

// Literal, from the ticket (S-3), not from the constants of the code.
const AUTOSAVE_DELAY_MS = 1000;

const STRAIGHT = { from: 'orders', dir: 'forward', agree: true };
const REVERSED = { from: 'billing', dir: 'backward', agree: true };
/** The contracts are straight again on disk and the edge is not. */
const HALF = { from: 'billing', dir: 'forward', agree: false };

function editor(world: World) {
  return world.open().store.getState();
}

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
  return JSON.parse(await fs.readFile(world.sAbs, 'utf8')) as SchemaFile;
}

async function contractsOnDisk(world: World) {
  return JSON.parse(await fs.readFile(world.cAbs, 'utf8')) as ContractsFile;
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
  expect(editor(world).dispatch({ type: 'updateNode', id: 'orders', patch: { name } })).toEqual({
    ok: true,
  });
}

function moveNode(world: World) {
  expect(
    editor(world).dispatch({
      type: 'moveNodes',
      moves: [{ id: 'orders', x: 996, y: 996 }],
    } as never),
  ).toMatchObject({ ok: true });
}

function editContract(world: World, value = 'Edited title') {
  expect(
    editor(world).dispatch({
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

function pass(ms: number) {
  return vi.advanceTimersByTimeAsync(ms);
}

afterEach(() => vi.useRealTimers());

/** An edit is saved, and the write fails at the last stamp; then the disk works again. */
async function failedAtLastStamp(
  edit: (world: World) => void = reverse,
  options: WorldOptions = {},
) {
  const world = await createWorld({ other: true, ...options });
  const disk = diskOf(world);

  edit(world);
  disk.failing.add('S-stamp');
  await save(world);
  expect(status(world)).toBe('error');
  disk.failing.clear();
  disk.written.length = 0;

  return { w: world, disk };
}

/** Fails the next write at `point`, once: a creation that follows writes `project.json` too. */
function failOnce(world: World, disk: ReturnType<typeof diskOf>, point: Point) {
  disk.failing.add(point);
  const { failWrite } = world.a;

  world.a.failWrite = (filePath) => {
    if (!failWrite!(filePath)) {
      return false;
    }

    disk.failing.clear();

    return true;
  };
}

describe('S-1: a reversal undone after the last stamp failed goes off the disk in both files', () => {
  it('nothing says "saved" before it, and one more "Save" writes nothing', async () => {
    const { w, disk } = await failedAtLastStamp();

    expect(await direction(w)).toEqual(REVERSED);

    editor(w).undo();
    expect(status(w)).toBe('error');
    expect(unsaved(w)).toBe(true);
    const closing = closeWindow(w);

    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    closing.guard.answer('cancel');
    await closing.done;
    expect(closing.closed()).toBe(false);

    await save(w);
    expect(await direction(w)).toEqual(STRAIGHT);
    expect(status(w)).toBe('saved');
    expect(unsaved(w)).toBe(false);

    const again = ok(await openProject(w.a, w.dir));
    const schema = ok(await loadSchema(w.a, again, w.id));

    expect(schema.edges.find((edge) => edge.id === 'in')!.from.node).toBe('orders');
    const contracts = await loadContracts({ adapter: w.a, project: again }, w.id);

    expect(JSON.stringify(contracts)).toContain('"direction":"forward"');
    expect(JSON.stringify(contracts)).not.toContain('"direction":"backward"');

    disk.written.length = 0;
    await save(w);
    expect(disk.written).toEqual([]);
  });
});

describe('S-2: the next save writes exactly what the disk does not have', () => {
  const CONTRACTS_FIRST = ['contracts', 'project.json', 'schema', 'project.json'];
  const SCHEMA_ONLY = ['schema', 'project.json'];

  it.each<
    [string, (world: World) => void, string[], typeof STRAIGHT, { name?: string; title?: string }]
  >([
    ['nothing', () => {}, SCHEMA_ONLY, REVERSED, {}],
    ['undone', (world) => editor(world).undo(), CONTRACTS_FIRST, STRAIGHT, {}],
    [
      'undone and redone',
      (world) => {
        editor(world).undo();
        editor(world).redo();
      },
      SCHEMA_ONLY,
      REVERSED,
      {},
    ],
    ['a node renamed', (world) => renameNode(world), SCHEMA_ONLY, REVERSED, { name: 'Renamed' }],
    [
      'a contract edited',
      (world) => editContract(world),
      ['schema', 'project.json', 'contracts', 'project.json'],
      REVERSED,
      { title: 'Edited title' },
    ],
    [
      'undone and a node renamed',
      (world) => {
        editor(world).undo();
        renameNode(world);
      },
      CONTRACTS_FIRST,
      STRAIGHT,
      { name: 'Renamed' },
    ],
  ])('%s', async (_what, act, writes, pair, marks) => {
    const { w, disk } = await failedAtLastStamp();
    const was = { name: await nameOnDisk(w), title: await titleOnDisk(w) };

    act(w);
    await save(w);
    expect(inOrder(disk.written)).toEqual(writes);
    expect(await direction(w)).toEqual(pair);
    expect({ name: await nameOnDisk(w), title: await titleOnDisk(w) }).toEqual({
      ...was,
      ...marks,
    });
    expect(status(w)).toBe('saved');
    expect(unsaved(w)).toBe(false);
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
    const run = () => (autosave ? pass(AUTOSAVE_DELAY_MS) : void save(world));

    disk.failing.add('S-stamp');
    edit(world);
    await run();
    await untilReal(() => expect(status(world)).toBe('error'));
    expect((await bytes(world)).s).not.toBe(before.s);
    disk.failing.clear();

    // what lies in the file at every moment the status turns
    const seen: [string, boolean][] = [];

    world
      .open()
      .persistence.subscribe(() =>
        seen.push([status(world), readFileSync(world.sAbs, 'utf8') === before.s]),
      );
    editor(world).undo();
    expect(status(world)).toBe('error');

    if (autosave) {
      await pass(AUTOSAVE_DELAY_MS - 1);
      await calm();
      expect(status(world)).toBe('error');
      await pass(1);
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
    ['the reversal undone', (world) => editor(world).undo(), ['straight', 'straight']],
    ['a second edge reversed', (world) => reverse(world, 'elsewhere'), ['reversed', 'reversed']],
  ])('%s during the write of the schema', async (_what, meanwhile, end) => {
    const world = await createWorld();
    /** The two halves of one edge, against the files before the test. */
    const was = { s: await schemaOnDisk(world), c: await contractsOnDisk(world) };
    const sides = async (id: string) => {
      const now = { s: await schemaOnDisk(world), c: await contractsOnDisk(world) };
      const flipped = [
        now.s.edges.find((edge) => edge.id === id)!.from.node !==
          was.s.edges.find((edge) => edge.id === id)!.from.node,
        JSON.stringify(now.c.edges[id]) !== JSON.stringify(was.c.edges[id]),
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

    world.a.beforeRead = async (filePath) => {
      if (filePath === world.mAbs && ++reads === 2) {
        await act();
      }
    };
  };

  const rows: [string, (world: World) => Promise<void> | void, boolean, string][] = [
    [
      'project.json is of a newer version before the write',
      (world) => fs.writeFile(world.mAbs, NEWER),
      false,
      'manifest_unreadable',
    ],
    [
      'the schema file cannot be written',
      (world) => {
        world.a.failWrite = (filePath) => filePath === world.sAbs;
      },
      false,
      'io',
    ],
    [
      'the schema file cannot be read before the write',
      (world) => {
        const { readBytes } = world.a;

        world.a.readBytes = (filePath) =>
          filePath === world.sAbs
            ? Promise.reject(new StorageError('io', `io: ${filePath}`, { path: filePath }))
            : readBytes.call(world.a, filePath);
      },
      false,
      'io',
    ],
    [
      'project.json is damaged before the write',
      (world) => fs.writeFile(world.mAbs, '{'),
      true,
      'manifest_unreadable',
    ],
    [
      'project.json turns into a newer version after the schema file',
      (world) => beforeSecondRead(world, () => fs.writeFile(world.mAbs, NEWER)),
      true,
      'manifest_unreadable',
    ],
    [
      'project.json cannot be read after the schema file',
      (world) => {
        let reads = 0;

        world.a.failRead = (filePath) => filePath === world.mAbs && ++reads === 2;
      },
      true,
      'manifest_unreadable',
    ],
    [
      'project.json cannot be written',
      (world) => {
        world.a.failWrite = (filePath) => filePath === world.mAbs;
      },
      true,
      'io',
    ],
  ];

  it.each(rows)('%s', async (_where, arrange, flag, code) => {
    const world = await createWorld();
    const project = ok(await openProject(world.a, world.dir));
    const schema = ok(await loadSchema(world.a, project, world.id));
    const before = (await bytes(world)).s;

    await arrange(world);
    const result = await saveSchema(
      { adapter: world.a, project },
      { ...schema, name: 'Edited' },
      at('2026-02-01T00:00:00.000Z'),
    );

    if (result.ok) {
      return expect.fail('the save went through');
    }

    expect(result.error.code).toBe(code);
    expect(result.error.isSchemaWritten).toBe(flag ? true : undefined);
    const after = (await bytes(world)).s;

    if (flag) {
      expect((JSON.parse(after) as SchemaFile).name).toBe('Edited');
    } else {
      expect(after).toBe(before);
    }
  });

  it('there is no such schema in the project', async () => {
    const world = await createWorld();
    const project = ok(await openProject(world.a, world.dir));
    const schema = ok(await loadSchema(world.a, project, world.id));
    const before = await bytes(world);
    const result = await saveSchema(
      { adapter: world.a, project },
      { ...schema, id: 'sch_none' },
      at('2026-02-01T00:00:00.000Z'),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'schema_not_found' } });
    expect(result).not.toHaveProperty('error.schemaWritten');
    expect(await bytes(world)).toEqual(before);
    expect(world.a.writes).toEqual([]);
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
    const good = await fs.readFile(world.mAbs, 'utf8');

    await fs.writeFile(world.mAbs, '{broken');
    held.release();
    await saving;
    expect(status(world)).toBe('error');
    expect(await direction(world)).toEqual(REVERSED);

    editor(world).undo();
    const before = await bytes(world);

    await save(world);
    expect(await bytes(world)).toEqual(before);
    expect(await fs.readFile(world.mAbs, 'utf8')).toBe('{broken');
    expect(await direction(world)).toEqual(REVERSED);
    expect(status(world)).toBe('error');

    await fs.writeFile(world.mAbs, good);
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
  ])('at %s', async (point, pair, offered) => {
    const { w, disk } = await failedAtLastStamp();

    editor(w).undo();
    disk.failing.add(point);
    await save(w);
    expect(await direction(w)).toEqual(pair);
    expect(status(w)).toBe('error');
    w.session.leave();
    expect(leaveQ(w)).not.toBeNull();
    expect(leaveQ(w)!.hasHalfSavedLink !== true).toBe(offered);

    disk.failing.clear();
    w.session.answerLeave('save');
    await untilReal(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
    expect(await direction(w)).toEqual(STRAIGHT);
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
    editor(world).replaceSchema({ ...editor(world).schema, name: 'Another one' });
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

describe('S-9: "Don\'t save" with both files written and the last stamp not (G-4)', () => {
  const undo = (world: World) => editor(world).undo();

  it.each<[string, string, Way | 'window', (world: World) => void, (world: World) => void]>([
    ['reversed', 'undone', 'leave', reverse, undo],
    ['reversed', 'undone', 'select', reverse, undo],
    ['reversed', 'left as it is', 'create', reverse, () => {}],
    ['reversed', 'undone', 'window', reverse, undo],
    ['a node renamed', 'undone', 'leave', (world) => renameNode(world), undo],
  ])('%s, %s, %s', async (what, _then, way, edit, then) => {
    const { w, disk } = await failedAtLastStamp(edit);

    then(w);
    const before = await bytes(w);

    if (way === 'window') {
      const closing = closeWindow(w);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      expect(closing.guard.getState().hasHalfSavedLink).toBeUndefined();
      closing.guard.answer('discard');
      await closing.done;
      expect(closing.closed()).toBe(true);
    } else {
      go(w, way);
      expect(leaveQ(w)).toEqual({ name: 'Orders', error: null });
      w.session.answerLeave('discard');
      await untilReal(() => expect(timesDone(w, way)).toBe(1));
    }

    await calm();
    expect(await bytes(w)).toEqual(before);

    if (what === 'reversed') {
      expect(await direction(w)).toEqual(REVERSED);
    } else {
      expect(await nameOnDisk(w)).toBe('Renamed');
    }

    // the files of the schema that was left; a creation writes the file of the new one and project.json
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
      await pass(AUTOSAVE_DELAY_MS);
      await untilReal(() => expect(status(world)).toBe('error'));
      editor(world).undo();
      let closing: ReturnType<typeof closeWindow> | null = null;

      if (way === 'leave') {
        world.session.leave();
        await untilReal(() => expect(leaveQ(world)).not.toBeNull());
        // the quiet save wrote the straight pair and failed at the last stamp again
        expect(leaveQ(world)!.hasHalfSavedLink).toBeUndefined();
        expect(fileOf(world, leaveQ(world)!.error)).toBe('project.json');
      } else {
        closing = closeWindow(world);
        await untilReal(() => expect(closing!.kinds).toEqual(['unsaved']));
        expect(closing.guard.getState().hasHalfSavedLink).toBeUndefined();
      }

      await calm();
      expect(await direction(world)).toEqual(STRAIGHT);
      const before = [...world.a.writes];

      if (closing === null) {
        world.session.answerLeave('discard');
        await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
      } else {
        closing.guard.answer('discard');
        await untilReal(() => expect(closing!.closed()).toBe(true));
      }

      disk.failing.clear();
      await pass(AUTOSAVE_DELAY_MS * 5);
      await calm();
      expect(world.a.writes).toEqual(before);
      expect(await direction(world)).toEqual(STRAIGHT);
    },
  );
});

describe('S-11: the awaited save fails at the last stamp', () => {
  it.each(WAYS)('one question with its reason and with "Don\'t save": %s', async (way) => {
    const world = await createWorld({ other: true });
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
    await untilReal(() => expect(leaveQ(world)).not.toBeNull());
    await calm();
    expect(timesDone(world, way)).toBe(0);
    expect(questions.asked).toBe(1);
    expect(fileOf(world, leaveQ(world)!.error)).toBe('project.json');
    expect(leaveQ(world)!.hasHalfSavedLink).toBeUndefined();
    expect(await direction(world)).toEqual(REVERSED);

    world.session.answerLeave('cancel');
    await calm();
    expect(leaveQ(world)).toBeNull();
    expect(world.session.getSnapshot().isBusy).toBe(false);
    expect(timesDone(world, way)).toBe(0);
    expect(editor(world).schema.edges.find((edge) => edge.id === 'in')!.from.node).toBe('billing');
    renameNode(world, 'After cancel');
    expect(editor(world).schema.nodes.find((node) => node.id === 'orders')!.name).toBe(
      'After cancel',
    );
  });
});

describe('S-15: "Don\'t save" while the save made under the question is held, and it fails at the last stamp', () => {
  it.each(WAYS)('the way out is taken after it: %s', async (way) => {
    const world = await createWorld({ other: true });
    const disk = diskOf(world);

    reverse(world);
    go(world, way);
    expect(leaveQ(world)).toEqual({ name: 'Orders', error: null });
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
    expect(world.a.writes.filter((write) => write.startsWith('FAIL'))).toEqual([
      `FAIL ${world.mAbs}`,
    ]);
    expect(await direction(world)).toEqual(REVERSED);
    // written once each: nothing of the schema that was left goes to the disk after the failure
    expect(disk.written.filter((point) => point === 'S' || point === 'C')).toEqual(['C', 'S']);
  });
});

describe('S-21: project.json is never written again (G-20)', () => {
  it('the reversal put back and "Save" make "Don\'t save" possible', async () => {
    const { w } = await failedAtLastStamp();

    editor(w).undo();
    w.a.beforeWrite = null;
    w.a.afterWrite = null;
    w.a.failWrite = (filePath) => filePath === w.mAbs;
    await save(w);
    expect(await direction(w)).toEqual(HALF);
    w.session.leave();
    expect(leaveQ(w)).toEqual({ name: 'Orders', error: null, hasHalfSavedLink: true });

    for (let i = 0; i < 3; i += 1) {
      w.session.answerLeave('save');
      expect(leaveQ(w)).toBeNull();
      await untilReal(() => expect(leaveQ(w)).not.toBeNull());
      expect(leaveQ(w)!.hasHalfSavedLink).toBe(true);
      expect(fileOf(w, leaveQ(w)!.error)).toBe('project.json');
      expect(w.onLeave).not.toHaveBeenCalled();
    }

    w.session.answerLeave('cancel');
    await calm();
    editor(w).redo();
    await save(w);
    w.session.leave();
    expect(leaveQ(w)).toEqual({ name: 'Orders', error: null });
    w.session.answerLeave('discard');
    await untilReal(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
    expect(await direction(w)).toEqual(REVERSED);
  });
});

describe('the window closes after the last stamp failed and the reversal was undone', () => {
  it.each<[Point, typeof STRAIGHT]>([
    ['S', HALF],
    ['S-stamp', STRAIGHT],
  ])(
    '"Save" fails at %s: asked again with the reason, then "Save" closes it',
    async (point, pair) => {
      const { w, disk } = await failedAtLastStamp();

      editor(w).undo();
      const drafts: string[] = [];

      w.session.unsavedWork.setDraftFlusher((request) => drafts.push(request));
      disk.failing.add(point);
      const closing = closeWindow(w);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      expect(closing.guard.getState()).toEqual({ open: true, isBusy: false, error: null });
      // `isBusy` lasts one write: every change is taken from the subscription, a poll can come too late
      const busy: boolean[] = [];
      const unwatch = closing.guard.subscribe(() => {
        const now = closing.guard.getState().isBusy;

        if (busy.at(-1) !== now) {
          busy.push(now);
        }
      });

      closing.guard.answer('save');
      await untilReal(() => expect(busy).toEqual([true, false]));
      unwatch();
      const asked = closing.guard.getState();

      expect(asked.isBusy).toBe(false);
      expect(asked.open).toBe(true);
      expect(fileOf(w, asked.error)).toBe(
        point === 'S' ? path.relative(w.dir, w.sAbs) : 'project.json',
      );
      expect(asked.hasHalfSavedLink === true).toBe(!pair.agree);
      expect(await direction(w)).toEqual(pair);
      expect(drafts).toContain('hold');
      expect(drafts).not.toContain('release');

      disk.failing.clear();
      closing.guard.answer('save');
      await closing.done;
      expect(closing.closed()).toBe(true);
      expect(drafts).not.toContain('release');
      expect(await direction(w)).toEqual(STRAIGHT);
      expect(status(w)).toBe('saved');
      // the window goes: no edit comes after its last write
      reverse(w);
      expect(editor(w).schema.edges.find((edge) => edge.id === 'in')!.from.node).toBe('orders');
    },
  );

  it('"Cancel" keeps the schema unsaved and lets the drafts go', async () => {
    const { w } = await failedAtLastStamp();

    editor(w).undo();
    const drafts: string[] = [];

    w.session.unsavedWork.setDraftFlusher((request) => drafts.push(request));
    const closing = closeWindow(w);

    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    closing.guard.answer('cancel');
    await closing.done;
    expect(closing.closed()).toBe(false);
    expect(drafts.at(-1)).toBe('release');
    expect(unsaved(w)).toBe(true);
    renameNode(w, 'Still open');
    expect(editor(w).schema.nodes.find((node) => node.id === 'orders')!.name).toBe('Still open');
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
        await pass(1000);
        await untilReal(() => expect(status(world)).not.toBe('saving'));
      }

      return [...disk.written];
    };

    renameNode(world);
    expect(await minute()).toEqual(['S']);
    expect(statuses).toEqual(['dirty', 'saving', 'error']);
    statuses.length = 0;
    editor(world).undo();
    expect(await minute()).toEqual(['S']);
    expect(await minute()).toEqual([]);
    // the undo does not take the error away: it turns only with the write itself
    expect(statuses).toEqual(['saving', 'error']);
  });
});

describe('what else changes the files of the schema after the last stamp failed', () => {
  it('the schema is renamed in the same session: the undone edit goes off the disk, the new name stays', async () => {
    const { w } = await failedAtLastStamp((x) => renameNode(x, 'Undone'));

    editor(w).undo();
    expect(await w.session.rename(w.id, 'New title')).toEqual({ ok: true });
    expect(await nameOnDisk(w)).toBe('Undone');
    expect(unsaved(w)).toBe(true);
    await save(w);
    expect(status(w)).toBe('saved');
    expect(await nameOnDisk(w)).toBe('orders');
    expect((await schemaOnDisk(w)).name).toBe('New title');
  });

  it('the file now holds another schema: it is not written over, and the schema stays unsaved after the undo', async () => {
    const { w, disk } = await failedAtLastStamp((x) => renameNode(x));
    const foreign = JSON.stringify({ ...(await schemaOnDisk(w)), id: 'sch_foreign' });

    await fs.writeFile(w.sAbs, foreign);
    editor(w).undo();
    await save(w);
    expect(await fs.readFile(w.sAbs, 'utf8')).toBe(foreign);
    expect(disk.written).toEqual([]);
    expect(status(w)).toBe('error');
    expect(unsaved(w)).toBe(true);
  });

  it('the entry is gone and its path is given away: the repeat takes the free name written before', async () => {
    const world = await createWorld();
    const raw = JSON.parse(await fs.readFile(world.mAbs, 'utf8')) as { schemas: { id: string }[] };
    const other = { ...raw.schemas.find((schema) => schema.id === world.id)!, id: 'sch_other' };

    await fs.writeFile(world.mAbs, JSON.stringify({ ...raw, schemas: [other] }));
    const theirs = JSON.stringify({ ...(await schemaOnDisk(world)), id: 'sch_other' });

    await fs.writeFile(world.sAbs, theirs);
    const folder = path.dirname(world.sAbs);
    const schemas = async () =>
      (await fs.readdir(folder)).filter((name) => !/\.(contracts|bak)\.json$/.test(name)).sort();
    const free = path.basename(world.sAbs).replace(/\.json$/, '-2.json');
    const freeName = async () =>
      (JSON.parse(await fs.readFile(path.join(folder, free), 'utf8')) as SchemaFile).nodes.find(
        (node) => node.id === 'orders',
      )!.name;

    world.a.failWrite = (filePath) => filePath === world.mAbs;
    renameNode(world);
    await save(world);
    expect(status(world)).toBe('error');
    expect(await schemas()).toEqual([path.basename(world.sAbs), free].sort());
    expect(await freeName()).toBe('Renamed');
    editor(world).undo();
    expect(unsaved(world)).toBe(true);
    await save(world);
    expect(await schemas()).toEqual([path.basename(world.sAbs), free].sort());

    world.a.failWrite = null;
    await save(world);
    expect(status(world)).toBe('saved');
    expect(await schemas()).toEqual([path.basename(world.sAbs), free].sort());
    expect(await freeName()).toBe('orders');
    expect(await fs.readFile(world.sAbs, 'utf8')).toBe(theirs);
    const entries = (
      JSON.parse(await fs.readFile(world.mAbs, 'utf8')) as {
        schemas: { id: string; file: string }[];
      }
    ).schemas;

    expect(entries.find((entry) => entry.id === world.id)?.file).toBe(`schemas/${free}`);
  });
});

describe('the first pass wrote the schema file and the repeat fails, whatever project.json names by then (AC-22)', () => {
  type Entry = { id: string; file: string };
  const entries = async (world: World, change: (all: Entry[]) => Entry[]) => {
    const raw = JSON.parse(await fs.readFile(world.mAbs, 'utf8')) as { schemas: Entry[] };

    await fs.writeFile(world.mAbs, JSON.stringify({ ...raw, schemas: change(raw.schemas) }));
  };

  const inSchemas = (world: World, name: string) => path.join(path.dirname(world.sAbs), name);
  const goesTo = (world: World, name: string) =>
    entries(world, (all) =>
      all.map((entry) => (entry.id === world.id ? { ...entry, file: `schemas/${name}` } : entry)),
    );
  /** Another program moves the files, with what was just written, and names the new place in project.json. */
  const move = async (world: World) => {
    await fs.rename(world.sAbs, inSchemas(world, 'moved.json'));
    await fs.rename(world.cAbs, inSchemas(world, 'moved.contracts.json'));
    await goesTo(world, 'moved.json');
  };

  /** Runs the acts right before the readings of project.json with these numbers (2: after the first write). */
  const atReads = (world: World, acts: Record<number, () => Promise<void>>) => {
    let reads = 0;

    world.a.beforeRead = async (filePath) => {
      if (filePath === world.mAbs) {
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
        world.a.failWrite = (filePath) => filePath === inSchemas(world, 'moved.json');

        return () => {
          world.a.failWrite = null;
        };
      },
    ],
    [
      'the file it was moved to cannot be read',
      async (world) => {
        atReads(world, { 2: () => move(world) });
        const { readBytes } = world.a;

        world.a.readBytes = (filePath) =>
          filePath === inSchemas(world, 'moved.json')
            ? Promise.reject(new StorageError('io', `io: ${filePath}`, { path: filePath }))
            : readBytes.call(world.a, filePath);

        return () => {
          world.a.readBytes = readBytes;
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
            good = await fs.readFile(world.mAbs, 'utf8');
            await fs.writeFile(world.mAbs, JSON.stringify({ formatVersion: 99, schemas: [] }));
          },
        });

        return () => fs.writeFile(world.mAbs, good);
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
        const free = world.sAbs.replace(/\.json$/, '-2.json');

        atReads(world, {
          2: () =>
            entries(world, (all) =>
              all.map((entry) => (entry.id === world.id ? { ...entry, id: 'sch_other' } : entry)),
            ),
        });
        world.a.failWrite = (filePath) => filePath === free;

        return () => {
          world.a.failWrite = null;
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

    editor(world).undo();
    expect(status(world)).toBe('error');
    expect(unsaved(world)).toBe(true);

    world.a.beforeRead = null;
    await putRight();
    await save(world);
    expect(status(world)).toBe('saved');
    expect(unsaved(world)).toBe(false);
    const raw = JSON.parse(await fs.readFile(world.mAbs, 'utf8')) as { schemas: Entry[] };
    const file = raw.schemas.find((entry) => entry.id === world.id)!.file;
    const named = JSON.parse(await fs.readFile(path.join(world.dir, file), 'utf8')) as SchemaFile;

    expect(named.nodes.find((node) => node.id === 'orders')!.name).toBe('orders');
    world.a.writes.length = 0;
    await save(world);
    expect(world.a.writes).toEqual([]);
  });

  it('autosave tries once for an edit and once for its undo while the file cannot be written', async () => {
    const world = await createWorld({ autosave: true });

    await rows[0]![1](world);
    fakeClock();
    const minute = async () => {
      world.a.writes.length = 0;

      for (let index = 0; index < 60; index += 1) {
        await pass(1000);
        await untilReal(() => expect(status(world)).not.toBe('saving'));
      }

      return world.a.writes.map((write) => write.replace(/[^ ]*\//, ''));
    };

    renameNode(world);
    expect(await minute()).toEqual([path.basename(world.sAbs), 'FAIL moved.json']);
    editor(world).undo();
    expect(await minute()).toEqual(['FAIL moved.json']);
    expect(await minute()).toEqual([]);
    expect(status(world)).toBe('error');
  });
});

describe('the pair is moved between the contracts and the schema of a reversal (AC-23)', () => {
  /** The reversal is held at the schema, the contracts are written; another program moves both files. */
  async function movedBetween(how: string, options: WorldOptions = {}) {
    const world = await createWorld(options);
    const to = path.join(path.dirname(world.sAbs), 'moved.json');
    const toC = to.replace(/\.json$/, '.contracts.json');
    const disk = diskOf(world);
    const held = disk.hold('S');

    reverse(world);
    const saving = save(world);

    await held.reached;
    await fs.rename(world.sAbs, to);
    await fs.rename(world.cAbs, toC);
    const raw = JSON.parse(await fs.readFile(world.mAbs, 'utf8')) as {
      schemas: { id: string; file: string }[];
    };
    const schemas = raw.schemas.map((schema) =>
      schema.id === world.id ? { ...schema, file: 'schemas/moved.json' } : schema,
    );

    await fs.writeFile(world.mAbs, JSON.stringify({ ...raw, schemas }));
    const { failWrite } = world.a;
    const { readBytes } = world.a;

    if (how === 'written') {
      world.a.failWrite = (filePath) => filePath === to;
    } else {
      world.a.readBytes = (filePath) =>
        filePath === to
          ? Promise.reject(new StorageError('io', `io: ${filePath}`, { path: filePath }))
          : readBytes.call(world.a, filePath);
    }

    return {
      w: world,
      held,
      saving,
      /** The files project.json names now. */
      pair: () => direction({ ...world, sAbs: to, cAbs: toC }),
      putRight: () => {
        world.a.failWrite = failWrite;
        world.a.readBytes = readBytes;
      },
    };
  }

  it.each(['written', 'read'])(
    'the new file cannot be %s: no "Don\'t save" over the half, the next save brings the pair together',
    async (how) => {
      const { w, held, saving, pair, putRight } = await movedBetween(how);

      held.release();
      await saving;
      const halfway = { from: 'orders', dir: 'backward', agree: false };

      expect(status(w)).toBe('error');
      expect(await pair()).toEqual(halfway);

      w.session.leave();
      expect(leaveQ(w)).toEqual({ name: 'Orders', error: null, hasHalfSavedLink: true });
      w.session.answerLeave('discard');
      await calm();
      expect(w.onLeave).not.toHaveBeenCalled();
      w.session.answerLeave('cancel');
      await calm();
      const closing = closeWindow(w);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      expect(closing.guard.getState().hasHalfSavedLink).toBe(true);
      closing.guard.answer('discard');
      await calm();
      expect(closing.decided()).toBe(false);
      closing.guard.answer('cancel');
      await closing.done;
      expect(await pair()).toEqual(halfway);

      putRight();
      editor(w).undo();
      expect(status(w)).toBe('error');
      expect(unsaved(w)).toBe(true);
      await save(w);
      expect(status(w)).toBe('saved');
      expect(unsaved(w)).toBe(false);
      expect(await pair()).toEqual(STRAIGHT);

      renameNode(w, 'Given up');
      w.session.leave();
      expect(leaveQ(w)).toEqual({ name: 'Orders', error: null });
      w.session.answerLeave('discard');
      await untilReal(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
      expect(await pair()).toEqual(STRAIGHT);
    },
  );

  it('autosave writes the undone reversal by itself, once', async () => {
    const { w, held, saving, pair, putRight } = await movedBetween('written');

    held.release();
    await saving;
    fakeClock();
    w.settings.autosave = true;
    putRight();
    editor(w).undo();
    const seen: string[] = [];

    w.open().persistence.subscribe(() => seen.push(status(w)));
    w.a.writes.length = 0;
    await pass(AUTOSAVE_DELAY_MS);
    await untilReal(() => expect(status(w)).toBe('saved'));
    expect(await pair()).toEqual(STRAIGHT);
    expect(seen).toEqual(['saving', 'saved']);
    const names = () => w.a.writes.map((write) => path.basename(write));
    const once = ['moved.contracts.json', 'project.json', 'moved.json', 'project.json'];

    expect(names().filter((name) => once.includes(name))).toEqual(once);
    const { length } = w.a.writes;

    await pass(60_000);
    await calm();
    expect(w.a.writes).toHaveLength(length);
  });

  it('the schema was replaced in the editor meanwhile: the new one is not unsaved', async () => {
    const { w, held, saving } = await movedBetween('written');

    editor(w).replaceSchema({ ...editor(w).schema, name: 'Another one' });
    held.release();
    await saving;
    expect(half(w)).toBe(false);
    expect(unsaved(w)).toBe(false);
    expect(status(w)).toBe('saved');
    w.a.writes.length = 0;
    await save(w);
    expect(w.a.writes).toEqual([]);
  });
});

describe('the text of the error stays as it was (G-19)', () => {
  const locales = { en, ru, uk };
  const translate = (lang: keyof typeof locales) =>
    ((key: string, { path: file }: { path: string }) => {
      const [group, name] = key.split('.') as ['errors', keyof typeof en.errors];

      return locales[lang][group][name].replace('{{path}}', file);
    }) as unknown as TFunction;
  // literal beginnings, by hand from the locales of the commit before the ticket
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

  it.each(['en', 'ru', 'uk'] as const)('%s', async (lang) => {
    const { w, disk } = await failedAtLastStamp((x) => renameNode(x));

    expect(projectErrorText(translate(lang), failure(w), 'write')).toBe(
      `${COULD_NOT_WRITE[lang]}${w.mAbs}`,
    );
    disk.failing.clear();
    await fs.writeFile(w.mAbs, '{');
    await save(w);
    const said = projectErrorText(translate(lang), failure(w), 'write');

    expect(said.startsWith(WRITTEN[lang])).toBe(true);
    expect(said.endsWith(w.mAbs)).toBe(true);
  });
});
