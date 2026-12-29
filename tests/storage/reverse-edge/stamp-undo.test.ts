// SSD-828 (part B of SSD-801): the schema file is written and the stamp of `project.json` after it is not. The schema
// stays unsaved until what is on the screen is on disk, so an undone change is never left there under "Saved", and
// "Don't save" is there exactly while the two files agree. The production wiring over real files (./support.ts); each
// case names its scenario S-n of the ticket. Expectations come from the scenarios and FR-1…FR-4, FR-10, and the
// direction oracle from FR-138, never from the code under test. S-25 is in ./journal.test.ts.
import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import type { TFunction } from 'i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '../../../src/common/types/model/schema/schema';
import {
  ProjectOpError,
  projectErrorText,
} from '../../../src/features/app-context/project-error-text';
import en from '../../../src/i18n/locales/en.json';
import ru from '../../../src/i18n/locales/ru.json';
import uk from '../../../src/i18n/locales/uk.json';
import { StorageError } from '../../../src/storage/errors';
import { loadContracts, loadSchema, openProject, saveSchema } from '../../../src/storage/projects';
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
  world,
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

const editor = (w: World) => w.open().store.getState();
const status = (w: World) => w.open().persistence.status;
const unsaved = (w: World) => w.session.unsavedWork.hasUnsavedChanges();
/** The button "Save" and Ctrl+S, to the end of the write. */
const save = (w: World) => w.open().persistence.save();

const schemaOnDisk = async (w: World) =>
  JSON.parse(await fs.readFile(w.sAbs, 'utf8')) as SchemaFile;
const contractsOnDisk = async (w: World) =>
  JSON.parse(await fs.readFile(w.cAbs, 'utf8')) as ContractsFile;
const nameOnDisk = async (w: World) =>
  (await schemaOnDisk(w)).nodes.find((n) => n.id === 'orders')?.name;
const titleOnDisk = async (w: World) =>
  ((await contractsOnDisk(w)).edges.in as { id: string; title?: string }[]).find(
    (c) => c.id === 'b',
  )?.title;

const renameNode = (w: World, name = 'Renamed') =>
  expect(editor(w).dispatch({ type: 'updateNode', id: 'orders', patch: { name } })).toEqual({
    ok: true,
  });
const moveNode = (w: World) =>
  expect(
    editor(w).dispatch({ type: 'moveNodes', moves: [{ id: 'orders', x: 996, y: 996 }] } as never),
  ).toMatchObject({ ok: true });
const editContract = (w: World, value = 'Edited title') =>
  expect(
    editor(w).dispatch({
      type: 'setContractValue',
      edgeId: 'in',
      contractId: 'b',
      path: ['title'],
      value,
    } as never),
  ).toMatchObject({ ok: true });

const fileOf = (w: World, error: Error | null | undefined) =>
  error instanceof ProjectOpError ? path.relative(w.dir, error.projectError.path) : null;

const NAMES: Record<string, string> = {
  C: 'contracts',
  'C-stamp': 'project.json',
  S: 'schema',
  'S-stamp': 'project.json',
};
const inOrder = (written: string[]) => written.map((point) => NAMES[point] ?? point);

/** Only the timers of the app are fake: the files are real and need the real clock. */
const fakeClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

afterEach(() => vi.useRealTimers());

/** An edit is saved, and the write fails at the last stamp; then the disk works again. */
async function failedAtLastStamp(edit: (w: World) => void = reverse, o: WorldOptions = {}) {
  const w = await world({ other: true, ...o });
  const disk = diskOf(w);

  edit(w);
  disk.failing.add('S-stamp');
  await save(w);
  expect(status(w)).toBe('error');
  disk.failing.clear();
  disk.written.length = 0;

  return { w, disk };
}

/** Fails the next write at `point`, once: a creation that follows writes `project.json` too. */
const failOnce = (w: World, disk: ReturnType<typeof diskOf>, point: Point) => {
  disk.failing.add(point);
  const { failWrite } = w.a;

  w.a.failWrite = (p) => {
    if (!failWrite!(p)) {
      return false;
    }

    disk.failing.clear();

    return true;
  };
};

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

    expect(schema.edges.find((e) => e.id === 'in')!.from.node).toBe('orders');
    const contracts = await loadContracts(w.a, again, w.id);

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
    [string, (w: World) => void, string[], typeof STRAIGHT, { name?: string; title?: string }]
  >([
    ['nothing', () => {}, SCHEMA_ONLY, REVERSED, {}],
    ['undone', (w) => editor(w).undo(), CONTRACTS_FIRST, STRAIGHT, {}],
    [
      'undone and redone',
      (w) => {
        editor(w).undo();
        editor(w).redo();
      },
      SCHEMA_ONLY,
      REVERSED,
      {},
    ],
    ['a node renamed', (w) => renameNode(w), SCHEMA_ONLY, REVERSED, { name: 'Renamed' }],
    [
      'a contract edited',
      (w) => editContract(w),
      ['schema', 'project.json', 'contracts', 'project.json'],
      REVERSED,
      { title: 'Edited title' },
    ],
    [
      'undone and a node renamed',
      (w) => {
        editor(w).undo();
        renameNode(w);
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
  it.each<[string, boolean, (w: World) => void]>([
    ['a node renamed', false, (w) => renameNode(w)],
    ['a node moved', true, moveNode],
    ['a reversal', true, reverse],
  ])('%s, autosave %s', async (_what, autosave, edit) => {
    const w = await world({ autosave });
    const before = await bytes(w);

    fakeClock();
    const disk = diskOf(w);
    const run = () => (autosave ? pass(AUTOSAVE_DELAY_MS) : void save(w));

    disk.failing.add('S-stamp');
    edit(w);
    await run();
    await untilReal(() => expect(status(w)).toBe('error'));
    expect((await bytes(w)).s).not.toBe(before.s);
    disk.failing.clear();

    // what lies in the file at every moment the status turns
    const seen: [string, boolean][] = [];

    w.open().persistence.subscribe(() =>
      seen.push([status(w), readFileSync(w.sAbs, 'utf8') === before.s]),
    );
    editor(w).undo();
    expect(status(w)).toBe('error');

    if (autosave) {
      await pass(AUTOSAVE_DELAY_MS - 1);
      await calm();
      expect(status(w)).toBe('error');
      await pass(1);
    } else {
      await run();
    }

    await untilReal(() => expect(status(w)).toBe('saved'));
    expect(seen).toEqual([
      ['saving', false],
      ['saved', true],
    ]);
    expect(await bytes(w)).toEqual(before);
  });
});

describe('S-4: the disk holds what went to the write, not what the editor has when it fails', () => {
  it.each<[string, (w: World) => void, [string, string]]>([
    ['the reversal undone', (w) => editor(w).undo(), ['straight', 'straight']],
    ['a second edge reversed', (w) => reverse(w, 'elsewhere'), ['reversed', 'reversed']],
  ])('%s during the write of the schema', async (_what, meanwhile, end) => {
    const w = await world();
    /** The two halves of one edge, against the files before the test. */
    const was = { s: await schemaOnDisk(w), c: await contractsOnDisk(w) };
    const sides = async (id: string) => {
      const now = { s: await schemaOnDisk(w), c: await contractsOnDisk(w) };
      const flipped = [
        now.s.edges.find((e) => e.id === id)!.from.node !==
          was.s.edges.find((e) => e.id === id)!.from.node,
        JSON.stringify(now.c.edges[id]) !== JSON.stringify(was.c.edges[id]),
      ];

      if (flipped[0] !== flipped[1]) {
        return 'half';
      }

      return flipped[0] ? 'reversed' : 'straight';
    };

    const disk = diskOf(w);
    const held = disk.hold('S');

    reverse(w);
    const saving = save(w);

    await held.reached;
    meanwhile(w);
    disk.failing.add('S-stamp');
    held.release();
    await saving;
    expect(await sides('in')).toBe('reversed');
    expect(await sides('elsewhere')).toBe('straight');
    expect(half(w)).toBe(false);
    expect(unsaved(w)).toBe(true);
    expect(status(w)).toBe('error');

    disk.failing.clear();
    await save(w);
    expect(status(w)).toBe('saved');
    expect([await sides('in'), await sides('elsewhere')]).toEqual([
      end[0],
      end[0] === 'straight' ? 'straight' : end[1],
    ]);
  });
});

describe('S-5: "the schema file is written" says what is on disk', () => {
  const NEWER = JSON.stringify({ formatVersion: 99, schemas: [] });
  /** Runs `act` right before the second reading of project.json: the one after the schema file. */
  const beforeSecondRead = (w: World, act: () => Promise<void>) => {
    let reads = 0;

    w.a.beforeRead = async (p) => {
      if (p === w.mAbs && ++reads === 2) {
        await act();
      }
    };
  };

  const rows: [string, (w: World) => Promise<void> | void, boolean, string][] = [
    [
      'project.json is of a newer version before the write',
      (w) => fs.writeFile(w.mAbs, NEWER),
      false,
      'manifest_unreadable',
    ],
    [
      'the schema file cannot be written',
      (w) => {
        w.a.failWrite = (p) => p === w.sAbs;
      },
      false,
      'io',
    ],
    [
      'the schema file cannot be read before the write',
      (w) => {
        const { readBytes } = w.a;

        w.a.readBytes = (p) =>
          p === w.sAbs
            ? Promise.reject(new StorageError('io', `io: ${p}`, { path: p }))
            : readBytes.call(w.a, p);
      },
      false,
      'io',
    ],
    [
      'project.json is damaged before the write',
      (w) => fs.writeFile(w.mAbs, '{'),
      true,
      'manifest_unreadable',
    ],
    [
      'project.json turns into a newer version after the schema file',
      (w) => beforeSecondRead(w, () => fs.writeFile(w.mAbs, NEWER)),
      true,
      'manifest_unreadable',
    ],
    [
      'project.json cannot be read after the schema file',
      (w) => {
        let reads = 0;

        w.a.failRead = (p) => p === w.mAbs && ++reads === 2;
      },
      true,
      'manifest_unreadable',
    ],
    [
      'project.json cannot be written',
      (w) => {
        w.a.failWrite = (p) => p === w.mAbs;
      },
      true,
      'io',
    ],
  ];

  it.each(rows)('%s', async (_where, arrange, flag, code) => {
    const w = await world();
    const project = ok(await openProject(w.a, w.dir));
    const schema = ok(await loadSchema(w.a, project, w.id));
    const before = (await bytes(w)).s;

    await arrange(w);
    const result = await saveSchema(
      w.a,
      project,
      { ...schema, name: 'Edited' },
      at('2026-02-01T00:00:00.000Z'),
    );

    if (result.ok) {
      return expect.fail('the save went through');
    }

    expect(result.error.code).toBe(code);
    expect(result.error.schemaWritten).toBe(flag ? true : undefined);
    const after = (await bytes(w)).s;

    if (flag) {
      expect((JSON.parse(after) as SchemaFile).name).toBe('Edited');
    } else {
      expect(after).toBe(before);
    }
  });

  it('there is no such schema in the project', async () => {
    const w = await world();
    const project = ok(await openProject(w.a, w.dir));
    const schema = ok(await loadSchema(w.a, project, w.id));
    const before = await bytes(w);
    const result = await saveSchema(
      w.a,
      project,
      { ...schema, id: 'sch_none' },
      at('2026-02-01T00:00:00.000Z'),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'schema_not_found' } });
    expect(result).not.toHaveProperty('error.schemaWritten');
    expect(await bytes(w)).toEqual(before);
    expect(w.a.writes).toEqual([]);
  });
});

describe('S-6: project.json is damaged between the contracts and the schema', () => {
  it('the undone reversal is written only when project.json is right again', async () => {
    const w = await world();
    const disk = diskOf(w);
    const held = disk.hold('S');

    reverse(w);
    const saving = save(w);

    await held.reached;
    const good = await fs.readFile(w.mAbs, 'utf8');

    await fs.writeFile(w.mAbs, '{broken');
    held.release();
    await saving;
    expect(status(w)).toBe('error');
    expect(await direction(w)).toEqual(REVERSED);

    editor(w).undo();
    const before = await bytes(w);

    await save(w);
    expect(await bytes(w)).toEqual(before);
    expect(await fs.readFile(w.mAbs, 'utf8')).toBe('{broken');
    expect(await direction(w)).toEqual(REVERSED);
    expect(status(w)).toBe('error');

    await fs.writeFile(w.mAbs, good);
    await save(w);
    expect(await direction(w)).toEqual(STRAIGHT);
    expect(status(w)).toBe('saved');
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
    expect(leaveQ(w)!.linkedHalfSaved !== true).toBe(offered);

    disk.failing.clear();
    w.session.answerLeave('save');
    await untilReal(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
    expect(await direction(w)).toEqual(STRAIGHT);
  });
});

describe('S-8: the mark of the old schema does not go over to the one that replaced it in the editor', () => {
  it.each<[string, (w: World) => void]>([
    ['an ordinary edit', (w) => renameNode(w)],
    ['a reversal', reverse],
  ])('%s', async (_what, edit) => {
    const w = await world();
    const disk = diskOf(w);
    const held = disk.hold('S');

    edit(w);
    const saving = save(w);

    await held.reached;
    editor(w).replaceSchema({ ...editor(w).schema, name: 'Another one' });
    disk.failing.add('S-stamp');
    held.release();
    await saving;
    expect(disk.written.at(-1)).toBe('S');
    expect(half(w)).toBe(false);
    expect(unsaved(w)).toBe(false);

    disk.failing.clear();
    disk.written.length = 0;
    await save(w);
    expect(disk.written).toEqual([]);
  });
});

describe('S-9: "Don\'t save" with both files written and the last stamp not (G-4)', () => {
  const undo = (w: World) => editor(w).undo();

  it.each<[string, string, Way | 'window', (w: World) => void, (w: World) => void]>([
    ['reversed', 'undone', 'leave', reverse, undo],
    ['reversed', 'undone', 'select', reverse, undo],
    ['reversed', 'left as it is', 'create', reverse, () => {}],
    ['reversed', 'undone', 'window', reverse, undo],
    ['a node renamed', 'undone', 'leave', (w) => renameNode(w), undo],
  ])('%s, %s, %s', async (what, _then, way, edit, then) => {
    const { w, disk } = await failedAtLastStamp(edit);

    then(w);
    const before = await bytes(w);

    if (way === 'window') {
      const closing = closeWindow(w);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      expect(closing.guard.getState().linkedHalfSaved).toBeUndefined();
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
      const w = await world({ autosave: true });

      fakeClock();
      const disk = diskOf(w);

      disk.failing.add('S-stamp');
      reverse(w);
      await pass(AUTOSAVE_DELAY_MS);
      await untilReal(() => expect(status(w)).toBe('error'));
      editor(w).undo();
      let closing: ReturnType<typeof closeWindow> | null = null;

      if (way === 'leave') {
        w.session.leave();
        await untilReal(() => expect(leaveQ(w)).not.toBeNull());
        // the quiet save wrote the straight pair and failed at the last stamp again
        expect(leaveQ(w)!.linkedHalfSaved).toBeUndefined();
        expect(fileOf(w, leaveQ(w)!.error)).toBe('project.json');
      } else {
        closing = closeWindow(w);
        await untilReal(() => expect(closing!.kinds).toEqual(['unsaved']));
        expect(closing.guard.getState().linkedHalfSaved).toBeUndefined();
      }

      await calm();
      expect(await direction(w)).toEqual(STRAIGHT);
      const before = [...w.a.writes];

      if (closing === null) {
        w.session.answerLeave('discard');
        await untilReal(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
      } else {
        closing.guard.answer('discard');
        await untilReal(() => expect(closing!.closed()).toBe(true));
      }

      disk.failing.clear();
      await pass(AUTOSAVE_DELAY_MS * 5);
      await calm();
      expect(w.a.writes).toEqual(before);
      expect(await direction(w)).toEqual(STRAIGHT);
    },
  );
});

describe('S-11: the awaited save fails at the last stamp', () => {
  it.each(WAYS)('one question with its reason and with "Don\'t save": %s', async (way) => {
    const w = await world({ other: true });
    const questions = countQuestions(w);
    const disk = diskOf(w);
    const held = disk.hold('C');

    reverse(w);
    void save(w);
    await held.reached;
    go(w, way);
    await calm();
    expect(questions.asked).toBe(0);
    disk.failing.add('S-stamp');
    held.release();
    await untilReal(() => expect(leaveQ(w)).not.toBeNull());
    await calm();
    expect(timesDone(w, way)).toBe(0);
    expect(questions.asked).toBe(1);
    expect(fileOf(w, leaveQ(w)!.error)).toBe('project.json');
    expect(leaveQ(w)!.linkedHalfSaved).toBeUndefined();
    expect(await direction(w)).toEqual(REVERSED);

    w.session.answerLeave('cancel');
    await calm();
    expect(leaveQ(w)).toBeNull();
    expect(w.session.getSnapshot().busy).toBe(false);
    expect(timesDone(w, way)).toBe(0);
    expect(editor(w).schema.edges.find((e) => e.id === 'in')!.from.node).toBe('billing');
    renameNode(w, 'After cancel');
    expect(editor(w).schema.nodes.find((n) => n.id === 'orders')!.name).toBe('After cancel');
  });
});

describe('S-15: "Don\'t save" while the save made under the question is held, and it fails at the last stamp', () => {
  it.each(WAYS)('the way out is taken after it: %s', async (way) => {
    const w = await world({ other: true });
    const disk = diskOf(w);

    reverse(w);
    go(w, way);
    expect(leaveQ(w)).toEqual({ name: 'Orders', error: null });
    const held = disk.hold('C');

    void save(w);
    await held.reached;
    failOnce(w, disk, 'S-stamp');
    w.session.answerLeave('discard');
    await calm();
    expect(timesDone(w, way)).toBe(0);
    held.release();
    await untilReal(() => expect(timesDone(w, way)).toBe(1));
    await calm();
    expect(w.a.writes.filter((p) => p.startsWith('FAIL'))).toEqual([`FAIL ${w.mAbs}`]);
    expect(await direction(w)).toEqual(REVERSED);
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
    w.a.failWrite = (p) => p === w.mAbs;
    await save(w);
    expect(await direction(w)).toEqual(HALF);
    w.session.leave();
    expect(leaveQ(w)).toEqual({ name: 'Orders', error: null, linkedHalfSaved: true });

    for (let i = 0; i < 3; i += 1) {
      w.session.answerLeave('save');
      expect(leaveQ(w)).toBeNull();
      await untilReal(() => expect(leaveQ(w)).not.toBeNull());
      expect(leaveQ(w)!.linkedHalfSaved).toBe(true);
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
      expect(closing.guard.getState()).toEqual({ open: true, busy: false, error: null });
      // `busy` lasts one write: every change is taken from the subscription, a poll can come too late
      const busy: boolean[] = [];
      const unwatch = closing.guard.subscribe(() => {
        const now = closing.guard.getState().busy;

        if (busy.at(-1) !== now) {
          busy.push(now);
        }
      });

      closing.guard.answer('save');
      await untilReal(() => expect(busy).toEqual([true, false]));
      unwatch();
      const asked = closing.guard.getState();

      expect(asked.busy).toBe(false);
      expect(asked.open).toBe(true);
      expect(fileOf(w, asked.error)).toBe(
        point === 'S' ? path.relative(w.dir, w.sAbs) : 'project.json',
      );
      expect(asked.linkedHalfSaved === true).toBe(!pair.agree);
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
      expect(editor(w).schema.edges.find((e) => e.id === 'in')!.from.node).toBe('orders');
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
    expect(editor(w).schema.nodes.find((n) => n.id === 'orders')!.name).toBe('Still open');
  });
});

describe('autosave with a stamp that never goes through', () => {
  it('writes once for an edit and once for its undo, and waits for the next edit', async () => {
    const w = await world({ autosave: true });

    fakeClock();
    const disk = diskOf(w);

    disk.failing.add('S-stamp');
    const statuses: string[] = [];

    w.open().persistence.subscribe(() => statuses.push(status(w)));
    const minute = async () => {
      disk.written.length = 0;

      for (let s = 0; s < 60; s += 1) {
        await pass(1000);
        await untilReal(() => expect(status(w)).not.toBe('saving'));
      }

      return [...disk.written];
    };

    renameNode(w);
    expect(await minute()).toEqual(['S']);
    expect(statuses).toEqual(['dirty', 'saving', 'error']);
    statuses.length = 0;
    editor(w).undo();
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
    const w = await world();
    const raw = JSON.parse(await fs.readFile(w.mAbs, 'utf8')) as { schemas: { id: string }[] };
    const other = { ...raw.schemas.find((e) => e.id === w.id)!, id: 'sch_other' };

    await fs.writeFile(w.mAbs, JSON.stringify({ ...raw, schemas: [other] }));
    const theirs = JSON.stringify({ ...(await schemaOnDisk(w)), id: 'sch_other' });

    await fs.writeFile(w.sAbs, theirs);
    const folder = path.dirname(w.sAbs);
    const schemas = async () =>
      (await fs.readdir(folder)).filter((n) => !/\.(contracts|bak)\.json$/.test(n)).sort();
    const free = path.basename(w.sAbs).replace(/\.json$/, '-2.json');
    const freeName = async () =>
      (JSON.parse(await fs.readFile(path.join(folder, free), 'utf8')) as SchemaFile).nodes.find(
        (n) => n.id === 'orders',
      )!.name;

    w.a.failWrite = (p) => p === w.mAbs;
    renameNode(w);
    await save(w);
    expect(status(w)).toBe('error');
    expect(await schemas()).toEqual([path.basename(w.sAbs), free].sort());
    expect(await freeName()).toBe('Renamed');
    editor(w).undo();
    expect(unsaved(w)).toBe(true);
    await save(w);
    expect(await schemas()).toEqual([path.basename(w.sAbs), free].sort());

    w.a.failWrite = null;
    await save(w);
    expect(status(w)).toBe('saved');
    expect(await schemas()).toEqual([path.basename(w.sAbs), free].sort());
    expect(await freeName()).toBe('orders');
    expect(await fs.readFile(w.sAbs, 'utf8')).toBe(theirs);
    const entries = (
      JSON.parse(await fs.readFile(w.mAbs, 'utf8')) as { schemas: { id: string; file: string }[] }
    ).schemas;

    expect(entries.find((e) => e.id === w.id)?.file).toBe(`schemas/${free}`);
  });
});

describe('the first pass wrote the schema file and the repeat fails, whatever project.json names by then (AC-22)', () => {
  type Entry = { id: string; file: string };
  const entries = async (w: World, change: (all: Entry[]) => Entry[]) => {
    const raw = JSON.parse(await fs.readFile(w.mAbs, 'utf8')) as { schemas: Entry[] };

    await fs.writeFile(w.mAbs, JSON.stringify({ ...raw, schemas: change(raw.schemas) }));
  };

  const inSchemas = (w: World, name: string) => path.join(path.dirname(w.sAbs), name);
  const goesTo = (w: World, name: string) =>
    entries(w, (all) => all.map((e) => (e.id === w.id ? { ...e, file: `schemas/${name}` } : e)));
  /** Another program moves the files, with what was just written, and names the new place in project.json. */
  const move = async (w: World) => {
    await fs.rename(w.sAbs, inSchemas(w, 'moved.json'));
    await fs.rename(w.cAbs, inSchemas(w, 'moved.contracts.json'));
    await goesTo(w, 'moved.json');
  };

  /** Runs the acts right before the readings of project.json with these numbers (2: after the first write). */
  const atReads = (w: World, acts: Record<number, () => Promise<void>>) => {
    let reads = 0;

    w.a.beforeRead = async (p) => {
      if (p === w.mAbs) {
        await acts[++reads]?.();
      }
    };
  };

  /** Each gives back what puts the disk right. */
  const rows: [string, (w: World) => Promise<() => Promise<void> | void>][] = [
    [
      'the file it was moved to cannot be written',
      async (w) => {
        atReads(w, { 2: () => move(w) });
        w.a.failWrite = (p) => p === inSchemas(w, 'moved.json');

        return () => {
          w.a.failWrite = null;
        };
      },
    ],
    [
      'the file it was moved to cannot be read',
      async (w) => {
        atReads(w, { 2: () => move(w) });
        const { readBytes } = w.a;

        w.a.readBytes = (p) =>
          p === inSchemas(w, 'moved.json')
            ? Promise.reject(new StorageError('io', `io: ${p}`, { path: p }))
            : readBytes.call(w.a, p);

        return () => {
          w.a.readBytes = readBytes;
        };
      },
    ],
    [
      'project.json turns into a newer version',
      async (w) => {
        let good = '';

        atReads(w, {
          2: () => move(w),
          3: async () => {
            good = await fs.readFile(w.mAbs, 'utf8');
            await fs.writeFile(w.mAbs, JSON.stringify({ formatVersion: 99, schemas: [] }));
          },
        });

        return () => fs.writeFile(w.mAbs, good);
      },
    ],
    [
      'project.json names a third file',
      async (w) => {
        const third = async () => {
          await fs.copyFile(inSchemas(w, 'moved.json'), inSchemas(w, 'third.json'));
          await fs.copyFile(
            inSchemas(w, 'moved.contracts.json'),
            inSchemas(w, 'third.contracts.json'),
          );
          await goesTo(w, 'third.json');
        };

        atReads(w, { 2: () => move(w), 4: third });

        return () => {};
      },
    ],
    [
      'its path is given to another schema and the free name cannot be written',
      async (w) => {
        const free = w.sAbs.replace(/\.json$/, '-2.json');

        atReads(w, {
          2: () =>
            entries(w, (all) => all.map((e) => (e.id === w.id ? { ...e, id: 'sch_other' } : e))),
        });
        w.a.failWrite = (p) => p === free;

        return () => {
          w.a.failWrite = null;
        };
      },
    ],
  ];

  it.each(rows)('%s', async (_what, arrange) => {
    const w = await world();
    const putRight = await arrange(w);

    renameNode(w);
    await save(w);
    expect(status(w)).toBe('error');
    const error = w.open().persistence.lastError as ProjectOpError;

    expect(error.projectError.schemaWritten).toBe(true);

    editor(w).undo();
    expect(status(w)).toBe('error');
    expect(unsaved(w)).toBe(true);

    w.a.beforeRead = null;
    await putRight();
    await save(w);
    expect(status(w)).toBe('saved');
    expect(unsaved(w)).toBe(false);
    const raw = JSON.parse(await fs.readFile(w.mAbs, 'utf8')) as { schemas: Entry[] };
    const file = raw.schemas.find((e) => e.id === w.id)!.file;
    const named = JSON.parse(await fs.readFile(path.join(w.dir, file), 'utf8')) as SchemaFile;

    expect(named.nodes.find((n) => n.id === 'orders')!.name).toBe('orders');
    w.a.writes.length = 0;
    await save(w);
    expect(w.a.writes).toEqual([]);
  });

  it('autosave tries once for an edit and once for its undo while the file cannot be written', async () => {
    const w = await world({ autosave: true });

    await rows[0]![1](w);
    fakeClock();
    const minute = async () => {
      w.a.writes.length = 0;

      for (let s = 0; s < 60; s += 1) {
        await pass(1000);
        await untilReal(() => expect(status(w)).not.toBe('saving'));
      }

      return w.a.writes.map((p) => p.replace(/[^ ]*\//, ''));
    };

    renameNode(w);
    expect(await minute()).toEqual([path.basename(w.sAbs), 'FAIL moved.json']);
    editor(w).undo();
    expect(await minute()).toEqual(['FAIL moved.json']);
    expect(await minute()).toEqual([]);
    expect(status(w)).toBe('error');
  });
});

describe('the pair is moved between the contracts and the schema of a reversal (AC-23)', () => {
  /** The reversal is held at the schema, the contracts are written; another program moves both files. */
  async function movedBetween(how: string, o: WorldOptions = {}) {
    const w = await world(o);
    const to = path.join(path.dirname(w.sAbs), 'moved.json');
    const toC = to.replace(/\.json$/, '.contracts.json');
    const disk = diskOf(w);
    const held = disk.hold('S');

    reverse(w);
    const saving = save(w);

    await held.reached;
    await fs.rename(w.sAbs, to);
    await fs.rename(w.cAbs, toC);
    const raw = JSON.parse(await fs.readFile(w.mAbs, 'utf8')) as {
      schemas: { id: string; file: string }[];
    };
    const schemas = raw.schemas.map((e) =>
      e.id === w.id ? { ...e, file: 'schemas/moved.json' } : e,
    );

    await fs.writeFile(w.mAbs, JSON.stringify({ ...raw, schemas }));
    const { failWrite } = w.a;
    const { readBytes } = w.a;

    if (how === 'written') {
      w.a.failWrite = (p) => p === to;
    } else {
      w.a.readBytes = (p) =>
        p === to
          ? Promise.reject(new StorageError('io', `io: ${p}`, { path: p }))
          : readBytes.call(w.a, p);
    }

    return {
      w,
      held,
      saving,
      /** The files project.json names now. */
      pair: () => direction({ ...w, sAbs: to, cAbs: toC }),
      putRight: () => {
        w.a.failWrite = failWrite;
        w.a.readBytes = readBytes;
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
      expect(leaveQ(w)).toEqual({ name: 'Orders', error: null, linkedHalfSaved: true });
      w.session.answerLeave('discard');
      await calm();
      expect(w.onLeave).not.toHaveBeenCalled();
      w.session.answerLeave('cancel');
      await calm();
      const closing = closeWindow(w);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      expect(closing.guard.getState().linkedHalfSaved).toBe(true);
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
    const names = () => w.a.writes.map((p) => path.basename(p));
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
  const failure = (w: World) => {
    const error = w.open().persistence.lastError;

    if (!(error instanceof ProjectOpError)) {
      return expect.fail('no project error');
    }

    expect(error.projectError.schemaWritten).toBe(true);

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
