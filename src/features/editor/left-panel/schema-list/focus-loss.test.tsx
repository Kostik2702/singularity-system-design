import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { SchemaList } from '@/features/editor/left-panel/schema-list';
import { setup, deferred, row, resetRussianPage } from './testing/rendered-list';

beforeEach(resetRussianPage);

afterEach(cleanup);

describe('SchemaList: losing focus while creating', () => {
  it('blur with text calls onCreate exactly once with the trimmed name', async () => {
    const props = setup();

    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.keyboard('  Платежи ');
    await userEvent.click(document.body);
    expect(props.onCreate.mock.calls).toEqual([['Платежи']]);
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  });

  it('blur with empty text cancels silently: onCreate is not called, no error, the field is closed', async () => {
    const props = setup();

    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.click(document.body);
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('blur with only spaces also cancels silently', async () => {
    const props = setup();

    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.keyboard('   ');
    await userEvent.click(document.body);
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('Enter then blur: onCreate is called once while the write is running', async () => {
    const write = deferred();
    const props = setup('sch_a', { onCreate: () => write.promise });

    await userEvent.click(screen.getByTestId('create-schema'));
    const input = screen.getByRole('textbox');

    await userEvent.keyboard('Платежи{Enter}');
    fireEvent.blur(input);
    await userEvent.click(document.body);
    write.resolve(true);
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    fireEvent.blur(input);
    expect(props.onCreate.mock.calls).toEqual([['Платежи']]);
  });

  it('Escape then blur: onCreate is not called', async () => {
    const props = setup();

    await userEvent.click(screen.getByTestId('create-schema'));
    const input = screen.getByRole('textbox');

    await userEvent.keyboard('Черновик{Escape}');
    fireEvent.blur(input);
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('while the write is running the field is disabled', async () => {
    const write = deferred();

    setup('sch_a', { onCreate: () => write.promise });
    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.keyboard('Платежи{Enter}');
    expect(screen.getByRole<HTMLInputElement>('textbox').disabled).toBe(true);
    // A disabled field must not keep the focus: a dialog taking it later would blur it inside a commit
    expect(document.activeElement).not.toBe(screen.getByRole('textbox'));
    write.resolve(true);
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  });

  it('onCreate → false: the field keeps the text and focus, another Enter retries', async () => {
    const results = [false, true];
    const props = setup('sch_a', { onCreate: () => Promise.resolve(results.shift()!) });

    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.keyboard('Платежи{Enter}');
    await waitFor(() => expect(props.onCreate).toHaveBeenCalledTimes(1));
    const input = await screen.findByRole<HTMLInputElement>('textbox');

    await waitFor(() => expect(input.disabled).toBe(false));
    expect(input.value).toBe('Платежи');
    expect(document.activeElement).toBe(input);
    expect(screen.queryByRole('alert')).toBeNull();

    await userEvent.keyboard('{Enter}');
    expect(props.onCreate.mock.calls).toEqual([['Платежи'], ['Платежи']]);
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  });

  it('a failure after focus moved away (a dialog): the field stays, but focus is not taken back', async () => {
    const write = deferred();
    const props = setup('sch_a', { onCreate: () => write.promise });

    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.keyboard('Платежи{Enter}');
    const elsewhere = within(row(0)).getByRole('button', { name: 'Переименовать' });

    elsewhere.focus();
    write.resolve(false);
    await waitFor(() => expect(screen.getByRole<HTMLInputElement>('textbox').disabled).toBe(false));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(props.onCreate).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(elsewhere);
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Платежи');
  });

  it('blur with onCreate → false: the field keeps the text', async () => {
    const props = setup('sch_a', { onCreate: () => false });

    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.keyboard('Платежи');
    await userEvent.click(document.body);
    await waitFor(() => expect(props.onCreate).toHaveBeenCalledTimes(1));
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Платежи');
  });

  it('a rejected (thrown) onCreate is the same as false', async () => {
    setup('sch_a', { onCreate: () => Promise.reject(new Error('disk')) });
    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.keyboard('Платежи{Enter}');
    const input = await screen.findByRole<HTMLInputElement>('textbox');

    await waitFor(() => expect(input.disabled).toBe(false));
    expect(input.value).toBe('Платежи');
  });
});

describe('SchemaList: losing focus while renaming', () => {
  it('blur with new text calls onRename exactly once', async () => {
    const props = setup();

    await userEvent.click(within(row(1)).getByRole('button', { name: 'Переименовать' }));
    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.keyboard(' Через клик мимо ');
    await userEvent.click(document.body);
    expect(props.onRename.mock.calls).toEqual([['sch_b', 'Через клик мимо']]);
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  });

  it('blur with empty text or the former name: onRename is not called, the field is closed', async () => {
    const props = setup();

    await userEvent.click(within(row(0)).getByRole('button', { name: 'Переименовать' }));
    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.click(document.body);
    expect(screen.queryByRole('textbox')).toBeNull();
    await userEvent.click(within(row(0)).getByRole('button', { name: 'Переименовать' }));
    await userEvent.click(document.body);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(props.onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Enter then blur: onRename once', async () => {
    const write = deferred();
    const props = setup('sch_a', { onRename: () => write.promise });

    await userEvent.click(within(row(0)).getByRole('button', { name: 'Переименовать' }));
    const input = screen.getByRole('textbox');

    await userEvent.keyboard('Платежи{Enter}');
    fireEvent.blur(input);
    write.resolve(true);
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(props.onRename).toHaveBeenCalledTimes(1);
  });

  it('onRename → false: the field keeps the text, the former name is not put back', async () => {
    const props = setup('sch_a', { onRename: () => Promise.resolve(false) });

    await userEvent.click(within(row(0)).getByRole('button', { name: 'Переименовать' }));
    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.keyboard('Платежи{Enter}');
    await waitFor(() => expect(props.onRename).toHaveBeenCalledTimes(1));
    const input = screen.getByRole<HTMLInputElement>('textbox');

    await waitFor(() => expect(input.disabled).toBe(false));
    expect(input.value).toBe('Платежи');
  });
});

// The name field loses focus to a press on another element, and the write ends before the release: the screen is
// rebuilt around the new schema, keyed by the session, and the press must still click what it pressed.
describe('SchemaList: the click on which a field lost focus is not lost', () => {
  async function wired() {
    const storage = new ScriptedStorage(new MemoryStorage());
    const created = await createProject(
      storage,
      { root: '/p', name: 'Chat' },
      { now: () => new Date(2020, 0, 2) },
    );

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

    const onLeave = vi.fn();
    const session: ProjectSession = createProjectSession({
      storage,
      initial: project,
      isAutosaveOn: () => true,
      onLeave,
    });

    session.start();
    await settle();

    function Harness() {
      const snap = useSyncExternalStore(session.subscribe, session.getSnapshot);

      return (
        <div key={snap.session?.key ?? 'none'}>
          <button onClick={() => session.leave()}>К проектам</button>
          <p data-testid="notice">{snap.notice?.kind ?? ''}</p>
          <SchemaList
            schemas={snap.project.manifest.schemas}
            activeId={snap.session?.schemaId ?? null}
            onSelect={session.select}
            onCreate={async (name) => (await session.create(name)).ok}
            onRename={async (id, name) => (await session.rename(id, name)).ok}
            onDelete={async (id) => (await session.remove(id)).ok}
          />
        </div>
      );
    }

    render(<Harness />);

    return { storage, session, onLeave };
  }

  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  const activeName = () =>
    screen.getAllByTestId('schema-item').find((element) => element.dataset.active === 'true')
      ?.textContent;

  async function press(user: ReturnType<typeof userEvent.setup>, target: Element) {
    await user.pointer({ keys: '[MouseLeft>]', target });
    await settle(); // The write ends while the button is still down
  }

  const lift = (user: ReturnType<typeof userEvent.setup>, target: Element) =>
    user.pointer({ keys: '[/MouseLeft]', target });

  it('pressing another schema: after the write the new one is created and the pressed row is open', async () => {
    const { session } = await wired();
    const user = userEvent.setup();

    await user.click(screen.getByTestId('create-schema'));
    const target = row(1).querySelector('button')!;

    await press(user, target);
    await lift(user, target);
    await settle();

    expect(session.getSnapshot().project.manifest.schemas.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Beta',
      'Схема 3',
    ]);
    expect(activeName()).toBe('Beta');
  });

  // The row that is open when the field loses focus: the create is about to replace it, so a click on it
  // is a way out like any other (the session used to take it for "already open" and drop it).
  it('pressing the open row: after the write the new one is created and the pressed row is open again', async () => {
    const { session } = await wired();

    expect(activeName()).toBe('Alpha');
    const user = userEvent.setup();

    await user.click(screen.getByTestId('create-schema'));
    const target = row(0).querySelector('button')!;

    await press(user, target);
    expect(activeName()).toBe('Alpha');
    await lift(user, target);
    await settle();

    expect(session.getSnapshot().project.manifest.schemas.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Beta',
      'Схема 3',
    ]);
    expect(activeName()).toBe('Alpha');
    expect(row(0).dataset.active).toBe('true');
  });

  it('pressing "Back to projects": the schema is created, then leaving happens exactly once', async () => {
    const { session, onLeave } = await wired();
    const user = userEvent.setup();

    await user.click(screen.getByTestId('create-schema'));
    const target = screen.getByRole('button', { name: 'К проектам' });

    await press(user, target);
    expect(onLeave).not.toHaveBeenCalled();
    await lift(user, target);
    await settle();

    expect(session.getSnapshot().project.manifest.schemas).toHaveLength(3);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('the write failed before the release: no leaving, the field keeps the text, the error is shown', async () => {
    const { storage, onLeave } = await wired();
    const user = userEvent.setup();

    await user.click(screen.getByTestId('create-schema'));
    storage.failOn('writeText', { match: (path) => path.includes('/schemas/'), times: 1 });
    const target = screen.getByRole('button', { name: 'К проектам' });

    await press(user, target);
    await lift(user, target);
    await settle();

    expect(onLeave).not.toHaveBeenCalled();
    expect(screen.getByTestId('notice').textContent).toBe('create');
    expect(within(screen.getByTestId('schema-name-editor')).getByRole('textbox')).toHaveProperty(
      'value',
      'Схема 3',
    );
  });
});
