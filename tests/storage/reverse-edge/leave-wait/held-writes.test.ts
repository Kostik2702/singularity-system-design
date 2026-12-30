// The writes "Don't save" holds back: they stay off on the way out and start again where the schema stays open.
import { promises as fs } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { advanceTime } from '@/storage/testing/tasks';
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
  type Way,
  type World,
} from '@tests/storage/reverse-edge/support';
import { openState } from '@tests/storage/reverse-edge/open-state';
import {
  CLOSE_WAIT_LIMIT_MS,
  AUTOSAVE_DELAY_MS,
  STRAIGHT,
  REVERSED,
  snapshot,
  status,
  save,
  renameNode,
  nameInEditor,
  nameOnDisk,
  fakeClock,
  heldSave,
  askedOver,
  expectHalfQuestion,
} from './way-out';

afterEach(() => vi.useRealTimers());

async function expectAutosaveOnNextEdit(world: World) {
  // The lead's decision: autosave waits for the next edit
  world.adapter.writes.length = 0;
  await advanceTime(AUTOSAVE_DELAY_MS * 5);
  await calm();
  expect(world.adapter.writes).toEqual([]);
  renameNode(world, 'The next edit');
  await advanceTime(AUTOSAVE_DELAY_MS - 1);
  await calm();
  expect(world.adapter.writes).toEqual([]);
  await advanceTime(1);
  await untilReal(() => expect(status(world)).toBe('saved'));
  expect(await direction(world)).toEqual(REVERSED);
  expect(await nameOnDisk(world)).toBe('The next edit');
}

describe('the changes given up are not written while the next schema opens', () => {
  /** Autosave on; the save failed at the contracts, the question is open, one more edit came in under it. */
  async function givenUp(way: Way) {
    const world = await createWorld({ autosave: true, hasOtherSchema: true });

    fakeClock();
    const disk = diskOf(world);

    disk.failing.add('C');
    reverse(world);
    await advanceTime(AUTOSAVE_DELAY_MS);
    await untilReal(() => expect(status(world)).toBe('error'));
    go(world, way);
    await untilReal(() => expect(leaveQuestionOf(world)?.error).toBeInstanceOf(Error));
    renameNode(world, 'Under the question');
    disk.failing.clear();

    return { world, disk };
  }

  /** Holds the reading of the other schema and the writing of the new one; `fail` makes it fail. */
  function holdOther(world: World) {
    let release = () => {};
    let reach = () => {};
    const reached = new Promise<void>((resolve) => {
      reach = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const isOther = (path: string) =>
      path.includes('/schemas/') &&
      path !== world.schemaAbsolutePath &&
      path !== world.contractsAbsolutePath;
    const wait = async (path: string) => {
      if (!isOther(path)) {
        return;
      }

      reach();
      await gate;
    };

    const { beforeWrite, failWrite } = world.adapter;

    world.adapter.beforeRead = wait;

    world.adapter.beforeWrite = async (path) => {
      await beforeWrite?.(path);
      await wait(path);
    };

    return {
      reached,
      release,
      fail: () => {
        world.adapter.failRead = isOther;
        world.adapter.failWrite = (path) => isOther(path) || failWrite?.(path) === true;
        release();
      },
    };
  }

  it('the other schema opens: the old files hold the straight pair', async () => {
    const { world } = await givenUp('select');
    const other = holdOther(world);
    const before = await bytes(world);

    world.adapter.writes.length = 0;
    world.session.answerLeave('discard');
    await other.reached;
    await advanceTime(3000);
    save(world); // Ctrl+S works under any window (shortcuts.ts)
    await calm();
    expect(world.adapter.writes).toEqual([]);
    other.release();
    await untilReal(() => expect(timesDone(world, 'select')).toBe(1));
    await advanceTime(3000);
    await calm();
    expect(world.adapter.writes).toEqual([]);
    expect(await bytes(world)).toEqual(before);
    expect(await direction(world)).toEqual(STRAIGHT);
  });

  it('the screen goes away meanwhile (a render failure): its last save writes nothing either', async () => {
    const { world } = await givenUp('select');
    const other = holdOther(world);

    world.adapter.writes.length = 0;
    world.session.answerLeave('discard');
    await other.reached;
    world.session.dispose();
    await advanceTime(3000);
    await calm();
    expect(world.adapter.writes).toEqual([]);
    other.release();
    await calm();
    expect(world.adapter.writes).toEqual([]);
    expect(await direction(world)).toEqual(STRAIGHT);
  });

  it.each(['select', 'create'] as const)(
    '%s fails: the old schema stays unsaved and is saved as usual',
    async (way) => {
      const { world } = await givenUp(way);
      const other = holdOther(world);

      world.adapter.writes.length = 0;
      world.session.answerLeave('discard');
      await other.reached;
      await advanceTime(3000);
      await calm();
      expect(world.adapter.writes).toEqual([]);
      other.fail();
      await untilReal(() => expect(snapshot(world).notice).not.toBeNull());
      await untilReal(() => expect(snapshot(world).isBusy).toBe(false));
      expect(world.open().schemaId).toBe(world.id);
      expect(nameInEditor(world)).toBe('Under the question');
      expect(world.session.unsavedWork.hasUnsavedChanges()).toBe(true);
      await expectAutosaveOnNextEdit(world);
    },
  );
});

describe('autosave is switched while the save runs', () => {
  async function switchedOff() {
    const world = await createWorld({ autosave: true });

    fakeClock();
    const disk = diskOf(world);
    const questions = countQuestions(world);
    const held = disk.hold('C');

    reverse(world);
    await advanceTime(AUTOSAVE_DELAY_MS);
    await held.reached;
    world.settings.autosave = false;
    openState(world).undo();
    world.session.leave();
    await calm();
    expect(questions.asked).toBe(0);

    return { world, disk, held, questions };
  }

  it('off: no write is added, the question has the note, no reason and no "Don\'t save"; "Save" makes the pair', async () => {
    const { world, disk, held, questions } = await switchedOff();

    held.release();
    await untilReal(() => expect(leaveQuestionOf(world)).not.toBeNull());
    await advanceTime(AUTOSAVE_DELAY_MS * 3);
    await calm();
    expect(disk.written).toEqual(['C', 'C-stamp']);
    expectHalfQuestion(world, null);
    expect(world.onLeave).not.toHaveBeenCalled();
    world.session.answerLeave('save');
    await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(questions.asked).toBe(1);
    expect(await direction(world)).toEqual(STRAIGHT);
  });

  it('on again while it waits: no question, the straight pair, the way out is done', async () => {
    const { world, held, questions } = await switchedOff();

    world.settings.autosave = true;
    held.release();
    await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(questions.asked).toBe(0);
    expect(await direction(world)).toEqual(STRAIGHT);
  });
});

describe('the writes held by "Don\'t save" start again wherever the schema stays open', () => {
  /** The schema that stayed is an ordinary one: "Save" writes it, and so does the timer after an edit. */
  async function savesAsUsual(world: World) {
    renameNode(world, 'By hand');
    save(world);
    await untilReal(() => expect(status(world)).toBe('saved'));
    expect(await nameOnDisk(world)).toBe('By hand');
    world.settings.autosave = true;
    renameNode(world, 'By the timer');
    await advanceTime(AUTOSAVE_DELAY_MS);
    await untilReal(() => expect(status(world)).toBe('saved'));
    expect(await nameOnDisk(world)).toBe('By the timer');
    expect((await direction(world)).agree).toBe(true);
  }

  it.each(WAYS)('%s: asked again because of half, twice, then "Cancel"', async (way) => {
    const world = await createWorld({ hasOtherSchema: true });

    fakeClock();
    const disk = askedOver(world, way);

    for (let i = 0; i < 2; i += 1) {
      const held = disk.hold('C');

      save(world);
      await held.reached;
      disk.failing.add('S');
      world.session.answerLeave('discard');
      held.release();
      await untilReal(() => expect(leaveQuestionOf(world)?.hasHalfSavedLink).toBe(true));
      world.session.answerLeave('cancel');
      disk.failing.clear();

      if (i === 0) {
        // Back to a question with three buttons
        save(world);
        await untilReal(() => expect(status(world)).toBe('saved'));
        reverse(world);
        go(world, way);
        expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null });
      }
    }

    expect(half(world)).toBe(true);
    await savesAsUsual(world);
  });

  it.each(['asked again, then "Cancel"', 'the close failed', 'closed anyway, the close failed'])(
    'the window: %s',
    async (how) => {
      const world = await createWorld();

      fakeClock();
      const disk = diskOf(world);

      reverse(world);
      const closing = closeWindow(world);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      const held = disk.hold('C');

      save(world);
      await held.reached;

      if (how.startsWith('asked')) {
        disk.failing.add('S');
      }

      closing.guard.answer('discard');

      if (how.startsWith('closed anyway')) {
        await advanceTime(CLOSE_WAIT_LIMIT_MS);
        closing.guard.answer('discard');
        await advanceTime(0);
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
          expect(await direction(world)).toEqual(REVERSED);
          // The window that could not be closed: the platform tells the guard
          closing.guard.onCloseFailed();
        }
      }

      await untilReal(() => expect(status(world)).not.toBe('saving'));
      await savesAsUsual(world);
    },
  );

  it('the window: asked again, the answer "Save", the close failed: the hold is lifted once', async () => {
    const world = await createWorld();

    fakeClock();
    const disk = diskOf(world);

    reverse(world);
    const closing = closeWindow(world);

    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    const held = disk.hold('C');

    save(world);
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
    await savesAsUsual(world);
  });
});

describe('Delete while a way out is under way', () => {
  const REMOVED = 'orders';
  const remove = (world: World) =>
    openState(world).dispatch({ type: 'removeNodes', ids: [REMOVED] });
  const has = (world: World) => openState(world).schema.nodes.some((node) => node.id === REMOVED);

  async function expectDeleteKeptOut(world: World) {
    world.session.leave();
    remove(world);
    expect(has(world)).toBe(true);
    world.session.select(world.otherId!);
    remove(world);
    expect(has(world)).toBe(true);
    const refused = world.session.create('Refused');

    remove(world);
    expect({
      hasNode: has(world),
      isCreated: (await refused).ok,
    }).toEqual({
      hasNode: true,
      isCreated: false,
    });
    await calm();
    remove(world);
    expect(has(world)).toBe(true);
    expect(world.open().schemaId).toBe(world.id);
  }

  it.each([
    ['a node', { type: 'removeNodes', ids: [REMOVED] }],
    ['an edge', { type: 'removeEdges', ids: ['in'] }],
    ['nodes and edges', { type: 'removeSelection', nodes: [REMOVED], edges: ['in'] }],
  ] as const)(
    'takes nothing during the wait, and works again after the refusal: %s',
    async (_what, command) => {
      const world = await createWorld({ hasOtherSchema: true });
      const { disk, held } = await heldSave(world, 'C');
      const ids = () => {
        const { nodes, edges } = openState(world).schema;

        return [...nodes, ...edges].map((element) => element.id);
      };

      const before = ids();

      world.session.leave();
      openState(world).dispatch(command);
      expect(ids()).toEqual(before);
      disk.failing.add('C');
      held.release();
      await untilReal(() => expect(leaveQuestionOf(world)).not.toBeNull());
      world.session.answerLeave('cancel');
      openState(world).dispatch(command);
      expect(ids().length).toBeLessThan(before.length);
    },
  );

  it('takes nothing while the answer "Don\'t save" waits', async () => {
    const world = await createWorld();
    const disk = askedOver(world, 'leave');
    const held = disk.hold('C');

    save(world);
    await held.reached;
    world.session.answerLeave('discard');
    remove(world);
    expect(has(world)).toBe(true);
    held.release();
    await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(has(world)).toBe(true);
  });

  it('neither a second way out nor a refused creation lets Delete in while the way out waits', async () => {
    const world = await createWorld({ hasOtherSchema: true });
    const questions = countQuestions(world);
    const { held } = await heldSave(world, 'C');

    await expectDeleteKeptOut(world);
    held.release();
    // The schema chosen after "to the projects" opens, so what became of the node is read in the file
    await untilReal(() => expect(timesDone(world, 'select')).toBe(1));
    await calm();
    expect(world.open().schemaId).toBe(world.otherId);
    expect(world.onLeave).not.toHaveBeenCalled();
    expect(questions.asked).toBe(0);
    const onDisk = JSON.parse(await fs.readFile(world.schemaAbsolutePath, 'utf8')) as SchemaFile;

    expect(onDisk.nodes.map((node) => node.id)).toContain(REMOVED);
    expect(await direction(world)).toEqual(REVERSED);
    expect(await fs.readFile(world.manifestAbsolutePath, 'utf8')).not.toContain('Refused');
  });

  it('works on the schema that opened, and on the one that stayed when the other did not open', async () => {
    const world = await createWorld({ hasOtherSchema: true, hasThirdSchema: true });

    world.adapter.failRead = (path) =>
      path.includes('/schemas/') &&
      path !== world.schemaAbsolutePath &&
      path !== world.contractsAbsolutePath;
    world.session.select(world.otherId!);
    await untilReal(() => expect(snapshot(world).notice).not.toBeNull());
    await untilReal(() => expect(snapshot(world).isBusy).toBe(false));
    remove(world);
    expect(has(world)).toBe(false);
    save(world);
    await untilReal(() => expect(status(world)).toBe('saved'));
    world.adapter.failRead = null;
    world.session.select(world.otherId!);
    await untilReal(() => expect(timesDone(world, 'select')).toBe(1));
    await untilReal(() => expect(snapshot(world).isBusy).toBe(false));
    const added = { id: 'added', type: 'cache', name: 'added', position: { x: 0, y: 0 } } as const;

    openState(world).dispatch({ type: 'addNode', args: added });
    expect(openState(world).schema.nodes.map((node) => node.id)).toContain('added');
    openState(world).dispatch({ type: 'removeNodes', ids: ['added'] });
    expect(openState(world).schema.nodes.map((node) => node.id)).not.toContain('added');
  });
});
