// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReversalEnd } from '@/common/types/features/editor/project-session';
import type { Project } from '@/common/types/storage/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, loadSchema } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createProjectSession } from './project-session';

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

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
  const [x, a] = project.manifest.schemas.map((entry) => entry.id) as [string, string];
  const edit = (name: string) =>
    first.store.getState().dispatch({
      type: 'addNode',
      args: { id: name, type: 'cache', name, position: { x: 0, y: 0 } },
    });
  const written = async () => {
    const read = await loadSchema(storage, project, x);

    if (!read.ok) {
      throw new Error('read');
    }

    return read.value.nodes.map((node) => node.name);
  };

  const open = () => session.getSnapshot().session?.schemaId;

  return { storage, session, first, onLeave, x, a, edit, written, open };
}

const fire = (id: string, type: string, buttons: number) => {
  const init = { bubbles: true, buttons, pointerId: 1 };

  document
    .getElementById(id)!
    .dispatchEvent(
      type.startsWith('pointer') ? new PointerEvent(type, init) : new MouseEvent(type, init),
    );
};

const press = (id: string) => {
  fire(id, 'pointerdown', 1);
  fire(id, 'mousedown', 1);
};

const release = async (id = 'node') => {
  fire(id, 'pointerup', 0);
  fire(id, 'mouseup', 0);
  await settle();
};

beforeEach(() => {
  document.body.innerHTML =
    '<div class="react-flow"><div id="node"></div></div><button id="aside"></button>';
});
afterEach(() => release());

describe('a way out waits for the gesture under way on the sheet (SSD-952)', () => {
  it('opens the next schema after the release, with the end of the gesture written', async () => {
    const { session, x, a, edit, written, open } = await setup();

    press('node');
    session.select(a);
    await settle();
    expect(open()).toBe(x);
    expect(session.getSnapshot().isUnlocked).toBe(true);

    edit('moved');
    await release();

    expect(open()).toBe(a);
    expect(await written()).toEqual(['moved']);
    expect(session.getSnapshot().leaveQuestion).toBeNull();
  });

  it('with the autosave off asks after the release, and writes nothing unasked', async () => {
    const { session, x, a, edit, written, open } = await setup({ autosave: false });

    press('node');
    session.select(a);
    await settle();
    expect(session.getSnapshot().leaveQuestion).toBeNull();

    edit('moved');
    await release();

    expect(session.getSnapshot().leaveQuestion).not.toBeNull();
    expect(open()).toBe(x);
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
    const { session, x, a, edit, written, open } = await setup({ autosave: false });

    edit('earlier');
    press('node');
    session.select(a);
    await settle();
    expect(session.getSnapshot().leaveQuestion).not.toBeNull();

    session.answerLeave('save');
    await settle();
    expect(open()).toBe(x);

    edit('moved');
    await release();

    expect(open()).toBe(a);
    expect(await written()).toEqual(['earlier', 'moved']);
  });

  it('has no limit while the button is down', async () => {
    const { session, x, a, open } = await setup();

    vi.useFakeTimers();

    try {
      press('node');
      session.select(a);
      await vi.advanceTimersByTimeAsync(5000);
      expect(open()).toBe(x);
    } finally {
      vi.useRealTimers();
    }

    await release();
    expect(open()).toBe(a);
  });

  it('a second button pressed off the sheet does not end it', async () => {
    const { session, x, a, open } = await setup();

    press('node');
    // a chorded button gives no `pointerdown`
    fire('aside', 'mousedown', 3);
    session.select(a);
    await settle();
    expect(open()).toBe(x);

    await release();
    expect(open()).toBe(a);
  });

  it('a lost release ends with a move without a button', async () => {
    const { session, x, a, open } = await setup();

    press('node');
    session.select(a);
    await settle();
    expect(open()).toBe(x);

    fire('node', 'pointermove', 0);
    await settle();
    expect(open()).toBe(a);
  });

  it('a new press off the sheet after a lost release holds nothing back', async () => {
    const { session, a, open } = await setup();

    press('node');
    await settle();
    press('aside');
    session.select(a);
    await settle();
    expect(open()).toBe(a);
  });

  it('a press off the sheet holds nothing back', async () => {
    const { session, a, open } = await setup();

    press('aside');
    session.select(a);
    await settle();
    expect(open()).toBe(a);
  });
});

describe('what is started by a key during the wait is waited for too (SSD-952)', () => {
  const reversal = () => {
    let end!: (refused: boolean) => void;
    const done = new Promise<ReversalEnd>((resolve) => {
      end = (refused) =>
        resolve({
          notice: refused ? { kind: 'unsaved' } : null,
          isRefused: refused,
          isUntold: refused,
        });
    });

    return { done, end };
  };

  it.each([true, false])('a save under way, button held on the sheet: %s', async (held) => {
    const { storage, session, a, edit, written, open } = await setup({ autosave: false });

    if (held) {
      press('node');
      session.select(a);
      await settle();
    }

    edit('by a key');
    const write = storage.hold('writeText', (path) => !path.endsWith('/project.json'));

    void session.unsavedWork.save();
    await write.reached;

    if (held) {
      await release();
    } else {
      session.select(a);
    }

    await settle();
    expect(session.getSnapshot().leaveQuestion).toBeNull();

    write.release();
    await settle();
    expect(session.getSnapshot().leaveQuestion).toBeNull();
    expect(open()).toBe(a);
    expect(await written()).toEqual(['by a key']);
  });

  it.each(['select', 'save answer'])(
    'a reversal started meanwhile: %s waits for it',
    async (way) => {
      const asks = way === 'save answer';
      const { session, first, x, a, edit, open } = await setup({ autosave: !asks });

      if (asks) {
        edit('earlier');
      }

      press('node');
      session.select(a);
      await settle();

      if (asks) {
        session.answerLeave('save');
      }

      const { done, end } = reversal();

      first.trackReversal!(done);
      await release();
      expect(open()).toBe(x);

      end(false);
      await settle();
      expect(open()).toBe(a);
    },
  );

  it.each([
    ['select', 'before'],
    ['select', 'after'],
    ['save answer', 'before'],
    ['save answer', 'after'],
  ])('a reversal refused keeps X and says why: %s, %s the release', async (way, when) => {
    const asks = way === 'save answer';
    const { session, first, x, a, edit, open } = await setup({ autosave: !asks });

    if (asks) {
      edit('earlier');
    }

    press('node');
    session.select(a);
    await settle();

    if (asks) {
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

    expect(open()).toBe(x);
    expect(session.getSnapshot().notice).toEqual({ kind: 'unsaved' });
    expect(session.getSnapshot().isBusy).toBe(false);
  });
});

describe('the sheet held by a button stays live under what keeps the schema open (SSD-958)', () => {
  type Setup = Awaited<ReturnType<typeof setup>>;
  const projectWrite = (storage: Setup['storage']) =>
    storage.hold('writeText', (path) => path.endsWith('/project.json'));
  const operations: [string, (s: Setup) => Promise<unknown>][] = [
    ['a renaming of the open one', (s) => s.session.rename(s.x, 'Zulu')],
    ['a renaming of another', (s) => s.session.rename(s.a, 'Zulu')],
    ['a deletion of another', (s) => s.session.remove(s.a)],
  ];

  it.each(operations)('%s: live until the release, closed for the rest', async (_, run) => {
    const s = await setup();

    press('node');
    await settle();
    const write = projectWrite(s.storage);
    const done = run(s);

    await write.reached;
    expect(s.session.getSnapshot()).toMatchObject({ isBusy: true, isUnlocked: true });

    await release();
    expect(s.session.getSnapshot()).toMatchObject({ isBusy: true, isUnlocked: false });
    write.release();
    await done;
  });

  it('stays live after the release when the gesture edited the schema', async () => {
    const s = await setup();

    press('node');
    await settle();
    const write = projectWrite(s.storage);
    const done = s.session.rename(s.a, 'Zulu');

    await write.reached;
    s.edit('connected');
    await release();
    expect(s.session.getSnapshot()).toMatchObject({ isBusy: true, isUnlocked: true });
    write.release();
    await done;
  });

  it('a lost release closes it at a move without a button', async () => {
    const s = await setup();

    press('node');
    await settle();
    const write = projectWrite(s.storage);
    const done = s.session.rename(s.a, 'Zulu');

    await write.reached;
    fire('node', 'pointermove', 0);
    await settle();
    expect(s.session.getSnapshot().isUnlocked).toBe(false);
    write.release();
    await done;
  });

  it.each(['aside', null])('is closed with no button held on the sheet: %s', async (held) => {
    const s = await setup();

    if (held) {
      press(held);
    }

    await settle();
    const write = projectWrite(s.storage);
    const done = s.session.rename(s.a, 'Zulu');

    await write.reached;
    expect(s.session.getSnapshot()).toMatchObject({ isBusy: true, isUnlocked: false });
    write.release();
    await done;
  });

  it('the deletion of the open one closes it, also after a renaming in the same queue', async () => {
    const s = await setup();

    press('node');
    await settle();
    const renaming = projectWrite(s.storage);
    const renamed = s.session.rename(s.a, 'Zulu');

    await renaming.reached;
    const removed = s.session.remove(s.x);
    const deleting = projectWrite(s.storage);

    renaming.release();
    await deleting.reached;
    expect(s.session.getSnapshot()).toMatchObject({ isBusy: true, isUnlocked: false });
    deleting.release();
    await Promise.all([renamed, removed]);
    expect(s.open()).toBe(s.a);
  });

  it('a release after its operation has ended does not open the sheet under the next one', async () => {
    const s = await setup();

    press('node');
    await settle();
    await s.session.rename(s.a, 'Zulu');
    const write = projectWrite(s.storage);
    const done = s.session.remove(s.x);

    await write.reached;
    // an edit made under the deletion, so that a stale wait would find the schema worked on
    s.edit('by a key');
    await release();
    expect(s.session.getSnapshot()).toMatchObject({ isBusy: true, isUnlocked: false });
    write.release();
    await done;
  });

  const names = (s: Setup) =>
    s.session.getSnapshot().project.manifest.schemas.map((entry) => entry.name);

  it.each([true, false])(
    'a creation does not put the new schema under the button, edited: %s',
    async (edited) => {
      const s = await setup();

      vi.useFakeTimers();

      try {
        press('node');
        await vi.advanceTimersByTimeAsync(20);
        const done = s.session.create('Zulu');

        await vi.advanceTimersByTimeAsync(5000);
        expect(names(s)).toContain('Zulu');
        expect(s.open()).toBe(s.x);
        expect(s.session.getSnapshot()).toMatchObject({ isBusy: true, isUnlocked: true });

        if (edited) {
          s.edit('connected');
        }

        fire('node', 'pointerup', 0);
        await vi.advanceTimersByTimeAsync(100);
        await done;
      } finally {
        vi.useRealTimers();
      }

      expect(s.open() === s.x).toBe(edited);
      await s.session.unsavedWork.flush();
      expect(await s.written()).toEqual(edited ? ['connected'] : []);
    },
  );

  it('a press off the sheet holds a creation no longer than its limit', async () => {
    const s = await setup();

    vi.useFakeTimers();

    try {
      press('aside');
      await vi.advanceTimersByTimeAsync(20);
      const done = s.session.create('Zulu');

      await vi.advanceTimersByTimeAsync(1100);
      await done;
      expect(s.open()).not.toBe(s.x);
    } finally {
      vi.useRealTimers();
    }
  });
});
