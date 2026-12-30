// SSD-801 (part A): a way out of the open schema and the closing of the window wait for the save under way, and
// "Don't save" never leaves half of a reversal on disk. The production wiring over real files (./support.ts);
// each case names its scenario S-n of the ticket. Expectations come from the scenarios and the rules FR-3…FR-11,
// and the direction oracle from FR-138, never from the code under test. S-13 and S-14 are in
// tests/e2e/save/leave-wait.spec.ts, S-25 in ./journal.test.ts.
import { promises as fs } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { ProjectOpError } from '@/features/app-context/project-error-text';
import {
  bytes,
  calm,
  closeWindow,
  countQuestions,
  direction,
  diskOf,
  go,
  half,
  leaveQ,
  reverse,
  timesDone,
  untilReal,
  WAYS,
  world,
  type Point,
  type Way,
  type World,
} from './support';

// Literal, from the ticket (S-12, S-17, S-18), not from the constants of the code.
const CLOSE_WAIT_LIMIT_MS = 5000;
const AUTOSAVE_DELAY_MS = 1000;

const STRAIGHT = { from: 'orders', dir: 'forward', agree: true };
const REVERSED = { from: 'billing', dir: 'backward', agree: true };
/** The contracts are reversed on disk and the edge is not. */
const HALF = { from: 'orders', dir: 'backward', agree: false };

const editor = (w: World) => w.open().store.getState();
const snapshot = (w: World) => w.session.getSnapshot();
const status = (w: World) => w.open().persistence.status;
/** The button "Save" and Ctrl+S. */
const save = (w: World) => void w.open().persistence.save();

const NEW_TITLE = 'Edited title';
const editContract = (w: World, value = NEW_TITLE) =>
  expect(
    editor(w).dispatch({
      type: 'setContractValue',
      edgeId: 'in',
      contractId: 'b',
      path: ['title'],
      value,
    } as never),
  ).toMatchObject({ ok: true });
const renameNode = (w: World, name: string) =>
  expect(editor(w).dispatch({ type: 'updateNode', id: 'orders', patch: { name } })).toEqual({
    ok: true,
  });
const nameInEditor = (w: World) => editor(w).schema.nodes.find((n) => n.id === 'orders')?.name;
const nameOnDisk = async (w: World) =>
  (JSON.parse(await fs.readFile(w.sAbs, 'utf8')) as SchemaFile).nodes.find((n) => n.id === 'orders')
    ?.name;

/** The file named by the reason of a question. */
const reasonPath = (error: Error | null | undefined) =>
  error instanceof ProjectOpError ? error.projectError.path : null;

const fileOf = (w: World, point: Point) => {
  if (point === 'C') {
    return w.cAbs;
  }

  if (point === 'S') {
    return w.sAbs;
  }

  return w.mAbs;
};

/** Only the timers of the app are fake: the files are real and need the real clock. */
const fakeClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

afterEach(() => vi.useRealTimers());

/** `e1` is reversed, "Save" is pressed and its write is held at `point`. */
async function heldSave(w: World, point: Point) {
  const disk = diskOf(w);
  const held = disk.hold(point);

  reverse(w);
  save(w);
  await held.reached;

  return { disk, held };
}

/** The question about leaving is open over a reversal nothing of which is written. */
function askedOver(w: World, way: Way) {
  const disk = diskOf(w);

  reverse(w);
  go(w, way);
  expect(leaveQ(w)).toEqual({ name: 'Orders', error: null });

  return disk;
}

const expectHalfQuestion = (w: World, point: Point | null) => {
  expect(leaveQ(w)).toMatchObject({ name: 'Orders', hasHalfSavedLink: true });

  if (point === null) {
    expect(leaveQ(w)!.error).toBeNull();
  } else {
    expect(reasonPath(leaveQ(w)!.error)).toBe(fileOf(w, point));
  }
};

describe('S-10: a way out waits for the whole save under way and asks nothing', () => {
  const nothing = () => {};
  const undoAndRename = (w: World) => {
    editor(w).undo();
    renameNode(w, 'Renamed');
  };

  it.each<
    [
      Point,
      string,
      (w: World) => void,
      Way,
      typeof STRAIGHT,
      Partial<Record<'title' | 'name', string>>,
    ]
  >([
    ['C', 'a contract edited', editContract, 'leave', REVERSED, { title: NEW_TITLE }],
    ['C', 'undone, a node renamed', undoAndRename, 'leave', STRAIGHT, { name: 'Renamed' }],
    ['C-stamp', 'a contract edited', editContract, 'select', REVERSED, { title: NEW_TITLE }],
    ['S', 'undone', (w) => editor(w).undo(), 'create', STRAIGHT, {}],
    ['S-stamp', 'nothing', nothing, 'leave', REVERSED, {}],
  ])('held at %s, meanwhile %s', async (point, _what, meanwhile, way, pair, marks) => {
    const w = await world({ other: true });
    const questions = countQuestions(w);
    const { held } = await heldSave(w, point);

    meanwhile(w);
    go(w, way);
    await calm();
    expect(leaveQ(w)).toBeNull();
    expect(timesDone(w, way)).toBe(0);
    expect(snapshot(w).isBusy).toBe(true);
    held.release();
    await untilReal(() => expect(timesDone(w, way)).toBe(1));
    await calm();
    expect(timesDone(w, way)).toBe(1);
    expect(questions.asked).toBe(0);
    expect(await direction(w)).toEqual(pair);

    if (marks.title !== undefined) {
      expect((await bytes(w)).c).toContain(marks.title);
    }

    if (marks.name !== undefined) {
      expect(await nameOnDisk(w)).toBe(marks.name);
    }
  });
});

describe('S-11: the awaited save fails: one question with its reason', () => {
  const rows = (['C', 'C-stamp', 'S'] as const).flatMap((point) =>
    WAYS.map((way) => [point, way] as const),
  );

  it.each(rows)('it fails at %s, the way out: %s', async (point, way) => {
    const w = await world({ other: true });
    const questions = countQuestions(w);
    const { disk, held } = await heldSave(w, 'C');

    go(w, way);
    await calm();
    expect(questions.asked).toBe(0);
    disk.failing.add(point);
    held.release();
    await untilReal(() => expect(leaveQ(w)).not.toBeNull());
    await calm();
    expect(timesDone(w, way)).toBe(0);
    expect(questions.asked).toBe(1);
    expect(reasonPath(leaveQ(w)!.error)).toBe(fileOf(w, point));
    // the button "Don't save" is there exactly while the two files agree
    expect(leaveQ(w)!.hasHalfSavedLink === true).toBe(point !== 'C');
    expect((await direction(w)).agree).toBe(point === 'C');
    w.session.answerLeave('cancel');
    await calm();
    expect(leaveQ(w)).toBeNull();
    expect(snapshot(w).isBusy).toBe(false);
    expect(timesDone(w, way)).toBe(0);
    expect(editor(w).schema.edges.find((e) => e.id === 'in')!.from.node).toBe('billing');
    renameNode(w, 'After cancel');
    expect(nameInEditor(w)).toBe('After cancel');
  });
});

describe('S-12: a save that does not end', () => {
  it.each(['C', 'S'] as const)(
    'held at %s: no question for 60 s, and the window asks at 5 s',
    async (point) => {
      const w = await world();

      fakeClock();
      const questions = countQuestions(w);
      const { held } = await heldSave(w, point);

      w.session.leave();
      await pass(60_000);
      await calm();
      expect(questions.asked).toBe(0);
      expect(w.onLeave).not.toHaveBeenCalled();
      expect(snapshot(w).isBusy).toBe(true);
      expect(status(w)).toBe('saving');
      expect(editor(w).schema.edges.find((e) => e.id === 'in')!.from.node).toBe('billing');

      const closing = closeWindow(w);

      await pass(CLOSE_WAIT_LIMIT_MS - 1);
      expect(closing.kinds).toEqual([]);
      await pass(1);
      expect(closing.kinds).toEqual(['slow']);
      closing.guard.answer('wait');
      await pass(0);
      expect(closing.decided()).toBe(false);
      held.release();
      await untilReal(() => expect(closing.decided()).toBe(true));
      expect(closing.closed()).toBe(true);
      expect(closing.kinds).toEqual(['slow']);
      expect(questions.asked).toBe(0);
      expect(await direction(w)).toEqual(REVERSED);
    },
  );
});

describe('S-15: "Don\'t save" after Ctrl+S under the open question', () => {
  const ends: [string, Point | null, 'held' | 'ended', typeof STRAIGHT][] = [
    ['goes through', null, 'held', REVERSED],
    ['fails at C', 'C', 'held', STRAIGHT],
    ['fails at C-stamp', 'C-stamp', 'held', HALF],
    ['fails at S', 'S', 'held', HALF],
    ['fails at S', 'S', 'ended', HALF],
  ];
  const rows = ends.flatMap((end) => WAYS.map((way) => [...end, way] as const));

  it.each(rows)(
    'the save %s (%s), answered while it is %s: %o, %s',
    async (_t, point, when, pair, way) => {
      const w = await world({ other: true });
      const disk = askedOver(w, way);
      const held = disk.hold('C');

      save(w);
      await held.reached;

      if (point !== null) {
        disk.failing.add(point);
      }

      if (when === 'held') {
        w.session.answerLeave('discard');
        await calm();
        expect(timesDone(w, way)).toBe(0);
        // FR-8: while the answer waits the question is closed and the sheet is not available
        expect(leaveQ(w)).toBeNull();
        expect(snapshot(w).isBusy).toBe(true);
        expect(status(w)).toBe('saving');
        held.release();
      } else {
        held.release();
        await untilReal(() => expect(status(w)).toBe('error'));
        w.session.answerLeave('discard');
      }

      if (pair.agree) {
        await untilReal(() => expect(timesDone(w, way)).toBe(1));
      } else {
        await untilReal(() => expect(leaveQ(w)?.hasHalfSavedLink).toBe(true));
        await calm();
        expect(timesDone(w, way)).toBe(0);
        expect(snapshot(w).isBusy).toBe(false);
        expectHalfQuestion(w, point);
      }

      expect(await direction(w)).toEqual(pair);
    },
  );
});

describe('S-16: the same when the window closes', () => {
  it.each<[boolean, string, Point | null, 'held' | 'ended', typeof STRAIGHT]>([
    [false, 'goes through', null, 'held', REVERSED],
    [false, 'fails at S', 'S', 'held', HALF],
    [false, 'fails at S', 'S', 'ended', HALF],
    [true, 'fails at C', 'C', 'held', STRAIGHT],
    [true, 'fails at C-stamp', 'C-stamp', 'held', HALF],
  ])(
    'autosave %s, the save %s (%s), answered while it is %s',
    async (autosave, _t, point, when, pair) => {
      const w = await world({ autosave });

      fakeClock();
      const disk = diskOf(w);

      if (autosave) {
        disk.failing.add('C');
      }

      reverse(w);
      const closing = closeWindow(w);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      expect(closing.guard.getState().hasHalfSavedLink).toBeUndefined();
      disk.failing.clear();
      const held = disk.hold('C');

      save(w);
      await held.reached;

      if (point !== null) {
        disk.failing.add(point);
      }

      if (when === 'held') {
        closing.guard.answer('discard');
        await calm();
        expect(closing.decided()).toBe(false);
        // FR-8: the question stays, its buttons are not available
        expect(closing.guard.getState()).toMatchObject({ open: true, isBusy: true });
        held.release();
        await untilReal(() => expect(closing.guard.getState().isBusy).toBe(false));
      } else {
        held.release();
        await untilReal(() => expect(status(w)).toBe('error'));
        closing.guard.answer('discard');
      }

      await calm();
      expect(closing.decided()).toBe(pair.agree);

      if (pair.agree) {
        expect(closing.closed()).toBe(true);
      } else {
        const shown = closing.guard.getState();

        expect(shown).toMatchObject({ open: true, isBusy: false, hasHalfSavedLink: true });
        expect(shown.kind).toBeUndefined();
        expect(reasonPath(shown.error)).toBe(fileOf(w, point!));
      }

      expect(await direction(w)).toEqual(pair);
      // after the end of this save nothing else is written
      const before = [...w.a.writes];

      await pass(AUTOSAVE_DELAY_MS * 5);
      await calm();
      expect(w.a.writes).toEqual(before);
    },
  );
});

describe('S-17: a save begun under the question of the window that does not end', () => {
  it('5 s after "Don\'t save", not sooner, the window can be closed anyway', async () => {
    const w = await world();

    fakeClock();
    const disk = diskOf(w);

    reverse(w);
    const closing = closeWindow(w);

    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    const held = disk.hold('C');

    save(w);
    await held.reached;
    await pass(CLOSE_WAIT_LIMIT_MS * 2);
    closing.guard.answer('discard');
    await pass(CLOSE_WAIT_LIMIT_MS - 1);
    expect(closing.kinds).toEqual(['unsaved']);
    expect(closing.guard.getState().isBusy).toBe(true);
    await pass(1);
    expect(closing.kinds).toEqual(['unsaved', 'slow']);
    closing.guard.answer('discard');
    await pass(0);
    expect(closing.closed()).toBe(true);
    held.release();
    await untilReal(() => expect(status(w)).not.toBe('saving'));
  });
});

describe('S-18: the changes given up are not written while the next schema opens', () => {
  /** Autosave on; the save failed at C, the question is open, one more edit came in under it. */
  async function givenUp(way: Way) {
    const w = await world({ autosave: true, other: true });

    fakeClock();
    const disk = diskOf(w);

    disk.failing.add('C');
    reverse(w);
    await pass(AUTOSAVE_DELAY_MS);
    await untilReal(() => expect(status(w)).toBe('error'));
    go(w, way);
    await untilReal(() => expect(leaveQ(w)?.error).toBeInstanceOf(Error));
    renameNode(w, 'Under the question');
    disk.failing.clear();

    return { w, disk };
  }

  /** Holds the reading of the other schema and the writing of the new one; `fail` makes it fail. */
  function holdOther(w: World) {
    let release = () => {};
    let reach = () => {};
    const reached = new Promise<void>((resolve) => (reach = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    const isOther = (p: string) => p.includes('/schemas/') && p !== w.sAbs && p !== w.cAbs;
    const wait = async (p: string) => {
      if (!isOther(p)) {
        return;
      }

      reach();
      await gate;
    };

    const { beforeWrite, failWrite } = w.a;

    w.a.beforeRead = wait;
    w.a.beforeWrite = async (p) => {
      await beforeWrite?.(p);
      await wait(p);
    };

    return {
      reached,
      release,
      fail: () => {
        w.a.failRead = isOther;
        w.a.failWrite = (p) => isOther(p) || failWrite?.(p) === true;
        release();
      },
    };
  }

  it('the other schema opens: the old files hold the straight pair', async () => {
    const { w } = await givenUp('select');
    const other = holdOther(w);
    const before = await bytes(w);

    w.a.writes.length = 0;
    w.session.answerLeave('discard');
    await other.reached;
    await pass(3000);
    save(w); // Ctrl+S works under any window (shortcuts.ts)
    await calm();
    expect(w.a.writes).toEqual([]);
    other.release();
    await untilReal(() => expect(timesDone(w, 'select')).toBe(1));
    await pass(3000);
    await calm();
    expect(w.a.writes).toEqual([]);
    expect(await bytes(w)).toEqual(before);
    expect(await direction(w)).toEqual(STRAIGHT);
  });

  it('the screen goes away meanwhile (a render failure): its last save writes nothing either', async () => {
    const { w } = await givenUp('select');
    const other = holdOther(w);

    w.a.writes.length = 0;
    w.session.answerLeave('discard');
    await other.reached;
    w.session.dispose();
    await pass(3000);
    await calm();
    expect(w.a.writes).toEqual([]);
    other.release();
    await calm();
    expect(w.a.writes).toEqual([]);
    expect(await direction(w)).toEqual(STRAIGHT);
  });

  it.each(['select', 'create'] as const)(
    '%s fails: the old schema stays unsaved and is saved as usual',
    async (way) => {
      const { w } = await givenUp(way);
      const other = holdOther(w);

      w.a.writes.length = 0;
      w.session.answerLeave('discard');
      await other.reached;
      await pass(3000);
      await calm();
      expect(w.a.writes).toEqual([]);
      other.fail();
      await untilReal(() => expect(snapshot(w).notice).not.toBeNull());
      await untilReal(() => expect(snapshot(w).isBusy).toBe(false));
      expect(w.open().schemaId).toBe(w.id);
      expect(nameInEditor(w)).toBe('Under the question');
      expect(w.session.unsavedWork.hasUnsavedChanges()).toBe(true);
      // the lead's decision: autosave waits for the next edit
      w.a.writes.length = 0;
      await pass(AUTOSAVE_DELAY_MS * 5);
      await calm();
      expect(w.a.writes).toEqual([]);
      renameNode(w, 'The next edit');
      await pass(AUTOSAVE_DELAY_MS - 1);
      await calm();
      expect(w.a.writes).toEqual([]);
      await pass(1);
      await untilReal(() => expect(status(w)).toBe('saved'));
      expect(await direction(w)).toEqual(REVERSED);
      expect(await nameOnDisk(w)).toBe('The next edit');
    },
  );
});

describe('S-19: autosave is switched while the save runs', () => {
  async function switchedOff() {
    const w = await world({ autosave: true });

    fakeClock();
    const disk = diskOf(w);
    const questions = countQuestions(w);
    const held = disk.hold('C');

    reverse(w);
    await pass(AUTOSAVE_DELAY_MS);
    await held.reached;
    w.settings.autosave = false;
    editor(w).undo();
    w.session.leave();
    await calm();
    expect(questions.asked).toBe(0);

    return { w, disk, held, questions };
  }

  it('off: no write is added, the question has the note, no reason and no "Don\'t save"; "Save" makes the pair', async () => {
    const { w, disk, held, questions } = await switchedOff();

    held.release();
    await untilReal(() => expect(leaveQ(w)).not.toBeNull());
    await pass(AUTOSAVE_DELAY_MS * 3);
    await calm();
    expect(disk.written).toEqual(['C', 'C-stamp']);
    expectHalfQuestion(w, null);
    expect(w.onLeave).not.toHaveBeenCalled();
    w.session.answerLeave('save');
    await untilReal(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
    expect(questions.asked).toBe(1);
    expect(await direction(w)).toEqual(STRAIGHT);
  });

  it('on again while it waits: no question, the straight pair, the way out is done', async () => {
    const { w, held, questions } = await switchedOff();

    w.settings.autosave = true;
    held.release();
    await untilReal(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
    expect(questions.asked).toBe(0);
    expect(await direction(w)).toEqual(STRAIGHT);
  });
});

// The outcomes are those of SSD-949 (FR-4, FR-10, G-6, G-21): the latest choice of the user counts. The rule of SSD-801
// "the first way out counts, the next one does nothing" (FR-7, G-23) is taken back.
describe('S-20: a second way out while the first one waits: the latest one counts', () => {
  it.each([
    { pair: 'select + select', opened: 'third' },
    { pair: 'leave + select', opened: 'other' },
    { pair: 'select + leave', opened: null },
    { pair: 'create + leave', opened: null },
  ] as const)('$pair', async ({ pair, opened }) => {
    const w = await world({ other: true, third: true });
    const questions = countQuestions(w);
    const { held } = await heldSave(w, 'C');
    const fileNamed = (id: string | null) =>
      snapshot(w).project.manifest.schemas.find((e) => e.id === id)!.file;
    const files = { other: fileNamed(w.otherId), third: fileNamed(w.thirdId) };
    const reads: string[] = [];

    w.a.beforeRead = async (p) => void reads.push(p);
    const timesRead = (which: 'other' | 'third') =>
      reads.filter((p) => p.endsWith(files[which])).length;
    const newOnes = () =>
      snapshot(w).project.manifest.schemas.filter((e) => e.name === 'New one').length;
    /** How many new schemas the project had at each way out to the projects. */
    const newAtLeave: number[] = [];

    w.onLeave.mockImplementation(() => void newAtLeave.push(newOnes()));

    const [first, second] = pair.split(' + ') as [Way, Way];

    go(w, first);

    if (pair === 'select + select') {
      w.session.select(w.thirdId!);
    } else {
      go(w, second);
    }

    await calm();
    // both wait for the save under way
    expect(w.open().schemaId).toBe(w.id);
    expect(w.onLeave).not.toHaveBeenCalled();
    held.release();

    if (opened === null) {
      await untilReal(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
    } else {
      const id = opened === 'third' ? w.thirdId : w.otherId;

      await untilReal(() => expect(w.open().schemaId).toBe(id));
    }

    await calm();

    if (opened === null) {
      expect(w.onLeave).toHaveBeenCalledTimes(1);
      // what was confirmed before the way out is done before it, and once
      expect(newAtLeave).toEqual([pair === 'create + leave' ? 1 : 0]);
    } else {
      expect(w.onLeave).not.toHaveBeenCalled();
      expect(w.open().schemaId).toBe(opened === 'third' ? w.thirdId : w.otherId);
      expect(timesRead(opened)).toBe(1);
    }

    // the schema chosen first may open for a moment (G-6), and is not read again; one nobody chose is not read
    expect(timesRead('other')).toBeLessThanOrEqual(pair === 'create + leave' ? 0 : 1);

    if (opened !== 'third') {
      expect(timesRead('third')).toBe(0);
    }

    const manifest = JSON.parse(await fs.readFile(w.mAbs, 'utf8')) as {
      schemas: { name: string }[];
    };

    expect(manifest.schemas.filter((s) => s.name === 'New one')).toHaveLength(
      pair === 'create + leave' ? 1 : 0,
    );
    expect(snapshot(w).notice).toBeNull();
    expect(questions.asked).toBe(0);
    expect(await direction(w)).toEqual(REVERSED);
  });
});

describe('S-21: project.json is never written: there is still a way out', () => {
  it('"Cancel", the reversal undone, "Save": "Don\'t save" is back and the pair is straight', async () => {
    const w = await world();
    const disk = diskOf(w);

    disk.failing.add('C-stamp').add('S-stamp');
    reverse(w);
    save(w);
    await untilReal(() => expect(status(w)).toBe('error'));
    w.session.leave();
    expectHalfQuestion(w, null);

    for (let i = 0; i < 3; i += 1) {
      w.session.answerLeave('save');
      expect(leaveQ(w)).toBeNull();
      await untilReal(() => expect(leaveQ(w)).not.toBeNull());
      expectHalfQuestion(w, 'C-stamp');
    }

    w.session.answerLeave('cancel');
    editor(w).undo();
    save(w);
    await untilReal(() => expect(status(w)).not.toBe('saving'));
    w.session.leave();
    await untilReal(() => expect(leaveQ(w)).not.toBeNull());
    expect(leaveQ(w)!.hasHalfSavedLink).toBeUndefined();
    w.session.answerLeave('discard');
    await untilReal(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
    expect(await direction(w)).toEqual(STRAIGHT);
  });
});

describe('S-22: the window closes while a way out waits for a save that fails', () => {
  const rows = WAYS.flatMap((way) => (['cancel', 'save'] as const).map((a) => [way, a] as const));

  it.each(rows)('%s, the answer: %s', async (way, answer) => {
    const w = await world({ other: true });
    const { disk, held } = await heldSave(w, 'S');

    go(w, way);
    await calm();
    const closing = closeWindow(w);

    await calm();
    expect(closing.kinds).toEqual([]);
    disk.failing.add('S');
    held.release();
    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    await calm();
    expect(leaveQ(w)).toBeNull();
    expect(closing.guard.getState()).toMatchObject({ open: true, hasHalfSavedLink: true });
    disk.failing.clear();
    closing.guard.answer(answer);
    await closing.done;
    await calm();
    expect(leaveQ(w)).toBeNull();
    expect(timesDone(w, way)).toBe(0);

    if (answer === 'cancel') {
      expect(closing.closed()).toBe(false);
      expect(snapshot(w).isBusy).toBe(false);
      renameNode(w, 'Still editable');
      expect(nameInEditor(w)).toBe('Still editable');
    } else {
      expect(closing.closed()).toBe(true);
      expect(await direction(w)).toEqual(REVERSED);
    }
  });
});

describe('S-23: "Cancel" and "Save" while a save runs under the question', () => {
  const rows = WAYS.flatMap((way) => (['cancel', 'save'] as const).map((a) => [way, a] as const));

  it.each(rows)('%s, the answer: %s', async (way, answer) => {
    const w = await world({ other: true });
    const disk = askedOver(w, way);
    const held = disk.hold('C');

    save(w);
    await held.reached;
    w.session.answerLeave(answer);
    expect(leaveQ(w)).toBeNull();
    await calm();
    expect(timesDone(w, way)).toBe(0);
    expect(snapshot(w).isBusy).toBe(answer === 'save');
    held.release();

    if (answer === 'cancel') {
      await untilReal(() => expect(status(w)).toBe('saved'));
      expect(w.open().schemaId).toBe(w.id);
      expect(timesDone(w, way)).toBe(0);
      renameNode(w, 'Accepted');
      expect(nameInEditor(w)).toBe('Accepted');
    } else {
      await untilReal(() => expect(timesDone(w, way)).toBe(1));
    }

    await calm();
    expect(leaveQ(w)).toBeNull();
    expect(await direction(w)).toEqual(REVERSED);
    expect(disk.written.filter((p) => p === 'C')).toHaveLength(1);
    expect(disk.written.filter((p) => p === 'S')).toHaveLength(1);
  });
});

describe('S-24: no save under way: the question opens in the same call and touches no file', () => {
  const failedAt = (point: Point) => async (w: World) => {
    const disk = diskOf(w);

    disk.failing.add(point);
    reverse(w);
    await w.open().persistence.save();
    disk.failing.clear();
  };

  const states: [string, (w: World) => void | Promise<void>, boolean][] = [
    ['a node renamed, nothing written', (w) => renameNode(w, 'Renamed'), true],
    ['reversed, nothing written', (w) => reverse(w), true],
    ['reversed, the last save failed at C', failedAt('C'), true],
    ['reversed, the last save failed at S', failedAt('S'), false],
  ];
  const rows = states.flatMap((state) => WAYS.map((way) => [...state, way] as const));

  it.each(rows)('%s (%o, "Don\'t save": %s): %s', async (_name, prepare, offered, way) => {
    const ops: string[] = [];
    const w = await world({
      other: true,
      wrap: (a) =>
        new Proxy(a, {
          get: (target, key) => {
            const member = Reflect.get(target, key) as unknown;

            if (typeof member !== 'function' || key === 'join') {
              return member;
            }

            return (...args: unknown[]) => {
              ops.push(`${String(key)} ${String(args[0])}`);

              return (member as (...a: unknown[]) => unknown).apply(target, args);
            };
          },
        }),
    });

    // the control: the log sees what the session does
    expect(ops.length).toBeGreaterThan(0);
    await prepare(w);
    ops.length = 0;
    go(w, way);
    // no wait of any kind before this line
    expect(leaveQ(w)).toEqual({
      name: 'Orders',
      error: null,
      ...(offered ? {} : { hasHalfSavedLink: true }),
    });
    expect(snapshot(w).isBusy).toBe(false);
    await calm();
    expect(ops).toEqual([]);
    expect(timesDone(w, way)).toBe(0);
  });
});

describe('S-26: the open question changes by itself when the save under it ends', () => {
  it.each(WAYS)('%s', async (way) => {
    const w = await world({ other: true });
    const questions = countQuestions(w);
    const disk = askedOver(w, way);

    disk.failing.add('S');
    save(w);
    await untilReal(() => expect(leaveQ(w)?.hasHalfSavedLink).toBe(true));
    expectHalfQuestion(w, 'S');
    disk.failing.clear();
    save(w);
    await untilReal(() => expect(leaveQ(w)?.hasHalfSavedLink).toBeUndefined());
    expect(leaveQ(w)).toEqual({ name: 'Orders', error: null });
    expect(questions.asked).toBe(1);
    expect(timesDone(w, way)).toBe(0);
  });

  it('the window', async () => {
    const w = await world();
    const disk = diskOf(w);

    reverse(w);
    const closing = closeWindow(w);

    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    disk.failing.add('S');
    save(w);
    await untilReal(() => expect(closing.guard.getState().hasHalfSavedLink).toBe(true));
    expect(closing.guard.getState()).toMatchObject({ open: true, isBusy: false });
    expect(reasonPath(closing.guard.getState().error)).toBe(w.sAbs);
    disk.failing.clear();
    save(w);
    await untilReal(() => expect(closing.guard.getState().hasHalfSavedLink).toBeUndefined());
    expect(closing.guard.getState()).toEqual({ open: true, isBusy: false, error: null });
    expect(closing.decided()).toBe(false);
  });
});

describe('a save under the question that goes through whole', () => {
  const rows = (['save', 'discard', 'cancel'] as const).flatMap((answer) =>
    WAYS.map((way) => [answer, way] as const),
  );

  it.each(rows)(
    'the question stays, with three buttons and no reason; %s, %s',
    async (answer, way) => {
      const w = await world({ other: true });
      const disk = askedOver(w, way);

      save(w);
      await untilReal(() => expect(status(w)).toBe('saved'));
      await calm();
      expect(leaveQ(w)).toEqual({ name: 'Orders', error: null });
      expect(timesDone(w, way)).toBe(0);
      w.session.answerLeave(answer);

      if (answer === 'cancel') {
        await calm();
      } else {
        await untilReal(() => expect(timesDone(w, way)).toBe(1));
      }

      expect(timesDone(w, way)).toBe(answer === 'cancel' ? 0 : 1);
      expect(leaveQ(w)).toBeNull();
      expect(disk.written.filter((p) => p === 'C' || p === 'S')).toEqual(['C', 'S']);
      expect(await direction(w)).toEqual(REVERSED);
    },
  );

  it.each(['save', 'discard', 'cancel'] as const)('the window; %s', async (answer) => {
    const w = await world();
    const disk = diskOf(w);

    reverse(w);
    const closing = closeWindow(w);

    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    save(w);
    await untilReal(() => expect(status(w)).toBe('saved'));
    await calm();
    expect(closing.guard.getState()).toEqual({ open: true, isBusy: false, error: null });
    closing.guard.answer(answer);
    await closing.done;
    expect(closing.closed()).toBe(answer !== 'cancel');
    expect(disk.written.filter((p) => p === 'C' || p === 'S')).toEqual(['C', 'S']);
    expect(await direction(w)).toEqual(REVERSED);
  });
});

describe('the writes held by "Don\'t save" start again wherever the schema stays open', () => {
  /** The schema that stayed is an ordinary one: "Save" writes it, and so does the timer after an edit. */
  async function savesAsUsual(w: World) {
    renameNode(w, 'By hand');
    save(w);
    await untilReal(() => expect(status(w)).toBe('saved'));
    expect(await nameOnDisk(w)).toBe('By hand');
    w.settings.autosave = true;
    renameNode(w, 'By the timer');
    await pass(AUTOSAVE_DELAY_MS);
    await untilReal(() => expect(status(w)).toBe('saved'));
    expect(await nameOnDisk(w)).toBe('By the timer');
    expect((await direction(w)).agree).toBe(true);
  }

  it.each(WAYS)('%s: asked again because of half, twice, then "Cancel"', async (way) => {
    const w = await world({ other: true });

    fakeClock();
    const disk = askedOver(w, way);

    for (let i = 0; i < 2; i += 1) {
      const held = disk.hold('C');

      save(w);
      await held.reached;
      disk.failing.add('S');
      w.session.answerLeave('discard');
      held.release();
      await untilReal(() => expect(leaveQ(w)?.hasHalfSavedLink).toBe(true));
      w.session.answerLeave('cancel');
      disk.failing.clear();

      if (i === 0) {
        // back to a question with three buttons
        save(w);
        await untilReal(() => expect(status(w)).toBe('saved'));
        reverse(w);
        go(w, way);
        expect(leaveQ(w)).toEqual({ name: 'Orders', error: null });
      }
    }

    expect(half(w)).toBe(true);
    await savesAsUsual(w);
  });

  it.each(['asked again, then "Cancel"', 'the close failed', 'closed anyway, the close failed'])(
    'the window: %s',
    async (how) => {
      const w = await world();

      fakeClock();
      const disk = diskOf(w);

      reverse(w);
      const closing = closeWindow(w);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      const held = disk.hold('C');

      save(w);
      await held.reached;

      if (how.startsWith('asked')) {
        disk.failing.add('S');
      }

      closing.guard.answer('discard');

      if (how.startsWith('closed anyway')) {
        await pass(CLOSE_WAIT_LIMIT_MS);
        closing.guard.answer('discard');
        await pass(0);
        expect(closing.closed()).toBe(true);
        closing.guard.onCloseFailed();
        held.release();
      } else {
        held.release();

        if (how.startsWith('asked')) {
          await untilReal(() => expect(closing.guard.getState().hasHalfSavedLink).toBe(true));
          closing.guard.answer('cancel');
          await closing.done;
          expect(closing.closed()).toBe(false);
          disk.failing.clear();
        } else {
          await closing.done;
          expect(closing.closed()).toBe(true);
          expect(await direction(w)).toEqual(REVERSED);
          // the window that could not be closed: the platform tells the guard
          closing.guard.onCloseFailed();
        }
      }

      await untilReal(() => expect(status(w)).not.toBe('saving'));
      await savesAsUsual(w);
    },
  );

  it('the window: asked again, the answer "Save", the close failed: the hold is lifted once', async () => {
    const w = await world();

    fakeClock();
    const disk = diskOf(w);

    reverse(w);
    const closing = closeWindow(w);

    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    const held = disk.hold('C');

    save(w);
    await held.reached;
    disk.failing.add('S');
    closing.guard.answer('discard');
    held.release();
    await untilReal(() => expect(closing.guard.getState().hasHalfSavedLink).toBe(true));
    disk.failing.clear();
    closing.guard.answer('save');
    await closing.done;
    expect(closing.closed()).toBe(true);
    closing.guard.onCloseFailed();
    await savesAsUsual(w);
  });
});

describe('Delete while a way out is under way', () => {
  const REMOVED = 'orders';
  const remove = (w: World) => editor(w).dispatch({ type: 'removeNodes', ids: [REMOVED] });
  const has = (w: World) => editor(w).schema.nodes.some((n) => n.id === REMOVED);

  it.each([
    ['a node', { type: 'removeNodes', ids: [REMOVED] }],
    ['an edge', { type: 'removeEdges', ids: ['in'] }],
    ['nodes and edges', { type: 'removeSelection', nodes: [REMOVED], edges: ['in'] }],
  ] as const)(
    'takes nothing during the wait, and works again after the refusal: %s',
    async (_what, command) => {
      const w = await world({ other: true });
      const { disk, held } = await heldSave(w, 'C');
      const ids = () => {
        const { nodes, edges } = editor(w).schema;

        return [...nodes, ...edges].map((x) => x.id);
      };

      const before = ids();

      w.session.leave();
      editor(w).dispatch(command);
      expect(ids()).toEqual(before);
      disk.failing.add('C');
      held.release();
      await untilReal(() => expect(leaveQ(w)).not.toBeNull());
      w.session.answerLeave('cancel');
      editor(w).dispatch(command);
      expect(ids().length).toBeLessThan(before.length);
    },
  );

  it('takes nothing while the answer "Don\'t save" waits', async () => {
    const w = await world();
    const disk = askedOver(w, 'leave');
    const held = disk.hold('C');

    save(w);
    await held.reached;
    w.session.answerLeave('discard');
    remove(w);
    expect(has(w)).toBe(true);
    held.release();
    await untilReal(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
    expect(has(w)).toBe(true);
  });

  it('neither a second way out nor a refused creation lets Delete in while the way out waits', async () => {
    const w = await world({ other: true });
    const questions = countQuestions(w);
    const { held } = await heldSave(w, 'C');

    w.session.leave();
    remove(w);
    expect(has(w)).toBe(true);
    w.session.select(w.otherId!);
    remove(w);
    expect(has(w)).toBe(true);
    const refused = w.session.create('Refused');

    remove(w);
    expect(has(w)).toBe(true);
    expect((await refused).ok).toBe(false);
    await calm();
    remove(w);
    expect(has(w)).toBe(true);
    expect(w.open().schemaId).toBe(w.id);
    held.release();
    // the schema chosen after "to the projects" opens (SSD-949, FR-10), so what became of the node is read in the file
    await untilReal(() => expect(timesDone(w, 'select')).toBe(1));
    await calm();
    expect(w.open().schemaId).toBe(w.otherId);
    expect(w.onLeave).not.toHaveBeenCalled();
    expect(questions.asked).toBe(0);
    const onDisk = JSON.parse(await fs.readFile(w.sAbs, 'utf8')) as SchemaFile;

    expect(onDisk.nodes.map((n) => n.id)).toContain(REMOVED);
    expect(await direction(w)).toEqual(REVERSED);
    expect(await fs.readFile(w.mAbs, 'utf8')).not.toContain('Refused');
  });

  it('works on the schema that opened, and on the one that stayed when the other did not open', async () => {
    const w = await world({ other: true, third: true });

    w.a.failRead = (p) => p.includes('/schemas/') && p !== w.sAbs && p !== w.cAbs;
    w.session.select(w.otherId!);
    await untilReal(() => expect(snapshot(w).notice).not.toBeNull());
    await untilReal(() => expect(snapshot(w).isBusy).toBe(false));
    remove(w);
    expect(has(w)).toBe(false);
    save(w);
    await untilReal(() => expect(status(w)).toBe('saved'));
    w.a.failRead = null;
    w.session.select(w.otherId!);
    await untilReal(() => expect(timesDone(w, 'select')).toBe(1));
    await untilReal(() => expect(snapshot(w).isBusy).toBe(false));
    const added = { id: 'added', type: 'cache', name: 'added', position: { x: 0, y: 0 } } as const;

    editor(w).dispatch({ type: 'addNode', args: added });
    expect(editor(w).schema.nodes.map((n) => n.id)).toContain('added');
    editor(w).dispatch({ type: 'removeNodes', ids: ['added'] });
    expect(editor(w).schema.nodes.map((n) => n.id)).not.toContain('added');
  });
});

describe('the answer comes at the very end of the save', () => {
  // The held write fails without touching the disk, so its end is only microtasks away: each step of it gets
  // the answer once.
  const steps = Array.from({ length: 40 }, (_, i) => i);

  it('"Don\'t save" at any microtask after a failure at S: no way out over half, and the question says so', async () => {
    let early = 0;

    for (const step of steps) {
      const w = await world();
      const disk = askedOver(w, 'leave');
      const held = disk.hold('S');

      save(w);
      await held.reached;
      disk.failing.add('S');
      held.release();

      for (let i = 0; i < step; i += 1) {
        await Promise.resolve();
      }

      if (leaveQ(w)?.hasHalfSavedLink !== true) {
        early += 1;
      }

      w.session.answerLeave('discard');
      await calm();
      expect(w.onLeave, `step ${step}`).not.toHaveBeenCalled();
      expectHalfQuestion(w, 'S');
      expect(snapshot(w).isBusy).toBe(false);
    }

    // the control: some of the answers came before the question had changed, and some after
    expect(early).toBeGreaterThan(0);
    expect(early).toBeLessThan(steps.length);
  }, 60_000);

  it('the same for the window', async () => {
    let early = 0;

    for (const step of steps) {
      const w = await world();
      const disk = diskOf(w);

      reverse(w);
      const closing = closeWindow(w);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      const held = disk.hold('S');

      save(w);
      await held.reached;
      disk.failing.add('S');
      held.release();

      for (let i = 0; i < step; i += 1) {
        await Promise.resolve();
      }

      if (closing.guard.getState().hasHalfSavedLink !== true) {
        early += 1;
      }

      closing.guard.answer('discard');
      await calm();
      expect(closing.decided(), `step ${step}`).toBe(false);
      expect(closing.guard.getState()).toMatchObject({
        open: true,
        isBusy: false,
        hasHalfSavedLink: true,
      });
      expect(reasonPath(closing.guard.getState().error)).toBe(w.sAbs);
    }

    expect(early).toBeGreaterThan(0);
    expect(early).toBeLessThan(steps.length);
  }, 60_000);
});
