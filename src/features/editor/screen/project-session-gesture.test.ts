// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReversalEnd } from '@/common/types/features/editor/session/project-session';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, loadSchema } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createProjectSession } from './project-session';

function settle() {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

/** Schemas Xray (open) and Alpha; a sheet with a node, and a control beside it. */
async function setup({ autosave = true } = {}) {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = await createProject(storage, { root: '/p', name: 'Chat' });

  if (!created.ok) {
    throw new Error('setup');
  }

  let project: Project = created.value;

  for (const name of ['Xray', 'Alpha']) {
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
  const first = session.getSnapshot().session!;
  const [idX, secondId] = project.manifest.schemas.map((entry) => entry.id) as [string, string];
  const edit = (name: string) =>
    first.store.getState().dispatch({
      type: 'addNode',
      args: { id: name, type: 'cache', name, position: { x: 0, y: 0 } },
    });
  const written = async () => {
    const read = await loadSchema(storage, project, idX);

    if (!read.ok) {
      throw new Error('read');
    }

    return read.value.nodes.map((node) => node.name);
  };

  const open = () => session.getSnapshot().session?.schemaId;

  return { storage, session, first, onLeave, idX, secondId, edit, written, open };
}

function fire(id: string, type: string, buttons: number) {
  const init = { bubbles: true, buttons, pointerId: 1 };

  document
    .getElementById(id)!
    .dispatchEvent(
      type.startsWith('pointer') ? new PointerEvent(type, init) : new MouseEvent(type, init),
    );
}

function press(id: string) {
  fire(id, 'pointerdown', 1);
  fire(id, 'mousedown', 1);
}

async function release(id = 'node') {
  fire(id, 'pointerup', 0);
  fire(id, 'mouseup', 0);
  await settle();
}

beforeEach(() => {
  document.body.innerHTML =
    '<div class="react-flow"><div id="node"></div></div><button id="aside"></button>';
});

afterEach(() => release());

describe('a way out waits for the gesture under way on the sheet (SSD-952)', () => {
  it('opens the next schema after the release, with the end of the gesture written', async () => {
    const { session, idX, secondId, edit, written, open } = await setup();

    press('node');
    session.select(secondId);
    await settle();
    expect(open()).toBe(idX);
    expect(session.getSnapshot().isUnlocked).toBe(true);

    edit('moved');
    await release();

    expect(open()).toBe(secondId);
    expect(await written()).toEqual(['moved']);
    expect(session.getSnapshot().leaveQuestion).toBeNull();
  });

  it('with the autosave off asks after the release, and writes nothing unasked', async () => {
    const { session, idX, secondId, edit, written, open } = await setup({ autosave: false });

    press('node');
    session.select(secondId);
    await settle();
    expect(session.getSnapshot().leaveQuestion).toBeNull();

    edit('moved');
    await release();

    expect(session.getSnapshot().leaveQuestion).not.toBeNull();
    expect(open()).toBe(idX);
    expect(await written()).toEqual([]);
  });

  it('leaving the project waits too', async () => {
    const { session, onLeave, edit, written } = await setup();

    press('node');
    session.leave();
    await settle();
    expect(onLeave).not.toHaveBeenCalled();

    edit('moved');
    await release();

    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(await written()).toEqual(['moved']);
  });

  it('asks at once about earlier changes, and "Save" waits for the release', async () => {
    const { session, idX, secondId, edit, written, open } = await setup({ autosave: false });

    edit('earlier');
    press('node');
    session.select(secondId);
    await settle();
    expect(session.getSnapshot().leaveQuestion).not.toBeNull();

    session.answerLeave('save');
    await settle();
    expect(open()).toBe(idX);

    edit('moved');
    await release();

    expect(open()).toBe(secondId);
    expect(await written()).toEqual(['earlier', 'moved']);
  });

  it('has no limit while the button is down', async () => {
    const { session, idX, secondId, open } = await setup();

    vi.useFakeTimers();

    try {
      press('node');
      session.select(secondId);
      await vi.advanceTimersByTimeAsync(5000);
      expect(open()).toBe(idX);
    } finally {
      vi.useRealTimers();
    }

    await release();
    expect(open()).toBe(secondId);
  });

  it('a second button pressed off the sheet does not end it', async () => {
    const { session, idX, secondId, open } = await setup();

    press('node');
    // A chorded button gives no `pointerdown`
    fire('aside', 'mousedown', 3);
    session.select(secondId);
    await settle();
    expect(open()).toBe(idX);

    await release();
    expect(open()).toBe(secondId);
  });

  it('a lost release ends with a move without a button', async () => {
    const { session, idX, secondId, open } = await setup();

    press('node');
    session.select(secondId);
    await settle();
    expect(open()).toBe(idX);

    fire('node', 'pointermove', 0);
    await settle();
    expect(open()).toBe(secondId);
  });

  it('a new press off the sheet after a lost release holds nothing back', async () => {
    const { session, secondId, open } = await setup();

    press('node');
    await settle();
    press('aside');
    session.select(secondId);
    await settle();
    expect(open()).toBe(secondId);
  });

  it('a press off the sheet holds nothing back', async () => {
    const { session, secondId, open } = await setup();

    press('aside');
    session.select(secondId);
    await settle();
    expect(open()).toBe(secondId);
  });
});

describe('what is started by a key during the wait is waited for too (SSD-952)', () => {
  const reversal = () => {
    let end!: (isRefused: boolean) => void;
    const done = new Promise<ReversalEnd>((resolve) => {
      end = (isRefused) =>
        resolve({
          notice: isRefused ? { kind: 'unsaved' } : null,
          isRefused,
          isUntold: isRefused,
        });
    });

    return { done, end };
  };

  it.each([true, false])('a save under way, button held on the sheet: %s', async (isHeld) => {
    const { storage, session, secondId, edit, written, open } = await setup({ autosave: false });

    if (isHeld) {
      press('node');
      session.select(secondId);
      await settle();
    }

    edit('by a key');
    const write = storage.hold('writeText', (path) => !path.endsWith('/project.json'));

    void session.unsavedWork.save();
    await write.reached;

    if (isHeld) {
      await release();
    } else {
      session.select(secondId);
    }

    await settle();
    expect(session.getSnapshot().leaveQuestion).toBeNull();

    write.release();
    await settle();
    expect(session.getSnapshot().leaveQuestion).toBeNull();
    expect(open()).toBe(secondId);
    expect(await written()).toEqual(['by a key']);
  });

  it.each(['select', 'save answer'])(
    'a reversal started meanwhile: %s waits for it',
    async (way) => {
      const shouldAsk = way === 'save answer';
      const { session, first, idX, secondId, edit, open } = await setup({ autosave: !shouldAsk });

      if (shouldAsk) {
        edit('earlier');
      }

      press('node');
      session.select(secondId);
      await settle();

      if (shouldAsk) {
        session.answerLeave('save');
      }

      const { done, end } = reversal();

      first.trackReversal!(done);
      await release();
      expect(open()).toBe(idX);

      end(false);
      await settle();
      expect(open()).toBe(secondId);
    },
  );

  it.each([
    ['select', 'before'],
    ['select', 'after'],
    ['save answer', 'before'],
    ['save answer', 'after'],
  ])('a reversal refused keeps X and says why: %s, %s the release', async (way, when) => {
    const shouldAsk = way === 'save answer';
    const { session, first, idX, secondId, edit, open } = await setup({ autosave: !shouldAsk });

    if (shouldAsk) {
      edit('earlier');
    }

    press('node');
    session.select(secondId);
    await settle();

    if (shouldAsk) {
      session.answerLeave('save');
    }

    const { done, end } = reversal();

    first.trackReversal!(done);

    if (when === 'before') {
      end(true);
    }

    await settle();
    await release();

    if (when === 'after') {
      end(true);
    }

    await settle();

    expect(open()).toBe(idX);
    expect(session.getSnapshot().notice).toEqual({ kind: 'unsaved' });
    expect(session.getSnapshot().isBusy).toBe(false);
  });
});

describe('the sheet held by a button stays live under what keeps the schema open (SSD-958)', () => {
  type Setup = Awaited<ReturnType<typeof setup>>;
  const projectWrite = (storage: Setup['storage']) =>
    storage.hold('writeText', (path) => path.endsWith('/project.json'));
  const operations: [string, (stage: Setup) => Promise<unknown>][] = [
    ['a renaming of the open one', (stage) => stage.session.rename(stage.idX, 'Zulu')],
    ['a renaming of another', (stage) => stage.session.rename(stage.secondId, 'Zulu')],
    ['a deletion of another', (stage) => stage.session.remove(stage.secondId)],
  ];

  it.each(operations)('%s: live until the release, closed for the rest', async (_, run) => {
    const stage = await setup();

    press('node');
    await settle();
    const write = projectWrite(stage.storage);
    const done = run(stage);

    await write.reached;
    expect(stage.session.getSnapshot()).toMatchObject({ isBusy: true, isUnlocked: true });

    await release();
    expect(stage.session.getSnapshot()).toMatchObject({ isBusy: true, isUnlocked: false });
    write.release();
    await done;
  });

  it('stays live after the release when the gesture edited the schema', async () => {
    const stage = await setup();

    press('node');
    await settle();
    const write = projectWrite(stage.storage);
    const done = stage.session.rename(stage.secondId, 'Zulu');

    await write.reached;
    stage.edit('connected');
    await release();
    expect(stage.session.getSnapshot()).toMatchObject({ isBusy: true, isUnlocked: true });
    write.release();
    await done;
  });

  it('a lost release closes it at a move without a button', async () => {
    const stage = await setup();

    press('node');
    await settle();
    const write = projectWrite(stage.storage);
    const done = stage.session.rename(stage.secondId, 'Zulu');

    await write.reached;
    fire('node', 'pointermove', 0);
    await settle();
    expect(stage.session.getSnapshot().isUnlocked).toBe(false);
    write.release();
    await done;
  });

  it.each(['aside', null])('is closed with no button held on the sheet: %s', async (held) => {
    const stage = await setup();

    if (held) {
      press(held);
    }

    await settle();
    const write = projectWrite(stage.storage);
    const done = stage.session.rename(stage.secondId, 'Zulu');

    await write.reached;
    expect(stage.session.getSnapshot()).toMatchObject({ isBusy: true, isUnlocked: false });
    write.release();
    await done;
  });

  it('the deletion of the open one closes it, also after a renaming in the same queue', async () => {
    const stage = await setup();

    press('node');
    await settle();
    const renaming = projectWrite(stage.storage);
    const renamed = stage.session.rename(stage.secondId, 'Zulu');

    await renaming.reached;
    const removed = stage.session.remove(stage.idX);
    const deleting = projectWrite(stage.storage);

    renaming.release();
    await deleting.reached;
    expect(stage.session.getSnapshot()).toMatchObject({ isBusy: true, isUnlocked: false });
    deleting.release();
    await Promise.all([renamed, removed]);
    expect(stage.open()).toBe(stage.secondId);
  });

  it('a release after its operation has ended does not open the sheet under the next one', async () => {
    const stage = await setup();

    press('node');
    await settle();
    await stage.session.rename(stage.secondId, 'Zulu');
    const write = projectWrite(stage.storage);
    const done = stage.session.remove(stage.idX);

    await write.reached;
    // An edit made under the deletion, so that a stale wait would find the schema worked on
    stage.edit('by a key');
    await release();
    expect(stage.session.getSnapshot()).toMatchObject({ isBusy: true, isUnlocked: false });
    write.release();
    await done;
  });

  const names = (stage: Setup) =>
    stage.session.getSnapshot().project.manifest.schemas.map((entry) => entry.name);

  it.each([true, false])(
    'a creation does not put the new schema under the button, edited: %s',
    async (isEdited) => {
      const stage = await setup();

      vi.useFakeTimers();

      try {
        press('node');
        await vi.advanceTimersByTimeAsync(20);
        const done = stage.session.create('Zulu');

        await vi.advanceTimersByTimeAsync(5000);
        expect(names(stage)).toContain('Zulu');
        expect(stage.open()).toBe(stage.idX);
        expect(stage.session.getSnapshot()).toMatchObject({ isBusy: true, isUnlocked: true });

        if (isEdited) {
          stage.edit('connected');
        }

        fire('node', 'pointerup', 0);
        await vi.advanceTimersByTimeAsync(100);
        await done;
      } finally {
        vi.useRealTimers();
      }

      expect(stage.open() === stage.idX).toBe(isEdited);
      await stage.session.unsavedWork.flush();
      expect(await stage.written()).toEqual(isEdited ? ['connected'] : []);
    },
  );

  it('a press off the sheet holds a creation no longer than its limit', async () => {
    const stage = await setup();

    vi.useFakeTimers();

    try {
      press('aside');
      await vi.advanceTimersByTimeAsync(20);
      const done = stage.session.create('Zulu');

      await vi.advanceTimersByTimeAsync(1100);
      await done;
      expect(stage.open()).not.toBe(stage.idX);
    } finally {
      vi.useRealTimers();
    }
  });
});
