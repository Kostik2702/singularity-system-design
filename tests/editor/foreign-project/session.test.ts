// @vitest-environment node
// What the person at the window can do when the folder holds another project, and when the own one is back. The
// creation dialog is in create-dialog.test.tsx, the rest of the gestures in tests/e2e/save/foreign-project.spec.ts.
import { afterEach, describe, expect, it } from 'vitest';
import { listProjects } from '@/storage/projects';
import { Tap, SCHEMA_X, SCHEMA_Z, ok } from '@tests/storage/stale-project/support';
import {
  KINDS,
  MANIFEST,
  NEW_ID,
  CONTRACTS_PATH_X,
  cleanup,
  treeOf,
} from '@tests/storage/foreign-project/support';
import { FORWARD, REVERSED, createRoom, until } from './room';

afterEach(cleanup);
const MISMATCH = 'project_mismatch';

/** Longer than two autosaves (1 s each). */
function twoAutosaves() {
  return new Promise<void>((resolve) => setTimeout(resolve, 2300));
}

const BROKEN = '<<<<<<< HEAD\n{"was": "mine"}';

describe('contracts written at the moment of the swap are not taken for saved', () => {
  it.each([
    ['before the empty file is written', { op: 'writeText', path: CONTRACTS_PATH_X, nth: 1 }],
    ['before the second reading of project.json', { op: 'readText', path: MANIFEST, nth: 2 }],
  ] as const)('the folder is swapped %s', async (_label, { op, path, nth }) => {
    const room = await createRoom();

    await room.world.put(CONTRACTS_PATH_X, BROKEN);
    const screen = await room.start();

    await screen.open().contracts.enter();
    expect(screen.editor().contracts.kind).toBe('blocked');
    screen.storage.before({ op, ends: path, nth }, room.swap);
    const refused = await screen
      .open()
      .contracts.startOver()
      .then(
        () => 'done',
        (error: unknown) => screen.codeOf(error),
      );

    expect(refused).toBe(MISMATCH);
    expect(screen.editor().contracts.kind).toBe('blocked');
    await room.back();
    const copies = async () =>
      (await room.world.names()).filter((name) => name.endsWith('.bak.json'));

    expect(await copies()).toHaveLength(1);
    expect(await screen.open().contracts.startOver()).not.toBeNull();
    expect(screen.editor().contracts.kind).toBe('ready');
    // The empty file of the refused start may get a copy of its own, the broken one has exactly one
    const kept = await Promise.all(
      (await copies()).map((copy) => room.world.get(`schemas/${copy}`)),
    );

    expect(kept.filter((content) => content === BROKEN)).toHaveLength(1);

    // The swap before the write left the broken file in place: its copy is taken again, not made anew
    if (op === 'writeText') {
      expect(kept).toHaveLength(1);
    }

    expect(JSON.parse(await room.world.get(CONTRACTS_PATH_X))).toEqual({
      formatVersion: 1,
      schemaId: SCHEMA_X.id,
      edges: {},
    });
  });
});

describe('the question of a way out names the reason', () => {
  it.each(['the projects', 'Z'])('autosave on: the way to %s', async (where) => {
    const room = await createRoom('memory', { autosave: true });
    const screen = await room.start();

    await room.swap();
    screen.move(40);

    if (where === 'Z') {
      screen.session.select(SCHEMA_Z.id);
    } else {
      screen.session.leave();
    }

    const question = await screen.asked();

    expect(screen.codeOf(question.error)).toBe(MISMATCH);
    expect(question.hasHalfSavedLink ?? false).toBe(false);
    await room.intact();
  });

  it.each([true, false])('the window is closed, autosave %s', async (autosave) => {
    const room = await createRoom('memory', { autosave });
    const screen = await room.start();

    await room.swap();
    screen.move(40);
    const closing = screen.close();
    let state = await screen.closing();

    if (!autosave) {
      expect(state.error).toBeNull();
      screen.guard.answer('save');
      await until(() => expect(screen.guard.getState().error).not.toBeNull());
      state = await screen.closing();
    }

    expect(screen.codeOf(state.error)).toBe(MISMATCH);
    expect(state.hasHalfSavedLink ?? false).toBe(false);
    await room.intact();
    screen.guard.answer('cancel');
    await closing.done;
    expect(closing.stopped()).toBe(true);
    expect(screen.editor().schema.layout.nodes.n_1).toMatchObject({ x: 40 });
  });
});

describe.each(KINDS)('the folder came back, nothing is opened anew: %s', (kind) => {
  it.each(['presses Save', 'moves one more node'])('the person %s', async (what) => {
    const room = await createRoom(kind, { autosave: true });
    const screen = await room.start();

    await screen.open().contracts.enter();
    const files = Object.keys(await room.now()).sort();
    const list = screen.list();

    await room.swap();
    screen.move(40);
    screen.retitle('edited');
    await until(() => expect(screen.status()).toBe('error'));
    expect(screen.failure()).toBe(MISMATCH);
    expect(screen.editor().schema.layout.nodes.n_1).toMatchObject({ x: 40 });
    await room.intact();
    await room.back();

    if (what === 'presses Save') {
      await screen.save();
    } else {
      screen.move(55);
    }

    await until(() => expect(screen.status()).toBe('saved'));
    expect([screen.failure(), screen.session.unsavedWork.operationError()]).toEqual([null, null]);
    const written = { node: await room.nodeOnDisk(), title: await room.titleOnDisk() };

    expect(written).toEqual({ node: what === 'presses Save' ? 40 : 55, title: 'edited' });
    expect(Object.keys(await room.now()).sort()).toEqual(files);
    expect(screen.list()).toEqual(list);
    expect((await room.world.raw()).id).toBe('prj_1');
    expect(await treeOf(room.inner, room.inner.join(room.root, 'proj-new'))).toEqual(room.theirs);
    await room.world.healthy();
  });
});

describe.each(KINDS)('"Don\'t save" lets go and nothing is written after it: %s', (kind) => {
  it.each(['to the projects', 'and closes the window'])('the person goes %s', async (way) => {
    const room = await createRoom(kind, { autosave: true });
    const screen = await room.start();

    await room.swap();
    const old = await treeOf(room.inner, room.aside);

    screen.move(40);

    if (way === 'to the projects') {
      screen.session.leave();
      await screen.asked();
      screen.session.answerLeave('discard');
      await until(() => expect(screen.onLeave).toHaveBeenCalledTimes(1));
      screen.session.dispose();
      const list = ok(await listProjects(new Tap(room.inner), room.root));
      const shown = list.map((project) => ('error' in project ? project.dir : project.manifest));

      expect(shown).toContainEqual(
        expect.objectContaining({
          id: NEW_ID,
          name: 'Proj',
          updatedAt: '2026-06-02T00:00:00.000Z',
        }),
      );
    } else {
      const closing = screen.close();

      await screen.closing();
      screen.guard.answer('discard');
      await closing.done;
      expect(closing.stopped()).toBe(false);
    }

    await twoAutosaves();
    await room.intact();
    expect(await treeOf(room.inner, room.aside)).toEqual(old);
  });
});

describe('a refusal does not change the list of the window', () => {
  type Screen = Awaited<ReturnType<Awaited<ReturnType<typeof createRoom>>['start']>>;
  const acts: Record<string, (screen: Screen) => Promise<{ ok: boolean; error?: unknown }>> = {
    'creates W': (screen) => screen.session.create('w'),
    'renames Z': (screen) => screen.session.rename(SCHEMA_Z.id, 'New'),
    'deletes Z': (screen) => screen.session.remove(SCHEMA_Z.id),
  };

  it.each(Object.keys(acts))('the person %s', async (what) => {
    const room = await createRoom();
    const screen = await room.start();
    const list = screen.list();

    await room.swap();
    expect(await acts[what]!(screen)).toMatchObject({ ok: false, error: { code: MISMATCH } });
    expect(screen.list()).toEqual(list);
    expect(screen.open().schemaId).toBe(SCHEMA_X.id);
    expect(screen.status()).toBe('saved');
    await room.intact();
    screen.session.leave();
    await until(() => expect(screen.onLeave).toHaveBeenCalledTimes(1));
    expect(screen.question()).toBeNull();
    await room.back();
    const again = await room.start();

    expect(again.list()).toEqual(list);
    expect(await acts[what]!(again)).toEqual({ ok: true });
    const names = (await room.world.entries()).map((entry) => entry.name);

    expect(names).toEqual(
      { 'creates W': ['x', 'z', 'w'], 'renames Z': ['x', 'New'], 'deletes Z': ['x'] }[what],
    );
  });
});

describe('a reversal and the folder of another project', () => {
  const reversed = async (autosave = false) => {
    const room = await createRoom('memory', { autosave });
    const screen = await room.start();

    await screen.open().contracts.enter();
    expect(await room.pair()).toEqual(FORWARD);

    return { room, reversedScreen: screen };
  };

  /** The contracts and the date are written into the own folder, the schema is not yet. */
  const half = async (autosave = false) => {
    const { room, reversedScreen } = await reversed(autosave);

    reversedScreen.storage.log = [];
    reversedScreen.storage.before({ op: 'readText', ends: MANIFEST, nth: 3 }, room.swap);
    reversedScreen.reverse();

    if (autosave) {
      await until(() => expect(reversedScreen.status()).toBe('error'));
    } else {
      await reversedScreen.save();
    }

    expect(
      reversedScreen.storage.log.map(
        (call) => `${call.op} ${call.path.slice(room.dir.length + 1)}`,
      ),
    ).toEqual([
      'readText project.json',
      'readBytes schemas/x.json',
      `fileMark ${CONTRACTS_PATH_X}`,
      `writeText ${CONTRACTS_PATH_X}`,
      `fileMark ${CONTRACTS_PATH_X}`,
      'readText project.json',
      'writeText project.json',
      'readText project.json',
    ]);
    expect(reversedScreen.status()).toBe('error');
    expect(reversedScreen.failure()).toBe(MISMATCH);
    expect(reversedScreen.editor().hasHalfSavedLink).toBe(true);
    await room.intact();

    return { room, reversedScreen };
  };

  it('swapped before the save: not even half of it is written', async () => {
    const { room, reversedScreen } = await reversed();

    reversedScreen.reverse();
    await room.swap();
    await reversedScreen.save();
    expect(reversedScreen.status()).toBe('error');
    expect(reversedScreen.editor().hasHalfSavedLink).toBe(false);
    expect(reversedScreen.editor().schema.edges[0]!.from).toEqual({ node: 'n_2' });
    await room.intact();
    reversedScreen.session.leave();
    const question = await reversedScreen.asked();

    expect(question.hasHalfSavedLink ?? false).toBe(false);
    reversedScreen.session.answerLeave('cancel');
    await until(() => expect(reversedScreen.question()).toBeNull());
    await room.back();
    expect(await room.pair()).toEqual(FORWARD);
    await reversedScreen.save();
    expect(reversedScreen.status()).toBe('saved');
    expect(await room.pair()).toEqual(REVERSED);
  });

  it('swapped between its halves: the folder comes back and the other half follows', async () => {
    const { room, reversedScreen } = await half();

    // Autosave off: the question is asked before a write is tried, the reason comes with "Save"
    reversedScreen.session.leave();
    expect((await reversedScreen.asked()).error).toBeNull();
    reversedScreen.session.answerLeave('save');
    await until(() =>
      expect(reversedScreen.session.getSnapshot().notice).toEqual({ kind: 'unsaved' }),
    );
    expect(reversedScreen.failure()).toBe(MISMATCH);
    expect(reversedScreen.onLeave).not.toHaveBeenCalled();
    reversedScreen.session.leave();
    await reversedScreen.asked();
    reversedScreen.session.answerLeave('cancel');
    await until(() => expect(reversedScreen.question()).toBeNull());
    expect(reversedScreen.editor().schema.edges[0]!.from).toEqual({ node: 'n_2' });
    await room.back();
    // What lies there now is the half: the contracts turned, the schema not
    expect(await room.pair()).toEqual({ from: 'n_1', side: { to: 'A' } });
    await reversedScreen.save();
    const saved = { status: reversedScreen.status(), pair: await room.pair() };

    expect(saved).toEqual({ status: 'saved', pair: REVERSED });
    reversedScreen.session.leave();
    await until(() => expect(reversedScreen.onLeave).toHaveBeenCalledTimes(1));
    expect(reversedScreen.question()).toBeNull();
  });

  it('the half is not forgotten: the own folder came back and cannot be written', async () => {
    const { room, reversedScreen } = await half();

    await room.back();
    reversedScreen.storage.break('writeText', SCHEMA_X.file);
    await reversedScreen.save();
    expect(reversedScreen.failure()).toBe('io');
    reversedScreen.session.leave();
    expect((await reversedScreen.asked()).hasHalfSavedLink).toBe(true);
    reversedScreen.session.answerLeave('discard');
    expect(reversedScreen.onLeave).not.toHaveBeenCalled();
    expect(reversedScreen.question()).not.toBeNull();
  });

  it.each(['to the projects', 'and closes the window', 'to Z'])(
    'half of it does not lock the person in: the way out %s',
    async (way) => {
      const { room, reversedScreen } = await half();

      if (way === 'and closes the window') {
        const closing = reversedScreen.close();
        const state = await reversedScreen.closing();

        expect(state.hasHalfSavedLink ?? false).toBe(false);
        // The reason is told once "Save" was tried under the question
        reversedScreen.guard.answer('save');
        await until(() => expect(reversedScreen.guard.getState().error).not.toBeNull());
        expect(reversedScreen.codeOf((await reversedScreen.closing()).error)).toBe(MISMATCH);
        expect(reversedScreen.guard.getState().hasHalfSavedLink ?? false).toBe(false);
        reversedScreen.guard.answer('discard');
        await closing.done;
        expect(closing.stopped()).toBe(false);
      } else {
        if (way === 'to Z') {
          reversedScreen.session.select(SCHEMA_Z.id);
        } else {
          reversedScreen.session.leave();
        }

        const question = await reversedScreen.asked();

        expect(question.hasHalfSavedLink ?? false).toBe(false);
        reversedScreen.session.answerLeave('discard');

        if (way === 'to Z') {
          await until(() => expect(reversedScreen.question()).toBeNull());
        } else {
          await until(() => expect(reversedScreen.onLeave).toHaveBeenCalledTimes(1));
        }
      }

      await twoAutosaves();
      await room.intact();
    },
  );

  it('autosave on: the question has the reason at once and lets go', async () => {
    const { room, reversedScreen } = await half(true);

    reversedScreen.session.leave();
    const question = await reversedScreen.asked();

    expect(reversedScreen.codeOf(question.error)).toBe(MISMATCH);
    expect(question.hasHalfSavedLink ?? false).toBe(false);
    reversedScreen.session.answerLeave('discard');
    await until(() => expect(reversedScreen.onLeave).toHaveBeenCalledTimes(1));
    await twoAutosaves();
    await room.intact();
  });
});
