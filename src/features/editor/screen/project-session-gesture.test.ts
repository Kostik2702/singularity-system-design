// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '../../../storage/adapters/memory/memory-storage';
import { createProject, createSchema, loadSchema, type Project } from '../../../storage/projects';
import { ScriptedStorage } from '../../../storage/testing/scripted-storage';
import { createProjectSession, type ReversalEnd } from './project-session';

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Schemas Xray (open) and Alpha; a sheet with a node, and a control beside it. */
async function setup({ autosave = true } = {}) {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = await createProject(storage, '/p', 'Chat');
  if (!created.ok) throw new Error('setup');
  let project: Project = created.value;
  for (const name of ['Xray', 'Alpha']) {
    const next = await createSchema(storage, project, name);
    if (!next.ok) throw new Error('setup');
    project = next.value.project;
  }
  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    getAutosave: () => autosave,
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
    if (!read.ok) throw new Error('read');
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
    expect(session.getSnapshot().unlocked).toBe(true);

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
          refused,
          untold: refused,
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
    if (held) await release();
    else session.select(a);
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
      if (asks) edit('earlier');
      press('node');
      session.select(a);
      await settle();
      if (asks) session.answerLeave('save');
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
    if (asks) edit('earlier');
    press('node');
    session.select(a);
    await settle();
    if (asks) session.answerLeave('save');
    const { done, end } = reversal();
    first.trackReversal!(done);
    if (when === 'before') end(true);
    await settle();
    await release();
    if (when === 'after') end(true);
    await settle();

    expect(open()).toBe(x);
    expect(session.getSnapshot().notice).toEqual({ kind: 'unsaved' });
    expect(session.getSnapshot().busy).toBe(false);
  });
});
