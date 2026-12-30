import { describe, expect, it, vi } from 'vitest';
import type { ProjectSession } from '@/common/types/features/editor/project-session';
import type { Project } from '@/common/types/storage/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createProjectSession } from './project-session';

function now() {
  return new Date(2020, 0, 2, 12);
}

function settleAll() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function state(session: ProjectSession) {
  return session.getSnapshot();
}

function opened(session: ProjectSession) {
  const current = state(session).session;

  if (current === null) {
    throw new Error('no open schema');
  }

  return current;
}

async function setup({ autosave = false } = {}) {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = await createProject(storage, { root: '/p', name: 'Chat' }, { now });

  if (!created.ok) {
    throw new Error('setup');
  }

  let project: Project = created.value;
  const ids: string[] = [];

  for (const name of ['Alpha', 'Beta']) {
    const next = await createSchema({ adapter: storage, project }, name, { now });

    if (!next.ok) {
      throw new Error('setup');
    }

    project = next.value.project;
    ids.push(next.value.schema.id);
  }

  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => autosave,
    onLeave,
  });

  session.start();
  await settleAll();

  return { storage, session, ids, onLeave };
}

/**
 * An edit, and then the flag the writer raises when the contracts file of a linked step is on disk and the
 * schema file is not (С-27). Set after the edit, because every dispatch recomputes it from the history.
 */
function editHalfSaved(session: ProjectSession) {
  const { store } = opened(session);

  store.getState().dispatch({ type: 'renameSchema', name: 'Edited' });
  store.setState({ hasHalfSavedLink: true });
}

function editPlain(session: ProjectSession) {
  return opened(session).store.getState().dispatch({ type: 'renameSchema', name: 'Edited' });
}

function writes(storage: ScriptedStorage) {
  return storage.log.filter((call) => call.op === 'writeText').length;
}

const ways = {
  leave: {
    start: (session: ProjectSession) => session.leave(),
    taken: (context: { onLeave: ReturnType<typeof vi.fn> }) =>
      context.onLeave.mock.calls.length === 1,
  },
  select: {
    start: (session: ProjectSession, ids: string[]) => session.select(ids[1]!),
    taken: (_: unknown, session: ProjectSession, ids: string[]) =>
      opened(session).schemaId === ids[1],
  },
  create: {
    start: (session: ProjectSession) => session.create('Gamma'),
    taken: (_: unknown, session: ProjectSession) =>
      state(session).project.manifest.schemas.length === 3,
  },
} as const;
const wayNames = Object.keys(ways) as (keyof typeof ways)[];

describe.each(wayNames)('%s with half of a linked step on disk (С-27)', (way) => {
  describe('autosave off', () => {
    it('asks with the flag, and writes nothing and takes nothing', async () => {
      const context = await setup();
      const { session, ids, storage } = context;

      editHalfSaved(session);
      const before = writes(storage);

      ways[way].start(session, ids);
      await settleAll();

      expect(state(session).leaveQuestion).toEqual({
        name: 'Alpha',
        error: null,
        hasHalfSavedLink: true,
      });
      expect(session.unsavedWork.hasHalfSavedLink?.()).toBe(true);
      expect(writes(storage)).toBe(before);
      expect(ways[way].taken(context, session, ids)).toBe(false);
    });

    it('"discard" is ignored, also when it comes without the button: the question and the session stay', async () => {
      const context = await setup();
      const { session, ids, storage } = context;
      const first = opened(session);

      editHalfSaved(session);
      ways[way].start(session, ids);
      await settleAll();
      const question = state(session).leaveQuestion;
      const before = writes(storage);

      session.answerLeave('discard');
      await settleAll();

      expect(state(session).leaveQuestion).toBe(question);
      expect(opened(session)).toBe(first);
      expect(ways[way].taken(context, session, ids)).toBe(false);
      expect(writes(storage)).toBe(before);
      expect(first.store.getState().hasHalfSavedLink).toBe(true);
    });

    it('"cancel" stays: nothing written, the flag held', async () => {
      const context = await setup();
      const { session, ids, storage } = context;
      const first = opened(session);

      editHalfSaved(session);
      ways[way].start(session, ids);
      await settleAll();
      const before = writes(storage);

      session.answerLeave('cancel');
      await settleAll();

      expect(state(session)).toMatchObject({ leaveQuestion: null, notice: null, isBusy: false });
      expect(opened(session)).toBe(first);
      expect(ways[way].taken(context, session, ids)).toBe(false);
      expect(writes(storage)).toBe(before);
      expect(first.store.getState().hasHalfSavedLink).toBe(true);
    });

    it('"save" that works takes the way, the flag is gone', async () => {
      const context = await setup();
      const { session, ids } = context;
      const first = opened(session);

      editHalfSaved(session);
      ways[way].start(session, ids);
      await settleAll();

      session.answerLeave('save');
      await settleAll();

      expect(state(session).leaveQuestion).toBeNull();
      expect(ways[way].taken(context, session, ids)).toBe(true);
      expect(first.store.getState().hasHalfSavedLink).toBe(false);
    });

    it('"save" that fails: the same question again, with the error and the flag, no notice, no way out', async () => {
      const context = await setup();
      const { session, ids, storage } = context;
      const first = opened(session);

      editHalfSaved(session);
      ways[way].start(session, ids);
      await settleAll();
      storage.failOn('writeText', { match: () => true, times: Infinity });

      session.answerLeave('save');
      await settleAll();

      const question = state(session).leaveQuestion;

      expect(question).toMatchObject({ name: 'Alpha', hasHalfSavedLink: true });
      expect(question?.error).toBeInstanceOf(Error);
      expect(state(session)).toMatchObject({ isBusy: false, notice: null });
      expect(opened(session)).toBe(first);
      expect(ways[way].taken(context, session, ids)).toBe(false);
    });

    it('"save" that fails and then works: the way is taken once, by the answer to the second question', async () => {
      const context = await setup();
      const { session, ids, storage } = context;

      editHalfSaved(session);
      const result = way === 'create' ? session.create('Gamma') : undefined;

      if (way !== 'create') {
        ways[way].start(session, ids);
      }

      await settleAll();
      storage.failOn('writeText', { match: () => true, times: 1 });

      session.answerLeave('save');
      await settleAll();
      expect(state(session).leaveQuestion?.hasHalfSavedLink).toBe(true);
      expect(ways[way].taken(context, session, ids)).toBe(false);
      // `create` keeps waiting for the answer to the second question
      let settled = false;

      void result?.then(() => {
        settled = true;
      });
      await settleAll();
      expect(settled).toBe(false);

      session.answerLeave('save');
      await settleAll();

      expect(state(session).leaveQuestion).toBeNull();
      expect(ways[way].taken(context, session, ids)).toBe(true);

      if (result !== undefined) {
        expect(await result).toEqual({ ok: true });
      }
    });
  });

  describe('autosave on', () => {
    it('a write that refuses: the question with the flag, not a quiet way out and not the usual question', async () => {
      const context = await setup({ autosave: true });
      const { session, ids, storage } = context;
      const first = opened(session);

      editHalfSaved(session);
      storage.failOn('writeText', { match: () => true, times: Infinity });

      ways[way].start(session, ids);
      await settleAll();

      const question = state(session).leaveQuestion;

      expect(question).toMatchObject({ name: 'Alpha', hasHalfSavedLink: true });
      expect(question?.error).toBeInstanceOf(Error);
      expect(opened(session)).toBe(first);
      expect(ways[way].taken(context, session, ids)).toBe(false);

      session.answerLeave('discard');
      await settleAll();
      expect(state(session).leaveQuestion).toBe(question);
      expect(ways[way].taken(context, session, ids)).toBe(false);
    });

    it('a write that works: no question, the way is taken', async () => {
      const context = await setup({ autosave: true });
      const { session, ids } = context;

      editHalfSaved(session);

      ways[way].start(session, ids);
      await settleAll();

      expect(state(session).leaveQuestion).toBeNull();
      expect(ways[way].taken(context, session, ids)).toBe(true);
    });
  });
});

describe.each(wayNames)('%s without the flag', (way) => {
  it('autosave off: the usual question, without the field, and "discard" takes the way', async () => {
    const context = await setup();
    const { session, ids } = context;

    editPlain(session);
    ways[way].start(session, ids);
    await settleAll();

    expect(state(session).leaveQuestion).toEqual({ name: 'Alpha', error: null });
    expect(session.unsavedWork.hasHalfSavedLink?.()).toBe(false);

    session.answerLeave('discard');
    await settleAll();
    expect(ways[way].taken(context, session, ids)).toBe(true);
  });

  it('autosave on, a write that refuses: the usual question, without the field', async () => {
    const context = await setup({ autosave: true });
    const { session, ids, storage } = context;

    editPlain(session);
    storage.failOn('writeText', { match: () => true, times: Infinity });
    ways[way].start(session, ids);
    await settleAll();

    const question = state(session).leaveQuestion;

    expect(question?.error).toBeInstanceOf(Error);
    expect(question).not.toHaveProperty('hasHalfSavedLink');
  });
});
