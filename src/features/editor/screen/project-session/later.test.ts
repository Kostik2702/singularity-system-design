// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { sessionState, holdManifestWrite } from '@/features/editor/screen/test-support';
import { createProjectSession } from '@/features/editor/screen/project-session';

function settle() {
  return vi.advanceTimersByTimeAsync(0);
}

function mouse(type: string, buttons: number, target: Element | Document = document) {
  return target.dispatchEvent(new MouseEvent(type, { bubbles: true, buttons }));
}

function press(target?: Element) {
  return mouse('mousedown', 1, target);
}

function lift() {
  return mouse('mouseup', 0);
}

function plain(type: string) {
  return document.dispatchEvent(new Event(type, { bubbles: true }));
}

beforeEach(() => vi.useFakeTimers());

afterEach(async () => {
  mouse('mousemove', 0);
  plain('dragend');
  plain('pointercancel');
  await settle();
  vi.useRealTimers();
  document.body.replaceChildren();
});

async function setup({ autosave = true } = {}) {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = await createProject(storage, { root: '/p', name: 'Chat' });

  if (!created.ok) {
    throw new Error('setup');
  }

  let project: Project = created.value;

  for (const name of ['Alpha', 'Beta']) {
    const next = await createSchema({ adapter: storage, project }, name);

    if (!next.ok) {
      throw new Error('setup');
    }

    project = next.value.project;
  }

  const flags = { autosave };
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => flags.autosave,
    onLeave: vi.fn(),
  });

  session.start();
  await settle();
  const first = session.getSnapshot().session!;

  return { storage, session, first, flags };
}

function openKey(session: ProjectSession) {
  return sessionState(session).session!.key;
}

function edit(session: ProjectSession, name = 'edited') {
  return sessionState(session).session!.store.getState().dispatch({ type: 'renameSchema', name });
}

function column() {
  const right = document.createElement('div');

  right.setAttribute('data-keeps-schema', '');
  const input = document.createElement('input');

  right.append(input);
  document.body.append(right);

  return input;
}

describe('the press that began a creation is carried through', () => {
  it('the screen is open until the release and closed from it to the end', async () => {
    const { storage, session } = await setup();
    const write = holdManifestWrite(storage);

    press();
    void session.create('Gamma');
    expect(sessionState(session)).toMatchObject({ isBusy: true, isUnlocked: true });

    lift();
    await settle();
    expect(sessionState(session)).toMatchObject({ isBusy: true, isUnlocked: false });

    write.release();
    await settle();
    expect(sessionState(session)).toMatchObject({ isBusy: false, isUnlocked: false });
  });

  it('a creation without a press closes the screen at once', async () => {
    const { session } = await setup();

    void session.create('Gamma');
    expect(sessionState(session).isUnlocked).toBeFalsy();
    await settle();
  });

  it('a press in the right column keeps the open schema and the screen open', async () => {
    const { storage, session, first } = await setup();
    const write = holdManifestWrite(storage);

    press(column());
    const creating = session.create('Gamma');

    lift();
    await settle();

    expect(sessionState(session).isUnlocked).toBe(true);
    expect(session.addLater!({ type: 'queue' })).toBe(false);
    write.release();
    await settle();

    expect(await creating).toEqual({ ok: true });
    expect(sessionState(session).session).toBe(first);
    expect(sessionState(session).project.manifest.schemas).toHaveLength(3);
  });

  it('a native drag is waited for past pointercancel and the limit, until dragend', async () => {
    const { session, first } = await setup();

    press();
    void session.create('Gamma');
    plain('dragstart');
    plain('pointercancel');
    await vi.advanceTimersByTimeAsync(5000);
    expect(sessionState(session).session).toBe(first);
    expect(sessionState(session).isUnlocked).toBe(true);

    plain('drop');
    plain('dragend');
    await settle();
    expect(sessionState(session).session).not.toBe(first);
  });

  it('a drag begun after the screen was closed holds the new schema back too', async () => {
    const { storage, session, first } = await setup();
    const write = holdManifestWrite(storage);

    void session.create('Gamma');
    press();
    plain('dragstart');
    plain('pointercancel');
    write.release();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sessionState(session).session).toBe(first);

    plain('dragend');
    await settle();
    expect(sessionState(session).session).not.toBe(first);
  });

  it('a second press is waited for too', async () => {
    const { storage, session, first } = await setup();
    const write = holdManifestWrite(storage);

    press();
    void session.create('Gamma');
    lift();
    await settle();
    press();
    write.release();
    await vi.advanceTimersByTimeAsync(500);
    expect(sessionState(session).session).toBe(first);

    lift();
    await settle();
    expect(sessionState(session).session).not.toBe(first);
  });
});

describe('a type of the palette chosen during a creation', () => {
  it('is handed once to the new schema, in the order of the choices', async () => {
    const { session } = await setup();

    press();
    void session.create('Gamma');
    expect(session.addLater!({ type: 'queue' })).toBe(true);
    expect(session.addLater!({ type: 'service' })).toBe(true);
    expect(session.takeLater!(openKey(session))).toBeNull();

    lift();
    await settle();

    const key = openKey(session);

    expect(session.takeLater!(key)).toEqual([{ type: 'queue' }, { type: 'service' }]);
    expect(session.takeLater!(key)).toBeNull();
  });

  it('is taken while the open schema is still written before the creation', async () => {
    const { storage, session } = await setup();

    edit(session);
    const write = holdManifestWrite(storage);

    void session.create('Gamma');
    expect(session.addLater!({ type: 'queue' })).toBe(true);
    write.release();
    await settle();
    expect(session.takeLater!(openKey(session))).toEqual([{ type: 'queue' }]);
  });

  it('is not taken when nothing runs, on a renaming by Enter and on a deletion', async () => {
    const { session, first } = await setup();

    expect(session.addLater!({ type: 'queue' })).toBe(false);
    void session.rename(first.schemaId, 'Gamma');
    expect(session.addLater!({ type: 'queue' })).toBe(false);
    await settle();
    void session.remove(first.schemaId);
    expect(session.addLater!({ type: 'queue' })).toBe(false);
    await settle();
  });

  it('a renaming begun by a press hands it to the open schema, also when it fails', async () => {
    const { storage, session, first } = await setup();

    storage.failOn('writeText', {
      match: (path) => path.endsWith('/project.json'),
      times: 1,
      error: new Error('full'),
    });
    press();
    void session.rename(first.schemaId, 'Gamma');
    expect(session.addLater!({ type: 'queue' })).toBe(true);
    lift();
    await settle();
    expect(sessionState(session).notice).toMatchObject({ kind: 'rename' });
    expect(session.takeLater!(first.key)).toEqual([{ type: 'queue' }]);
  });

  // The write of a renaming may end long before the button is let go (a fast disk)
  it.each([
    ['passes', 0],
    ['fails', 1],
  ])(
    'chosen after the write of a renaming by a press %s, it is still handed over',
    async (_name, failures) => {
      const { storage, session, first } = await setup();

      if (failures > 0) {
        storage.failOn('writeText', {
          match: (path) => path.endsWith('/project.json'),
          times: failures,
          error: new Error('full'),
        });
      }

      press();
      void session.rename(first.schemaId, 'Gamma');
      await settle();
      expect(sessionState(session).isBusy).toBe(true);
      expect(session.addLater!({ type: 'queue' })).toBe(true);

      lift();
      await settle();
      expect(sessionState(session).isBusy).toBe(false);
      expect(session.takeLater!(first.key)).toEqual([{ type: 'queue' }]);
    },
  );

  // The click of the press comes with the release, after "+" was pressed out of the name field
  it.each([
    [
      'saves the schema',
      ({ first }: Awaited<ReturnType<typeof setup>>) => {
        void first.persistence.save();
      },
    ],
    [
      'switches the autosave on',
      ({ flags }: Awaited<ReturnType<typeof setup>>) => {
        flags.autosave = true;
      },
    ],
  ])('autosave off, the press that %s: nothing to lose, no question', async (_name, click) => {
    const world = await setup({ autosave: false });
    const { storage, session, first } = world;

    edit(session);
    const asked = vi.fn();

    session.subscribe(() => {
      if (sessionState(session).leaveQuestion !== null) {
        asked();
      }
    });

    const write = storage.hold('writeText', (path) => path.includes('/schemas/'));

    press();
    void session.create('Gamma');

    lift();
    click(world);
    await settle();
    expect(asked).not.toHaveBeenCalled();
    await write.reached;
    expect(sessionState(session).session).toBe(first);
    write.release();
    await settle();

    expect(asked).not.toHaveBeenCalled();
    expect(sessionState(session).session).not.toBe(first);
    expect(first.persistence.hasUnsavedChanges()).toBe(false);
  });

  it('autosave off, the write of the press "Save" fails: asked with the reason', async () => {
    const { storage, session, first } = await setup({ autosave: false });

    edit(session);
    storage.failOn('writeText', {
      match: (path) => path.includes('/schemas/'),
      times: 1,
      error: new Error('full'),
    });
    press();
    void session.create('Gamma');

    lift();
    void first.persistence.save();
    await settle();

    expect(sessionState(session).leaveQuestion?.error).toBeTruthy();
    expect(sessionState(session).session).toBe(first);
    session.answerLeave('cancel');
  });

  it('is forgotten when the creation fails; the next one hands nothing over', async () => {
    const { storage, session, first } = await setup();

    storage.failOn('writeText', {
      match: (path) => path.includes('/schemas/'),
      times: 1,
      error: new Error('full'),
    });
    press();
    void session.create('Gamma');
    session.addLater!({ type: 'queue' });
    lift();
    await settle();
    expect(sessionState(session).session).toBe(first);
    expect(session.takeLater!(first.key)).toBeNull();

    void session.create('Gamma');
    await settle();
    expect(session.takeLater!(openKey(session))).toEqual([]);
  });

  it('autosave off: asked at the release, not under the press; "Save" hands it over', async () => {
    const { session, first } = await setup({ autosave: false });

    edit(session);
    press();
    void session.create('Gamma');
    session.addLater!({ type: 'queue' });
    await vi.advanceTimersByTimeAsync(100);
    expect(sessionState(session).leaveQuestion).toBeNull();

    lift();
    await settle();
    expect(sessionState(session).leaveQuestion).not.toBeNull();
    expect(sessionState(session).session).toBe(first);
    session.answerLeave('save');
    await settle();

    expect(sessionState(session).session).not.toBe(first);
    expect(session.takeLater!(openKey(session))).toEqual([{ type: 'queue' }]);
  });

  it('"Cancel" forgets it', async () => {
    const { session, first } = await setup({ autosave: false });

    edit(session);
    press();
    void session.create('Gamma');
    session.addLater!({ type: 'queue' });
    lift();
    await settle();
    session.answerLeave('cancel');
    await settle();
    expect(session.takeLater!(first.key)).toBeNull();

    void session.create('Delta');
    session.answerLeave('discard');
    await settle();
    expect(session.takeLater!(openKey(session))).toEqual([]);
  });

  it('autosave off, the open schema edited by the same press: no question, it stays', async () => {
    const { session, first } = await setup({ autosave: false });

    edit(session);
    press();
    void session.create('Gamma');
    edit(session, 'edited again');
    lift();
    await settle();
    expect(sessionState(session).leaveQuestion).toBeNull();
    expect(sessionState(session).session).toBe(first);
    expect(sessionState(session).isBusy).toBe(false);
    expect(sessionState(session).project.manifest.schemas).toHaveLength(3);
  });

  it('a failed write of the open schema is asked about at the release too', async () => {
    const { storage, session } = await setup();

    edit(session);
    storage.failOn('writeText', {
      match: (path) => path.includes('/schemas/'),
      times: Infinity,
      error: new Error('full'),
    });
    press();
    void session.create('Gamma');
    await vi.advanceTimersByTimeAsync(100);
    expect(sessionState(session).leaveQuestion).toBeNull();

    lift();
    await settle();
    expect(sessionState(session).leaveQuestion?.error).toBeTruthy();
    session.answerLeave('cancel');
  });
});
