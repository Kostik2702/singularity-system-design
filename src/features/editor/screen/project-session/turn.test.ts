// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { sessionState } from '@/features/editor/screen/test-support';
import { createProjectSession, somethingBegun } from '@/features/editor/screen/project-session';
import { warmDeletionCode } from '@/features/editor/screen/testing/warm-deletion';

function settle() {
  return vi.advanceTimersByTimeAsync(0);
}

beforeAll(warmDeletionCode);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** "Main" (open), "Alpha", "Beta", "Gamma". */
async function setup({ autosave = true } = {}) {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = await createProject(storage, { root: '/p', name: 'Chat' });

  if (!created.ok) {
    throw new Error('setup');
  }

  let project: Project = created.value;

  for (const name of ['Main', 'Alpha', 'Beta', 'Gamma']) {
    const next = await createSchema({ adapter: storage, project }, name);

    if (!next.ok) {
      throw new Error('setup');
    }

    project = next.value.project;
  }

  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => autosave,
    onLeave,
  });

  session.start();
  await settle();
  const [main, alpha, beta, gamma] = project.manifest.schemas.map((entry) => entry.id);
  const reads = (name: string) =>
    storage.log.filter(
      (call) => call.op === 'readText' && call.path.endsWith(`/schemas/${name}.json`),
    ).length;
  const holdRead = () => storage.hold('readText', (path) => path.includes('/schemas/'));
  const holdList = () => storage.hold('writeText', (path) => path.endsWith('/project.json'));
  const holdSheet = () => storage.hold('writeText', (path) => path.includes('/schemas/'));
  const failSheet = () =>
    storage.failOn('writeText', {
      match: (path) => path.includes('/schemas/'),
      times: 1,
      error: new Error('full'),
    });

  return {
    storage,
    session,
    onLeave,
    main: main!,
    alpha: alpha!,
    beta: beta!,
    gamma: gamma!,
    reads,
    holdRead,
    holdList,
    holdSheet,
    failSheet,
  };
}

function openId(session: ProjectSession) {
  return sessionState(session).session?.schemaId;
}

function names(session: ProjectSession) {
  return sessionState(session).project.manifest.schemas.map((entry) => entry.name);
}

function edit(session: ProjectSession) {
  return sessionState(session)
    .session!.store.getState()
    .dispatch({ type: 'renameSchema', name: 'Edited' });
}

function unsaved(session: ProjectSession) {
  return sessionState(session).session!.persistence.hasUnsavedChanges();
}

type Setup = Awaited<ReturnType<typeof setup>>;

describe('what is confirmed during an operation', () => {
  const running: [string, (stage: Setup) => { release(): void }, string[]][] = [
    [
      'the opening of another schema',
      (stage) => {
        const held = stage.holdRead();

        stage.session.select(stage.alpha);

        return held;
      },
      ['Main', 'Beta2', 'Alpha'],
    ],
    [
      'the deletion of the open schema',
      (stage) => {
        const held = stage.holdList();

        void stage.session.remove(stage.main);

        return held;
      },
      ['Alpha', 'Beta2'],
    ],
    [
      'the deletion of another schema',
      (stage) => {
        const held = stage.holdList();

        void stage.session.remove(stage.alpha);

        return held;
      },
      ['Main', 'Beta2'],
    ],
    [
      'a renaming',
      (stage) => {
        const held = stage.holdList();

        void stage.session.rename(stage.alpha, 'Alpha2');

        return held;
      },
      ['Main', 'Alpha2', 'Beta2'],
    ],
  ];

  it.each(running)('during %s: each is done once, in order', async (_, start, left) => {
    const stage = await setup();
    const held = start(stage);

    await settle();
    const renamed = stage.session.rename(stage.beta, 'Beta2');
    const removed = stage.session.remove(stage.gamma);
    const again = stage.session.remove(stage.gamma);

    held.release();
    await settle();
    await expect(renamed).resolves.toEqual({ ok: true });
    await expect(removed).resolves.toEqual({ ok: true });
    await expect(again).resolves.toEqual({ ok: true });
    expect([...names(stage.session)].sort()).toEqual([...left].sort());
  });

  it('after the first one failed: still done, and its notice stays', async () => {
    const stage = await setup();
    const held = stage.holdList();

    void stage.session.remove(stage.alpha);
    await settle();
    const renamed = stage.session.rename(stage.beta, 'Beta2');

    held.fail(new Error('full'));
    await settle();
    await expect(renamed).resolves.toEqual({ ok: true });
    expect(sessionState(stage.session).notice?.kind).toBe('delete');
    expect(names(stage.session)).toContain('Beta2');
  });
});

describe('the way out goes last', () => {
  it('the latest choice made during an opening, after what was confirmed', async () => {
    const stage = await setup();
    const held = stage.holdRead();

    stage.session.select(stage.alpha);
    void stage.session.rename(stage.beta, 'Beta2');
    stage.session.select(stage.gamma);
    stage.session.select(stage.beta);
    held.release();
    await settle();
    expect(openId(stage.session)).toBe(stage.beta);
    expect(stage.reads('beta')).toBe(1);
    expect(names(stage.session)).toContain('Beta2');
    expect(stage.reads('gamma')).toBe(0);
  });

  it('back to the open one while another is being read', async () => {
    const stage = await setup();
    const held = stage.holdRead();

    stage.session.select(stage.alpha);
    stage.session.select(stage.main);
    held.release();
    await settle();
    expect(openId(stage.session)).toBe(stage.main);
  });

  it('a click on the open one during the deletion of another reads nothing anew', async () => {
    const stage = await setup();
    const before = sessionState(stage.session).session;
    const read = stage.reads('main');
    const held = stage.holdList();

    void stage.session.remove(stage.alpha);
    await settle();
    stage.session.select(stage.main);
    expect(sessionState(stage.session).isSwitching).toBeFalsy();
    held.release();
    await settle();
    expect(sessionState(stage.session).session).toBe(before);
    expect(stage.reads('main')).toBe(read);
  });

  it('"to the projects" during a deletion: after it and after the confirmed name', async () => {
    const stage = await setup();
    const held = stage.holdList();

    void stage.session.remove(stage.alpha);
    await settle();
    stage.session.leave();
    stage.session.leave();
    void stage.session.rename(stage.beta, 'Beta2');
    expect(stage.onLeave).not.toHaveBeenCalled();
    held.release();
    await settle();
    expect(names(stage.session)).toEqual(['Main', 'Beta2', 'Gamma']);
    expect(stage.onLeave).toHaveBeenCalledTimes(1);
  });

  it('a failed deletion cancels it, the confirmed name is written', async () => {
    const stage = await setup();
    const held = stage.holdList();

    void stage.session.remove(stage.main);
    await settle();
    void stage.session.rename(stage.beta, 'Beta2');
    stage.session.select(stage.gamma);
    held.fail(new Error('full'));
    await settle();
    expect(openId(stage.session)).toBe(stage.main);
    expect(names(stage.session)).toContain('Beta2');
    expect(sessionState(stage.session)).toMatchObject({ isSwitching: false, isMissed: true });
    expect(sessionState(stage.session).notice?.kind).toBe('delete');
  });

  it('one chosen after the failure is carried out, while a name is still written', async () => {
    const stage = await setup();
    const held = stage.holdList();

    void stage.session.remove(stage.alpha);
    await settle();
    void stage.session.rename(stage.beta, 'Beta2');
    const list = stage.holdList();

    held.fail(new Error('full'));
    await settle();
    expect(sessionState(stage.session).notice?.kind).toBe('delete');
    stage.session.select(stage.gamma);
    list.release();
    await settle();
    expect(openId(stage.session)).toBe(stage.gamma);
  });

  it('"to the projects" pressed twice leaves once', async () => {
    const stage = await setup();

    edit(stage.session);
    const sheet = stage.holdSheet();

    stage.session.leave();
    stage.session.leave();
    sheet.release();
    await settle();
    expect(stage.onLeave).toHaveBeenCalledTimes(1);
  });

  it('a schema that did not open does not cancel it, and its notice goes', async () => {
    const stage = await setup();
    const held = stage.holdRead();

    stage.session.select(stage.alpha);
    void stage.session.rename(stage.beta, 'Beta2');
    stage.session.select(stage.gamma);
    held.fail(new Error('broken'));
    await settle();
    expect(openId(stage.session)).toBe(stage.gamma);
    expect(sessionState(stage.session).notice).toBeNull();
  });

  it.each([
    ['another schema', 'alpha'],
    ['the open schema', 'main'],
  ] as const)('a choice of %s deleted before it is passed over', async (_, which) => {
    const stage = await setup();
    const id = stage[which];
    const held = stage.holdList();

    void stage.session.remove(id);
    await settle();
    stage.session.select(id);
    held.release();
    await settle();
    expect(names(stage.session)).toHaveLength(3);
    expect(openId(stage.session)).toBe(which === 'main' ? stage.alpha : stage.main);
    expect(sessionState(stage.session).notice).toBeNull();
    expect(sessionState(stage.session).isSwitching).toBeFalsy();
    expect(sessionState(stage.session).isMissed).toBeFalsy();
  });

  it('the schema being opened, chosen again, is read once', async () => {
    const stage = await setup();
    const held = stage.holdRead();

    stage.session.select(stage.alpha);
    stage.session.select(stage.alpha);
    held.fail(new Error('broken'));
    await settle();
    expect(stage.reads('alpha')).toBe(1);
  });

  it('a schema that did not open may be chosen again while a name is still written', async () => {
    const stage = await setup();
    const read = stage.holdRead();

    stage.session.select(stage.alpha);
    void stage.session.rename(stage.beta, 'Beta2');
    const list = stage.holdList();

    read.fail(new Error('broken'));
    await settle();
    stage.session.select(stage.alpha);
    list.release();
    await settle();
    expect(openId(stage.session)).toBe(stage.alpha);
    expect(stage.reads('alpha')).toBe(2);
  });

  it('the sign of a choice that waits holds through the confirmed ones', async () => {
    const stage = await setup();
    const seen: boolean[] = [];

    stage.session.subscribe(() => {
      const isSwitchingNow = sessionState(stage.session).isSwitching === true;

      if (isSwitchingNow !== (seen.at(-1) ?? false)) {
        seen.push(isSwitchingNow);
      }
    });

    const held = stage.holdRead();

    stage.session.select(stage.alpha);
    void stage.session.rename(stage.beta, 'Beta2');
    stage.session.select(stage.gamma);
    held.release();
    await settle();
    expect(seen).toEqual([true, false]);
  });

  it('the screen goes: nothing that waits starts', async () => {
    const stage = await setup();
    const held = stage.holdList();

    void stage.session.remove(stage.alpha);
    await settle();
    stage.session.select(stage.gamma);
    stage.session.dispose();
    held.release();
    await settle();
    expect(stage.reads('gamma')).toBe(0);
  });
});

describe('the question that came up in the middle of the queue', () => {
  /** An edit that cannot be written, `alpha` chosen, a name confirmed while that write runs. */
  async function asked(then?: (stage: Setup) => void) {
    const stage = await setup();

    edit(stage.session);
    const sheet = stage.holdSheet();

    stage.session.select(stage.alpha);
    await settle();
    const list = stage.holdList();
    const renamed = stage.session.rename(stage.beta, 'Beta2');

    then?.(stage);
    stage.storage.failOn('writeText', {
      match: (path) => path.endsWith('/main.json'),
      times: Infinity,
    });
    sheet.fail(new Error('full'));
    await settle();
    expect(sessionState(stage.session).leaveQuestion).not.toBeNull();
    expect(sessionState(stage.session).isBusy).toBe(true);

    return { stage, list, renamed };
  }

  it.each(['discard', 'save'] as const)(
    '"%s" waits for the name and is carried out',
    async (answer) => {
      const { stage, list, renamed } = await asked();

      stage.storage.clearFailures();
      stage.session.answerLeave(answer);
      expect(openId(stage.session)).toBe(stage.main);
      list.release();
      await settle();
      await expect(renamed).resolves.toEqual({ ok: true });
      expect(openId(stage.session)).toBe(stage.alpha);
    },
  );

  it('"cancel" drops both ways out', async () => {
    const { stage: scene, list } = await asked((stage) => stage.session.select(stage.gamma));

    scene.session.answerLeave('cancel');
    list.release();
    await settle();
    expect(openId(scene.session)).toBe(scene.main);
    expect(unsaved(scene.session)).toBe(true);
    expect(names(scene.session)).toContain('Beta2');
  });

  it('the answer goes to the latest choice, not through the first one', async () => {
    const { stage: scene, list } = await asked((stage) => stage.session.select(stage.gamma));

    list.release();
    await settle();
    scene.session.answerLeave('discard');
    await settle();
    expect(openId(scene.session)).toBe(scene.gamma);
    expect(scene.reads('alpha')).toBe(0);
  });

  it('the answer goes out of the project when that was the latest', async () => {
    const { stage: scene, list } = await asked((stage) => stage.session.leave());

    scene.session.answerLeave('discard');
    list.release();
    await settle();
    expect(scene.onLeave).toHaveBeenCalledTimes(1);
    expect(scene.reads('alpha')).toBe(0);
  });

  it('a name that failed: nothing is given up and nobody leaves', async () => {
    const { stage, list, renamed } = await asked();

    stage.session.answerLeave('discard');
    list.fail(new Error('full'));
    await settle();
    await expect(renamed).resolves.toMatchObject({ ok: false });
    expect(openId(stage.session)).toBe(stage.main);
    expect(unsaved(stage.session)).toBe(true);
    expect(sessionState(stage.session).notice?.kind).toBe('rename');
  });

  it('a name that failed: "save" still saves, the failure stays said', async () => {
    const { stage, list } = await asked();

    list.fail(new Error('full'));
    await settle();
    stage.storage.clearFailures();
    stage.session.answerLeave('save');
    await settle();
    expect(openId(stage.session)).toBe(stage.main);
    expect(unsaved(stage.session)).toBe(false);
    expect(sessionState(stage.session).notice?.kind).toBe('rename');
  });

  it('a creation is still created, and the way out follows it', async () => {
    const stage = await setup({ autosave: false });

    edit(stage.session);
    void stage.session.create('Delta');
    stage.session.answerLeave('discard');
    stage.session.leave();
    await settle();
    expect(names(stage.session)).toContain('Delta');
    expect(stage.onLeave).toHaveBeenCalledTimes(1);
  });
});

describe('something begun after "to the projects"', () => {
  it('keeps the user in the project; the next press leaves once', async () => {
    const stage = await setup();

    edit(stage.session);
    const sheet = stage.holdSheet();

    stage.session.leave();
    await settle();
    somethingBegun();
    sheet.release();
    await settle();
    expect(stage.onLeave).not.toHaveBeenCalled();
    stage.session.leave();
    await settle();
    expect(stage.onLeave).toHaveBeenCalledTimes(1);
  });

  it('pressed again while the first still writes: one way out', async () => {
    const stage = await setup();

    edit(stage.session);
    const sheet = stage.holdSheet();

    stage.session.leave();
    await settle();
    somethingBegun();
    stage.session.leave();
    sheet.release();
    await settle();
    expect(stage.onLeave).toHaveBeenCalledTimes(1);
  });

  it('asks nothing when the write failed', async () => {
    const stage = await setup();

    edit(stage.session);
    const sheet = stage.holdSheet();

    stage.session.leave();
    await settle();
    somethingBegun();
    sheet.fail(new Error('full'));
    await settle();
    expect(sessionState(stage.session).leaveQuestion).toBeNull();
    expect(sessionState(stage.session).isBusy).toBe(false);
  });

  it('a way out that waits its turn is called off too', async () => {
    const stage = await setup();
    const held = stage.holdList();

    void stage.session.rename(stage.alpha, 'Alpha2');
    await settle();
    stage.session.leave();
    somethingBegun();
    held.release();
    await settle();
    expect(stage.onLeave).not.toHaveBeenCalled();
  });

  it('an answer that waits: "discard" gives nothing up once called off', async () => {
    const stage = await setup();

    edit(stage.session);
    const sheet = stage.holdSheet();

    stage.session.leave();
    await settle();
    const list = stage.holdList();

    void stage.session.rename(stage.beta, 'Beta2');
    stage.storage.failOn('writeText', {
      match: (path) => path.endsWith('/main.json'),
      times: Infinity,
    });
    sheet.fail(new Error('full'));
    await settle();
    expect(sessionState(stage.session).leaveQuestion).not.toBeNull();
    stage.session.answerLeave('discard');
    somethingBegun();
    list.release();
    await settle();
    expect(stage.onLeave).not.toHaveBeenCalled();
    expect(unsaved(stage.session)).toBe(true);
  });

  it.each(['alpha', 'main'] as const)(
    'a row pressed while the way out writes: the user stays, "%s" is open',
    async (which) => {
      const stage = await setup();

      edit(stage.session);
      const sheet = stage.holdSheet();

      stage.session.leave();
      await settle();
      stage.session.select(stage[which]);
      sheet.release();
      await settle();
      expect(stage.onLeave).not.toHaveBeenCalled();
      expect(openId(stage.session)).toBe(stage[which]);
      stage.session.leave();
      await settle();
      expect(stage.onLeave).toHaveBeenCalledTimes(1);
    },
  );

  it('a chosen schema is not called off', async () => {
    const stage = await setup();
    const held = stage.holdRead();

    stage.session.select(stage.alpha);
    stage.session.select(stage.gamma);
    somethingBegun();
    held.release();
    await settle();
    expect(openId(stage.session)).toBe(stage.gamma);
  });
});

describe('a failed write of the sheet on the quiet way out', () => {
  it('asks as before with nothing confirmed', async () => {
    const stage = await setup();

    edit(stage.session);
    stage.failSheet();
    stage.session.select(stage.alpha);
    await settle();
    stage.session.answerLeave('discard');
    await settle();
    expect(openId(stage.session)).toBe(stage.alpha);
  });
});
