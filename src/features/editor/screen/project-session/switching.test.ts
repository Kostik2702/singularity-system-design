// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ProjectSession,
  ReversalEnd,
} from '@/common/types/features/editor/session/project-session';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { sessionState } from '@/features/editor/screen/test-support';
import { warmDeletionCode } from '@/features/editor/screen/testing/warm-deletion';
import { createProjectSession, somethingBegun } from '@/features/editor/screen/project-session';

function settle() {
  return vi.advanceTimersByTimeAsync(0);
}

function mouse(type: string, buttons: number, target: Element | Document = document) {
  return target.dispatchEvent(new MouseEvent(type, { bubbles: true, buttons }));
}

beforeAll(warmDeletionCode);

beforeEach(() => vi.useFakeTimers());

afterEach(async () => {
  mouse('mouseup', 0);
  await settle();
  vi.useRealTimers();
  document.body.replaceChildren();
});

async function setup(names = ['Alpha', 'Beta']) {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = await createProject(storage, { root: '/p', name: 'Chat' });

  if (!created.ok) {
    throw new Error('setup');
  }

  let project: Project = created.value;

  for (const name of names) {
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
    isAutosaveOn: () => true,
    onLeave,
  });

  session.start();
  await settle();
  const [first, alpha, beta] = project.manifest.schemas.map((entry) => entry.id);
  /** Every value `isSwitching` takes from now on, one per change. */
  const seen: boolean[] = [];

  session.subscribe(() => {
    const isSwitchingNow = session.getSnapshot().isSwitching === true;

    if (isSwitchingNow !== (seen.at(-1) ?? false)) {
      seen.push(isSwitchingNow);
    }
  });

  const read = () => storage.hold('readText', (path) => path.includes('/schemas/'));
  const write = () => storage.hold('writeText', (path) => path.endsWith('/project.json'));
  const failWrite = () =>
    storage.failOn('writeText', {
      match: (path) => path.endsWith('/project.json'),
      times: 1,
      error: new Error('full'),
    });

  return {
    storage,
    session,
    onLeave,
    first: first!,
    alpha: alpha!,
    beta: beta!,
    seen,
    read,
    write,
    failWrite,
  };
}

function openId(session: ProjectSession) {
  return sessionState(session).session?.schemaId;
}

describe('another schema is on its way', () => {
  it('from the choice to the opening', async () => {
    const { session, alpha, seen, read } = await setup();
    const held = read();

    session.select(alpha);
    expect(sessionState(session).isSwitching).toBe(true);
    held.release();
    await settle();
    expect(openId(session)).toBe(alpha);
    expect(seen).toEqual([true, false]);
    expect(sessionState(session).isMissed).toBe(false);
  });

  it('a choice that waits for a creation keeps the sign, with no gap between the two', async () => {
    const { session, alpha, seen, write } = await setup();
    const held = write();

    void session.create('Gamma');
    await settle();
    expect(sessionState(session).isSwitching).toBeFalsy();
    session.select(alpha);
    expect(sessionState(session)).toMatchObject({ isBusy: true, isSwitching: true });
    held.release();
    await settle();
    expect(openId(session)).toBe(alpha);
    expect(seen).toEqual([true, false]);
    expect(sessionState(session).isMissed).toBe(false);
  });

  it('a failed creation drops the choice: missed', async () => {
    const { storage, session, first, alpha } = await setup();

    storage.failOn('writeText', {
      match: (path) => path.includes('/schemas/'),
      times: 1,
      error: new Error('full'),
    });
    const held = storage.hold('readText', (path) => path.endsWith('/project.json'));

    void session.create('Gamma');
    await settle();
    session.select(alpha);
    held.release();
    await settle();
    expect(openId(session)).toBe(first);
    expect(sessionState(session)).toMatchObject({ isSwitching: false, isMissed: true });
  });

  it('a schema that cannot be read: missed', async () => {
    const { storage, session, first, alpha } = await setup();

    storage.failOn('readText', {
      match: (path) => path.includes('/schemas/'),
      times: 1,
      error: new Error('broken'),
    });
    session.select(alpha);
    await settle();
    expect(openId(session)).toBe(first);
    expect(sessionState(session)).toMatchObject({ isSwitching: false, isMissed: true });
  });

  it('the deletion of the open one, until the neighbour is open', async () => {
    const { session, first, alpha, seen, read } = await setup();
    const held = read();

    void session.remove(first);
    expect(sessionState(session).isSwitching).toBe(true);
    await settle();
    expect(sessionState(session).isSwitching).toBe(true);
    held.release();
    await settle();
    expect(openId(session)).toBe(alpha);
    expect(seen).toEqual([true, false]);
    expect(sessionState(session).isMissed).toBe(false);
  });

  it('a deletion that fails: missed', async () => {
    const { session, first, failWrite } = await setup();

    failWrite();
    void session.remove(first);
    await settle();
    expect(openId(session)).toBe(first);
    expect(sessionState(session)).toMatchObject({ isSwitching: false, isMissed: true });
  });

  it('the deletion of another schema changes nothing', async () => {
    const { session, beta, seen } = await setup();

    void session.remove(beta);
    await settle();
    expect(seen).toEqual([]);
  });

  it('a deletion of the open one confirmed during a creation is on its way at once', async () => {
    const { session, first, alpha, seen, write } = await setup();
    const held = write();

    void session.create('Gamma');
    await settle();
    void session.remove(first);
    expect(sessionState(session).isSwitching).toBe(true);
    held.release();
    await settle();
    expect(openId(session)).toBe(alpha);
    expect(seen).toEqual([true, false]);
    expect(sessionState(session).isMissed).toBe(false);
  });

  it('"To projects" chosen after it puts an end to it', async () => {
    const { session, onLeave, alpha, write } = await setup();
    const held = write();

    void session.create('Gamma');
    await settle();
    session.select(alpha);
    session.leave();
    expect(sessionState(session).isSwitching).toBe(false);
    held.release();
    await settle();
    expect(onLeave).toHaveBeenCalledOnce();
  });
});

describe('a button pressed in the header while the schema changes', () => {
  const button = (isInHeader: boolean) => {
    const slot = document.createElement('div');

    if (isInHeader) {
      slot.setAttribute('data-top-bar', '');
    }

    const pressed = document.createElement('button');

    slot.append(pressed);
    document.body.append(slot);

    return pressed;
  };

  it('the next schema waits for its release', async () => {
    const { session, first, alpha, read } = await setup();
    const held = read();

    session.select(alpha);
    mouse('mousedown', 1, button(true));
    held.release();
    await settle();
    expect(openId(session)).toBe(first);
    expect(sessionState(session).isSwitching).toBe(true);

    mouse('mouseup', 0);
    await settle();
    expect(openId(session)).toBe(alpha);
    expect(sessionState(session).isSwitching).toBe(false);
  });

  it('but no longer than a second', async () => {
    const { session, first, alpha } = await setup();

    mouse('mousedown', 1, button(true));
    session.select(alpha);
    await vi.advanceTimersByTimeAsync(999);
    expect(openId(session)).toBe(first);
    await vi.advanceTimersByTimeAsync(1);
    expect(openId(session)).toBe(alpha);
  });

  it('the neighbour of a deleted schema waits for it too', async () => {
    const { session, first, alpha } = await setup();

    mouse('mousedown', 1, button(true));
    void session.remove(first);
    await settle();
    expect(openId(session)).toBe(first);
    mouse('mouseup', 0);
    await settle();
    expect(openId(session)).toBe(alpha);
  });

  it('a press anywhere else holds nothing', async () => {
    const { session, alpha } = await setup();

    mouse('mousedown', 1, button(false));
    session.select(alpha);
    await settle();
    expect(openId(session)).toBe(alpha);
  });
});

describe('the chosen schema is deleted before the answer is given', () => {
  it.each([
    { answer: 'save', gone: ['alpha'], open: 'first' },
    { answer: 'discard', gone: ['alpha'], open: 'first' },
    { answer: 'save', gone: ['alpha', 'first'], open: 'beta' },
    { answer: 'discard', gone: ['alpha', 'first'], open: 'beta' },
  ] as const)('$answer after deleting $gone: passed over', async ({ answer, gone, open }) => {
    const stage = await setup(['Alpha', 'Beta', 'Gamma']);

    sessionState(stage.session)
      .session!.store.getState()
      .dispatch({ type: 'renameSchema', name: 'Edited' });
    const sheet = (path: string) => path.includes('/schemas/');
    const held = stage.storage.hold('writeText', sheet);

    stage.session.select(stage.alpha);
    await settle();

    for (const name of gone) {
      void stage.session.remove(stage[name]);
    }

    stage.storage.failOn('writeText', { match: sheet, times: Infinity });
    held.fail(new Error('full'));
    await settle();
    expect(sessionState(stage.session).leaveQuestion).not.toBeNull();
    stage.storage.clearFailures();
    stage.session.answerLeave(answer);
    await settle();
    expect(openId(stage.session)).toBe(stage[open]);
    expect(sessionState(stage.session).notice?.kind).not.toBe('load');
    expect(sessionState(stage.session)).toMatchObject({
      isBusy: false,
      isSwitching: false,
      isMissed: false,
    });
  });
});

describe('a button pressed while a creation waits for the save of the open one', () => {
  /** A creation whose end waits for a save of the open schema, with the button of the header pressed then. */
  async function pressed() {
    const stage = await setup();
    const open = sessionState(stage.session).session!;
    let under: Promise<void> | null = null;
    /** A save of the open schema under way from now until the returned call. */
    const save = () => {
      let end = () => {};

      under = new Promise<void>((resolve) => {
        end = () => {
          under = null;
          resolve();
        };
      });

      return () => end();
    };

    const held = stage.write();

    void stage.session.create('Gamma');
    await settle();
    vi.spyOn(open.persistence, 'underWay').mockImplementation(() => under);
    const written = save();

    held.release();
    await settle();
    const button = document.body.appendChild(document.createElement('button'));

    mouse('mousedown', 1, button);

    return { ...stage, save, written, button };
  }

  it('the new schema waits for its release', async () => {
    const { session, first, written } = await pressed();

    written();
    await vi.advanceTimersByTimeAsync(500);
    expect(openId(session)).toBe(first);
    mouse('mouseup', 0);
    await settle();
    expect(openId(session)).not.toBe(first);
  });

  it('and for a save that its click asks for', async () => {
    const { session, first, save, written, button } = await pressed();
    let again = () => {};

    button.addEventListener('click', () => {
      again = save();
    });

    written();
    await settle();
    mouse('mouseup', 0);
    button.click();
    await settle();
    expect(openId(session)).toBe(first);
    again();
    await settle();
    expect(openId(session)).not.toBe(first);
  });
});

describe('the same schema chosen again after its way out was called off', () => {
  /** X is open, Y is to be chosen, V deleted, and W renamed twice. */
  async function four() {
    const stage = await setup(['X', 'Y', 'V', 'W']);
    const fourthId = sessionState(stage.session).project.manifest.schemas[3]!.id;

    return { ...stage, idX: stage.first, idY: stage.alpha, idV: stage.beta, idW: fourthId };
  }

  it('after a refused deletion', async () => {
    const stage = await four();
    const deletion = stage.write();

    void stage.session.remove(stage.idV);
    await settle();
    stage.session.select(stage.idY);
    void stage.session.rename(stage.idW, 'W2');
    const name = stage.write();

    deletion.fail(new Error('full'));
    await settle();
    stage.session.select(stage.idY);
    name.release();
    await settle();
    expect(openId(stage.session)).toBe(stage.idY);
  });

  it('after the press that chose it came before the failure', async () => {
    const stage = await four();
    const first = stage.write();

    mouse('mousedown', 1);
    void stage.session.rename(stage.idW, 'W2');
    void stage.session.rename(stage.idW, 'W3');
    const second = stage.write();

    first.fail(new Error('full'));
    await settle();
    stage.session.select(stage.idY);
    mouse('mouseup', 0);
    await settle();
    mouse('mousedown', 1);
    mouse('mouseup', 0);
    stage.session.select(stage.idY);
    second.release();
    await settle();
    expect(openId(stage.session)).toBe(stage.idY);
  });

  it('after a refused reversal', async () => {
    const stage = await four();
    let end: (value: ReversalEnd) => void = () => {};

    sessionState(stage.session).session!.trackReversal!(
      new Promise((resolve) => {
        end = resolve;
      }),
    );

    stage.session.select(stage.idY);
    await settle();
    const name = stage.write();

    void stage.session.rename(stage.idW, 'W2');
    end({ notice: null, isRefused: true, isUntold: false });
    await settle();
    stage.session.select(stage.idY);
    name.release();
    await settle();
    expect(openId(stage.session)).toBe(stage.idY);
  });

  /** The write of X on the way to Y fails and the question stands; the name of W is being written. */
  async function asked(then?: (world: Awaited<ReturnType<typeof four>>) => void) {
    const stage = await four();

    sessionState(stage.session)
      .session!.store.getState()
      .dispatch({ type: 'renameSchema', name: 'Edited' });
    const file = sessionState(stage.session).project.manifest.schemas[0]!.file;
    const sheet = (path: string) => path.endsWith(file);
    const held = stage.storage.hold('writeText', sheet);

    stage.session.select(stage.idY);
    await settle();
    then?.(stage);
    const name = stage.write();

    void stage.session.rename(stage.idW, 'W2');
    stage.storage.failOn('writeText', { match: sheet, times: Infinity });
    held.fail(new Error('full'));
    await settle();
    expect(sessionState(stage.session).leaveQuestion).not.toBeNull();

    return { ...stage, name };
  }

  it('after "Cancel"', async () => {
    const stage = await asked();

    stage.session.answerLeave('cancel');
    stage.storage.clearFailures();
    stage.session.select(stage.idY);
    stage.name.release();
    await settle();
    expect(openId(stage.session)).toBe(stage.idY);
  });

  it('"To the projects" called off does not take the answer from Y', async () => {
    const stage = await asked(({ session }) => {
      session.leave();
      somethingBegun();
    });

    stage.session.answerLeave('discard');
    stage.name.release();
    await settle();
    expect(openId(stage.session)).toBe(stage.idY);
    expect(stage.onLeave).not.toHaveBeenCalled();
  });
});

describe('the sign goes when the choice is called off, not at the end of the queue', () => {
  /** X is open, Y to be chosen, V and W. The name of W stands in the queue behind what is done first. */
  async function four() {
    const stage = await setup(['X', 'Y', 'V', 'W']);
    const fourthId = sessionState(stage.session).project.manifest.schemas[3]!.id;

    return { ...stage, idX: stage.first, idY: stage.alpha, idV: stage.beta, idW: fourthId };
  }

  /** The write of the deletion fails while the name of W is being written. */
  async function refused(stage: Awaited<ReturnType<typeof four>>, act: () => void) {
    const deletion = stage.write();

    act();
    void stage.session.rename(stage.idW, 'W2');
    const name = stage.write();

    deletion.fail(new Error('full'));
    await settle();
    expect(sessionState(stage.session).isBusy).toBe(true);

    return name;
  }

  it('a refused deletion', async () => {
    const stage = await four();
    const name = await refused(stage, () => {
      void stage.session.remove(stage.idV);
      stage.session.select(stage.idY);
    });

    expect(sessionState(stage.session)).toMatchObject({ isSwitching: false, isMissed: true });
    name.release();
    await settle();
    expect(openId(stage.session)).toBe(stage.idX);
    expect(stage.seen).toEqual([true, false]);
  });

  it('a refused deletion of the open one', async () => {
    const stage = await four();
    const name = await refused(stage, () => {
      void stage.session.remove(stage.idX);
    });

    expect(sessionState(stage.session)).toMatchObject({ isSwitching: false, isMissed: true });
    name.release();
    await settle();
  });

  it.each(['before', 'after'] as const)(
    'but not while the deletion of the open one waits, confirmed %s the choice',
    async (order) => {
      const stage = await four();
      const name = await refused(stage, () => {
        void stage.session.remove(stage.idV);

        if (order === 'before') {
          void stage.session.remove(stage.idX);
        }

        stage.session.select(stage.idY);

        if (order === 'after') {
          void stage.session.remove(stage.idX);
        }
      });

      expect(sessionState(stage.session).isSwitching).toBe(true);
      name.release();
      await settle();
      expect(openId(stage.session)).toBe(stage.idY);
      expect(sessionState(stage.session)).toMatchObject({ isSwitching: false, isMissed: false });
      expect(stage.seen).toEqual([true, false]);
    },
  );

  it.each(['refused', 'done'] as const)(
    'nor after "To the projects" while the deletion of the open one waits, that of V %s',
    async (ending) => {
      const stage = await four();
      const deletion = stage.write();

      void stage.session.remove(stage.idV);
      void stage.session.remove(stage.idX);
      stage.session.leave();
      expect(sessionState(stage.session).isSwitching).toBe(true);
      void stage.session.rename(stage.idW, 'W2');
      const name = stage.write();

      if (ending === 'refused') {
        deletion.fail(new Error('full'));
      } else {
        deletion.release();
      }

      await settle();
      expect(sessionState(stage.session)).toMatchObject({ isBusy: true, isSwitching: true });
      name.release();
      await settle();
      expect(sessionState(stage.session).isSwitching).toBe(false);
    },
  );

  it('"Cancel" of the question', async () => {
    const stage = await four();

    sessionState(stage.session)
      .session!.store.getState()
      .dispatch({ type: 'renameSchema', name: 'Edited' });
    const file = sessionState(stage.session).project.manifest.schemas[0]!.file;
    const sheet = (path: string) => path.endsWith(file);
    const held = stage.storage.hold('writeText', sheet);

    stage.session.select(stage.idY);
    await settle();
    const name = stage.write();

    void stage.session.rename(stage.idW, 'W2');
    stage.storage.failOn('writeText', { match: sheet, times: Infinity });
    held.fail(new Error('full'));
    await settle();
    expect(sessionState(stage.session).isSwitching).toBe(true);
    stage.session.answerLeave('cancel');
    expect(sessionState(stage.session)).toMatchObject({
      isBusy: true,
      isSwitching: false,
      isMissed: true,
    });
    stage.storage.clearFailures();
    name.release();
    await settle();
  });

  it.each(['chosen before', 'postponed'] as const)('a refused reversal, Y %s', async (when) => {
    const stage = await four();
    let end: (value: ReversalEnd) => void = () => {};

    sessionState(stage.session).session!.trackReversal!(
      new Promise((resolve) => {
        end = resolve;
      }),
    );

    const name = stage.write();

    if (when === 'chosen before') {
      stage.session.select(stage.idY);
    }

    void stage.session.rename(stage.idW, 'W2');
    await settle();

    if (when === 'postponed') {
      stage.session.select(stage.idY);
    }

    end({ notice: null, isRefused: true, isUntold: false });
    await settle();
    expect(sessionState(stage.session)).toMatchObject({
      isBusy: true,
      isSwitching: false,
      isMissed: true,
    });
    name.release();
    await settle();
    expect(openId(stage.session)).toBe(stage.idX);
  });

  it.each([
    { then: 'nothing else', isSwitching: false },
    { then: 'V chosen', isSwitching: true },
  ])('a schema that cannot be read, $then', async ({ then, isSwitching }) => {
    const stage = await four();
    const read = stage.read();

    stage.session.select(stage.idY);
    await settle();
    const name = stage.write();

    void stage.session.rename(stage.idW, 'W2');

    if (then === 'V chosen') {
      stage.session.select(stage.idV);
    }

    read.fail(new Error('broken'));
    await settle();
    expect(sessionState(stage.session)).toMatchObject({ isBusy: true, isSwitching });
    name.release();
    await settle();
    expect(openId(stage.session)).toBe(then === 'V chosen' ? stage.idV : stage.idX);
  });

  /** Y is being read by the way out to it. */
  async function reading() {
    const stage = await four();
    const read = stage.read();

    stage.session.select(stage.idY);
    await settle();

    return { ...stage, read };
  }

  it('"To the projects" leaves the schema being read on its way', async () => {
    const stage = await reading();

    stage.session.leave();
    somethingBegun();
    expect(sessionState(stage.session).isSwitching).toBe(true);
    stage.read.release();
    await settle();
    expect(openId(stage.session)).toBe(stage.idY);
    expect(sessionState(stage.session)).toMatchObject({ isSwitching: false, isMissed: false });
    expect(stage.onLeave).not.toHaveBeenCalled();
  });

  it('and over it while its deletion waits behind a name', async () => {
    const stage = await reading();

    stage.session.leave();
    somethingBegun();
    const name = stage.write();

    void stage.session.rename(stage.idW, 'W2');
    void stage.session.remove(stage.idY);
    stage.read.release();
    await settle();
    expect(openId(stage.session)).toBe(stage.idY);
    expect(sessionState(stage.session)).toMatchObject({ isSwitching: true, isMissed: false });
    name.release();
    await settle();
    expect(openId(stage.session)).toBe(stage.idV);
    expect(sessionState(stage.session)).toMatchObject({ isSwitching: false, isMissed: false });
  });

  it('"To the projects" calls off the third one, not the one being read', async () => {
    const stage = await reading();

    stage.session.select(stage.idV);
    stage.session.leave();
    somethingBegun();
    expect(sessionState(stage.session).isSwitching).toBe(true);
    stage.read.release();
    await settle();
    expect(openId(stage.session)).toBe(stage.idY);
    expect(sessionState(stage.session)).toMatchObject({ isSwitching: false, isMissed: false });
  });

  it.each(['nothing', 'V chosen'] as const)(
    'the one being read cannot be read after "To the projects", then %s',
    async (then) => {
      const stage = await reading();
      const name = stage.write();

      void stage.session.rename(stage.idW, 'W2');
      stage.session.leave();

      if (then === 'V chosen') {
        stage.session.select(stage.idV);
      }

      stage.read.fail(new Error('broken'));
      await settle();
      const isStill = then === 'V chosen';

      expect(sessionState(stage.session)).toMatchObject({
        isBusy: true,
        isSwitching: isStill,
        isMissed: !isStill,
      });
      expect(openId(stage.session)).toBe(stage.idX);
      name.release();
      await settle();
      expect(openId(stage.session)).toBe(isStill ? stage.idV : stage.idX);
      expect(sessionState(stage.session)).toMatchObject({ isSwitching: false, isMissed: !isStill });
    },
  );

  it('"Cancel" after "To the projects", the write of X on the way to Y refused', async () => {
    const stage = await four();

    sessionState(stage.session)
      .session!.store.getState()
      .dispatch({ type: 'renameSchema', name: 'Edited' });
    const file = sessionState(stage.session).project.manifest.schemas[0]!.file;
    const sheet = (path: string) => path.endsWith(file);
    const held = stage.storage.hold('writeText', sheet);

    stage.session.select(stage.idY);
    await settle();
    stage.session.leave();
    expect(sessionState(stage.session).isSwitching).toBe(true);
    const name = stage.write();

    void stage.session.rename(stage.idW, 'W2');
    stage.storage.failOn('writeText', { match: sheet, times: Infinity });
    held.fail(new Error('full'));
    await settle();
    stage.session.answerLeave('cancel');
    expect(sessionState(stage.session)).toMatchObject({
      isBusy: true,
      isSwitching: false,
      isMissed: true,
    });
    expect(openId(stage.session)).toBe(stage.idX);
    stage.storage.clearFailures();
    name.release();
    await settle();
  });
});
