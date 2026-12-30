import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { Project } from '@/common/types/storage/projects/project';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { ignoreCall, confirmAlways } from '@/features/editor/test-support';
import { SchemaList } from './schema-list';

function refuse() {
  return false;
}

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  initI18n('ru');
});

afterEach(cleanup);

const SCHEMAS: ProjectSchemaEntry[] = [
  { id: 'sch_a', file: 'schemas/a.json', name: 'Обзор системы' },
  { id: 'sch_b', file: 'schemas/b.json', name: 'Обмен сообщениями' },
  { id: 'sch_c', file: 'schemas/c.json', name: 'Хранение истории' },
];

function setup(
  activeId: string | null = 'sch_a',
  overrides: Partial<{
    schemas: ProjectSchemaEntry[];
    onCreate: () => Promise<boolean> | boolean;
    onRename: () => Promise<boolean> | boolean;
  }> = {},
) {
  const handlers = {
    onSelect: vi.fn(),
    onCreate: vi.fn(overrides.onCreate ?? (() => true)),
    onRename: vi.fn(overrides.onRename ?? (() => true)),
    onDelete: vi.fn(),
  };

  render(<SchemaList schemas={overrides.schemas ?? SCHEMAS} activeId={activeId} {...handlers} />);

  return handlers;
}

/** A write the test finishes by hand. */
function deferred() {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>((settle) => {
    resolve = settle;
  });

  return { promise, resolve };
}

function createEntry(id: string, name: string): ProjectSchemaEntry {
  return {
    id,
    file: `schemas/${id}.json`,
    name,
  };
}

function row(i: number) {
  return screen.getAllByTestId('schema-item')[i]!;
}

describe('SchemaList: selection', () => {
  it('shows the schemas in array order, the active one marked', () => {
    setup('sch_b');
    expect(screen.getAllByTestId('schema-item').map((element) => element.textContent)).toEqual(
      SCHEMAS.map((entry) => entry.name),
    );
    expect(row(1).getAttribute('data-active')).toBe('true');
    expect(row(0).getAttribute('data-active')).toBe('false');
    expect(
      within(row(1)).getByText('Обмен сообщениями').closest('button')?.getAttribute('aria-current'),
    ).toBe('true');
  });

  it('a click on a row calls onSelect with the id', async () => {
    const props = setup();

    await userEvent.click(within(row(2)).getByRole('button', { name: 'Хранение истории' }));
    expect(props.onSelect.mock.calls).toEqual([['sch_c']]);
  });

  it('each row has two buttons: rename and delete', () => {
    setup();

    for (let i = 0; i < 3; i++) {
      expect(within(row(i)).getByRole('button', { name: 'Переименовать' })).toBeTruthy();
      expect(within(row(i)).getByRole('button', { name: 'Удалить схему' })).toBeTruthy();
    }
  });

  it('the row buttons are reachable from the keyboard', async () => {
    setup();
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    expect(document.activeElement).toBe(
      within(row(0)).getByRole('button', { name: 'Переименовать' }),
    );
  });
});

describe('SchemaList: creation', () => {
  it('the plus opens an input, Enter calls onCreate with the trimmed name', async () => {
    const props = setup();

    await userEvent.click(screen.getByTestId('create-schema'));
    const input = screen.getByRole('textbox', { name: 'Название схемы' });

    expect(document.activeElement).toBe(input);
    // The suggested name is selected: typing replaces it
    await userEvent.keyboard('  Новая  {Enter}');
    expect(props.onCreate.mock.calls).toEqual([['Новая']]);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('an empty or blank name is refused with a message, onCreate is not called', async () => {
    const props = setup();

    await userEvent.click(screen.getByTestId('create-schema'));
    const input = screen.getByRole('textbox');

    await userEvent.clear(input);
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('Введите название');
    await userEvent.type(input, '   {Enter}');
    expect(screen.getByRole('alert').textContent).toBe('Введите название');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toBe(input);
  });

  it('the error goes away when the user types', async () => {
    setup();
    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('a');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Escape cancels, onCreate is not called', async () => {
    const props = setup();

    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.type(screen.getByRole('textbox'), 'Черновик{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(props.onCreate).not.toHaveBeenCalled();
  });
});

describe('SchemaList: the default name and the hint', () => {
  it('the new schema field opens with "Схема N" (schema count + 1), all selected, with a placeholder', async () => {
    const props = setup();

    await userEvent.click(screen.getByTestId('create-schema'));
    const input = screen.getByRole<HTMLInputElement>('textbox');

    expect(input.value).toBe('Схема 4');
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 'Схема 4'.length]);
    expect(input.placeholder).toBe('Название схемы');
    await userEvent.keyboard('{Enter}');
    expect(props.onCreate.mock.calls).toEqual([['Схема 4']]);
  });

  it('a taken name (other case, with spaces) is skipped: "Схема 5"', async () => {
    setup('sch_a', { schemas: [...SCHEMAS, createEntry('sch_d', ' схема 4 ')] });
    await userEvent.click(screen.getByTestId('create-schema'));
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Схема 5');
  });

  it('in an empty project "Схема 1" is offered', async () => {
    setup(null, { schemas: [] });
    await userEvent.click(screen.getByTestId('create-schema'));
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Схема 1');
  });

  it('a rename opens with the current name and no duplicate warning', async () => {
    setup();
    await userEvent.click(within(row(0)).getByRole('button', { name: 'Переименовать' }));
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Обзор системы');
    expect(screen.queryByRole('status')).toBeNull();
  });
});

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

describe('SchemaList: a duplicate name', () => {
  it("another schema's name in another case: a warning under the field; Enter still creates", async () => {
    const props = setup();

    await userEvent.click(screen.getByTestId('create-schema'));
    const input = screen.getByRole('textbox');

    await userEvent.keyboard('  ОБЗОР СИСТЕМЫ ');
    expect(screen.getByRole('status').textContent).toBe('Схема с таким названием уже есть.');
    expect(input.getAttribute('aria-describedby')).toBe(screen.getByRole('status').id);
    await userEvent.keyboard('{Enter}');
    expect(props.onCreate.mock.calls).toEqual([['ОБЗОР СИСТЕМЫ']]);
  });

  it('a unique name has no warning; it goes away when the name is changed', async () => {
    setup();
    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.keyboard('Обзор системы');
    expect(screen.getByRole('status')).toBeTruthy();
    await userEvent.keyboard('!');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it("rename: the own name does not warn, another schema's name does", async () => {
    setup();
    await userEvent.click(within(row(0)).getByRole('button', { name: 'Переименовать' }));
    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.type(screen.getByRole('textbox'), 'обзор системы');
    expect(screen.queryByRole('status')).toBeNull();
    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.type(screen.getByRole('textbox'), 'Обмен сообщениями');
    expect(screen.getByRole('status').textContent).toBe('Схема с таким названием уже есть.');
  });
});

describe('SchemaList: rename', () => {
  it('the icon opens an input with the current name; Enter calls onRename', async () => {
    const props = setup();

    await userEvent.click(within(row(1)).getByRole('button', { name: 'Переименовать' }));
    const input = screen.getByRole<HTMLInputElement>('textbox');

    expect(input.value).toBe('Обмен сообщениями');
    await userEvent.clear(input);
    await userEvent.type(input, ' Чат {Enter}');
    expect(props.onRename.mock.calls).toEqual([['sch_b', 'Чат']]);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('Escape cancels: onRename is not called, the former name stays', async () => {
    const props = setup();

    await userEvent.click(within(row(0)).getByRole('button', { name: 'Переименовать' }));
    await userEvent.type(screen.getByRole('textbox'), 'ХХХ{Escape}');
    expect(props.onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(row(0).textContent).toBe('Обзор системы');
  });

  it('an empty name is refused, the field stays, onRename is not called', async () => {
    const props = setup();

    await userEvent.click(within(row(0)).getByRole('button', { name: 'Переименовать' }));
    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('Введите название');
    expect(screen.getByRole('textbox')).toBeTruthy();
    await userEvent.type(screen.getByRole('textbox'), '   {Enter}');
    expect(props.onRename).not.toHaveBeenCalled();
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

describe('SchemaList: deletion', () => {
  it('the icon opens a confirmation dialog with the name; onDelete is not called yet', async () => {
    const props = setup();

    await userEvent.click(within(row(2)).getByRole('button', { name: 'Удалить схему' }));
    const dialog = screen.getByRole('dialog');

    expect(dialog.textContent).toContain('«Хранение истории»');
    expect(props.onDelete).not.toHaveBeenCalled();
  });

  it('confirming calls onDelete with the id and closes the dialog', async () => {
    const props = setup();

    await userEvent.click(within(row(2)).getByRole('button', { name: 'Удалить схему' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Удалить' }),
    );
    expect(props.onDelete.mock.calls).toEqual([['sch_c']]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('"Cancel" and Escape close the dialog without onDelete', async () => {
    const props = setup();

    await userEvent.click(within(row(0)).getByRole('button', { name: 'Удалить схему' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Отмена' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(within(row(0)).getByRole('button', { name: 'Удалить схему' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(props.onDelete).not.toHaveBeenCalled();
  });

  it("the dialog names the schema's number in the list: same-named ones can be told apart", async () => {
    setup('sch_a', {
      schemas: [
        createEntry('x1', 'Схема 1'),
        createEntry('x2', 'Схема 1'),
        createEntry('x3', 'Схема 2'),
      ],
    });
    await userEvent.click(within(row(1)).getByRole('button', { name: 'Удалить схему' }));
    expect(screen.getByRole('dialog').textContent).toContain('«Схема 1» (2 из 3)');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(row(0)).getByRole('button', { name: 'Удалить схему' }));
    expect(screen.getByRole('dialog').textContent).toContain('«Схема 1» (1 из 3)');
  });
});

/** The list as the screen holds it: a confirmed delete takes the row away. */
function Stateful({
  initial,
  isDeleted = true,
}: {
  initial: ProjectSchemaEntry[];
  isDeleted?: boolean;
}) {
  const [schemas, setSchemas] = useState(initial);

  async function handleDelete(id: string) {
    if (isDeleted) {
      setSchemas((all) => all.filter((entry) => entry.id !== id));
    }

    return isDeleted;
  }

  return (
    <SchemaList
      schemas={schemas}
      activeId={schemas[0]?.id ?? null}
      onSelect={vi.fn()}
      onCreate={vi.fn()}
      onRename={vi.fn()}
      onDelete={handleDelete}
    />
  );
}

async function deleteWithKeyboard(index: number) {
  await userEvent.click(within(row(index)).getByRole('button', { name: 'Удалить схему' }));
  within(screen.getByRole('dialog')).getByRole('button', { name: 'Удалить' }).focus();
  await userEvent.keyboard('{Enter}');
}

/** The row button of a schema by its name: rows move up when one is deleted. */
function rowButton(i: number) {
  return screen.getByRole('button', { name: SCHEMAS[i]!.name });
}

describe('SchemaList: focus after deletion', () => {
  it('of a middle schema: focus goes to the next row', async () => {
    render(<Stateful initial={SCHEMAS} />);
    await deleteWithKeyboard(1);
    await waitFor(() => expect(screen.getAllByTestId('schema-item')).toHaveLength(2));
    await waitFor(() => expect(document.activeElement).toBe(rowButton(2)));
  });

  it('of the last schema: focus goes to the previous row', async () => {
    render(<Stateful initial={SCHEMAS} />);
    await deleteWithKeyboard(2);
    await waitFor(() => expect(document.activeElement).toBe(rowButton(1)));
  });

  it('of the only schema: focus goes to "+"', async () => {
    render(<Stateful initial={[SCHEMAS[0]!]} />);
    await deleteWithKeyboard(0);
    await waitFor(() => expect(screen.queryAllByTestId('schema-item')).toHaveLength(0));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('create-schema')));
  });

  it('a failed deletion: focus does not move to the neighbouring row', async () => {
    render(<Stateful initial={SCHEMAS} isDeleted={false} />);
    await deleteWithKeyboard(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getAllByTestId('schema-item')).toHaveLength(3);
    expect(document.activeElement).not.toBe(rowButton(2));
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

describe('SchemaList: a lost row with an id that is not selector-safe', () => {
  it('hands the focus on', async () => {
    const odd = createEntry('a"b\\', 'Odd');
    const next = createEntry('n', 'Next');
    const props = {
      activeId: null,
      onSelect: () => {},
      onCreate: () => true,
      onRename: () => true,
      onDelete: () => true,
    };
    const view = render(<SchemaList {...props} schemas={[odd, next]} />);

    screen.getByRole('button', { name: 'Odd' }).focus();
    view.rerender(<SchemaList {...props} schemas={[next]} />);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Next' })),
    );
  });
});

describe('SchemaList: a long name', () => {
  it('gives the cut name of a row a title with the whole name', () => {
    const name = 'Схема репликации хранилища истории сообщений между регионами';

    setup('sch_a', { schemas: [{ id: 'sch_a', file: 'schemas/a.json', name }] });
    expect(within(row(0)).getByText(name).getAttribute('title')).toBe(name);
  });
});

const composing = [
  ['isComposing', { isComposing: true }],
  ['keyCode 229', { keyCode: 229 }],
] as const;

describe.each(composing)('SchemaList: composed input (IME), marker %s', (_sign, ime) => {
  const editors = [
    ['a new schema', { button: 'Создать схему', command: 'onCreate', args: ['日本'] }],
    ['rename', { button: 'Переименовать', command: 'onRename', args: ['sch_a', '日本'] }],
  ] as const;

  async function open(button: string, value: string) {
    const handlers = setup();

    await userEvent.click(screen.getAllByRole('button', { name: button })[0]!);
    const input = screen.getByRole<HTMLInputElement>('textbox');

    fireEvent.change(input, { target: { value } });

    return { handlers, input };
  }

  it.each(editors)(
    '%s: the IME Enter and its repeat do not save, a new press saves once',
    async (_name, { button, command, args }) => {
      const { handlers, input } = await open(button, '日本');

      // Not prevented: the key belongs to the input method
      expect(fireEvent.keyDown(input, { key: 'Enter', ...ime })).toBe(true);
      expect(handlers[command]).not.toHaveBeenCalled();
      expect(input.value).toBe('日本');
      expect(document.activeElement).toBe(input);

      for (let i = 0; i < 2; i++) {
        expect(fireEvent.keyDown(input, { key: 'Enter', keyCode: 13, repeat: true })).toBe(false);
      }

      expect(handlers[command]).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(input);

      fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
      await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
      expect(handlers[command].mock.calls).toEqual([args]);
    },
  );

  it.each(editors)(
    '%s: the IME Enter in an empty field shows no error',
    async (_name, { button }) => {
      const { input } = await open(button, '');

      fireEvent.keyDown(input, { key: 'Enter', ...ime });
      expect(screen.queryByRole('alert')).toBeNull();
      fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
      expect(screen.getByRole('alert')).toBeTruthy();
    },
  );

  it.each(editors)(
    '%s: the IME Esc and its repeat do not close the field, a new press does',
    async (_name, { button, command }) => {
      const { handlers, input } = await open(button, '日本');

      expect(fireEvent.keyDown(input, { key: 'Escape', ...ime })).toBe(true);
      expect(screen.queryByRole('textbox')).toBe(input);
      expect(input.value).toBe('日本');
      expect(document.activeElement).toBe(input);

      expect(fireEvent.keyDown(input, { key: 'Escape', keyCode: 27, repeat: true })).toBe(false);
      expect(screen.queryByRole('textbox')).toBe(input);

      fireEvent.keyDown(input, { key: 'Escape', keyCode: 27 });
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(handlers[command]).not.toHaveBeenCalled();
    },
  );
});

describe('SchemaList: the first schema on hold', () => {
  function mount({ strict = false } = {}) {
    let holders = 0;
    const holdFirst = vi.fn(() => {
      holders += 1;

      return () => {
        holders -= 1;
      };
    });
    const list = (
      <SchemaList
        schemas={SCHEMAS}
        activeId={null}
        onSelect={vi.fn()}
        onCreate={vi.fn(() => true)}
        onRename={vi.fn(() => true)}
        onDelete={vi.fn()}
        holdFirst={holdFirst}
      />
    );
    const view = render(strict ? <StrictMode>{list}</StrictMode> : list);

    return { holdFirst, holders: () => holders, unmount: view.unmount };
  }

  const openers = [
    ['the create field', () => screen.getByTestId('create-schema')],
    ['the rename field', () => within(row(1)).getByRole('button', { name: 'Переименовать' })],
    ['the delete question', () => within(row(1)).getByRole('button', { name: 'Удалить схему' })],
  ] as const;

  it.each(openers)('%s: holds while open and releases after Esc', async (_what, opener) => {
    const { holdFirst, holders } = mount();

    expect(holdFirst).not.toHaveBeenCalled();

    await userEvent.click(opener());
    expect(holders()).toBe(1);

    await userEvent.keyboard('{Escape}');
    expect(holders()).toBe(0);
  });

  it.each(openers)('%s in StrictMode: the count returns to zero', async (_what, opener) => {
    const { holders } = mount({ strict: true });

    await userEvent.click(opener());
    expect(holders()).toBe(1);
    await userEvent.keyboard('{Escape}');
    expect(holders()).toBe(0);
  });

  it('unmounting the list releases', async () => {
    const { holders, unmount } = mount();

    await userEvent.click(screen.getByTestId('create-schema'));
    expect(holders()).toBe(1);
    unmount();
    expect(holders()).toBe(0);
  });
});

describe('SchemaList: a duplicate name while a write is running', () => {
  const WARNING = 'Схема с таким названием уже есть.';

  /** The schema with the same name is in the list before the write answers, as when the project is read first. */
  async function sendWhileNameAppears() {
    const write = deferred();
    const props = {
      activeId: 'sch_a',
      onSelect: vi.fn(),
      onCreate: vi.fn(() => write.promise),
      onRename: vi.fn(() => true),
      onDelete: vi.fn(),
    };
    const { rerender } = render(<SchemaList schemas={SCHEMAS} {...props} />);

    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.keyboard('Платежи{Enter}');
    rerender(<SchemaList schemas={[...SCHEMAS, createEntry('sch_new', 'Платежи')]} {...props} />);
    expect(screen.getByRole<HTMLInputElement>('textbox').disabled).toBe(true);
    expect(screen.getAllByTestId('schema-item')).toHaveLength(4);

    return write;
  }

  it('the new schema is already in the list, the write has not answered: no warning', async () => {
    const write = await sendWhileNameAppears();

    expect(screen.queryByText(WARNING)).toBeNull();
    expect(screen.getByRole('textbox').getAttribute('aria-describedby')).toBeNull();
    await act(async () => write.resolve(true));
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('after a refused write the warning again answers to the current list', async () => {
    const write = await sendWhileNameAppears();

    await act(async () => write.resolve(false));
    expect(screen.getByRole<HTMLInputElement>('textbox').disabled).toBe(false);
    expect(screen.getByRole('status').textContent).toBe(WARNING);
  });
});

describe('SchemaList: a schema that left the project', () => {
  const list = (schemas: readonly ProjectSchemaEntry[]) => (
    <SchemaList
      schemas={schemas}
      activeId="sch_a"
      onSelect={ignoreCall}
      onCreate={confirmAlways}
      onRename={refuse}
      onDelete={confirmAlways}
    />
  );
  const [firstEntry, secondEntry, thirdEntry] = SCHEMAS as [
    ProjectSchemaEntry,
    ProjectSchemaEntry,
    ProjectSchemaEntry,
  ];
  const names = () => screen.getAllByTestId('schema-item').map((element) => element.textContent);
  const focusedRow = () => document.activeElement?.closest('[data-schema-id]')?.textContent;

  it.each([
    [
      'the next one',
      { schemas: [firstEntry, secondEntry, thirdEntry], at: 1, expected: thirdEntry.name },
    ],
    [
      'else the previous one',
      { schemas: [firstEntry, secondEntry], at: 1, expected: firstEntry.name },
    ],
  ])('the focus of its row goes to %s', async (_name, { schemas, at, expected }) => {
    const view = render(list(schemas));

    row(at).querySelector('button')!.focus();
    view.rerender(list(schemas.filter((_, i) => i !== at)));
    await waitFor(() => expect(focusedRow()).toBe(expected));
  });

  it('with no row left the focus goes to "+"', async () => {
    const view = render(list([secondEntry]));

    row(0).querySelector('button')!.focus();
    view.rerender(list([]));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('create-schema')));
  });

  it('a focus that left the row is not moved', async () => {
    const view = render(list([firstEntry, secondEntry]));

    row(1).querySelector('button')!.focus();
    screen.getByTestId('create-schema').focus();
    await act(async () => {});
    view.rerender(list([firstEntry]));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(document.activeElement).toBe(screen.getByTestId('create-schema'));
  });

  it('a row with an open name field stays until the field closes', async () => {
    const user = userEvent.setup();
    const view = render(list([firstEntry, secondEntry, thirdEntry]));

    await user.click(within(row(1)).getByRole('button', { name: 'Переименовать' }));
    await user.clear(screen.getByRole('textbox'));
    await user.type(screen.getByRole('textbox'), 'Счета');
    view.rerender(list([firstEntry, thirdEntry]));
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Счета');
    expect(document.activeElement).toBe(screen.getByRole('textbox'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(names()).toEqual([firstEntry.name, thirdEntry.name]);
    await waitFor(() => expect(focusedRow()).toBe(thirdEntry.name));
  });

  it('a row with an open delete question stays, counted, until the answer', async () => {
    const user = userEvent.setup();
    const view = render(list([firstEntry, secondEntry, thirdEntry]));

    await user.click(within(row(1)).getByRole('button', { name: 'Удалить схему' }));
    view.rerender(list([firstEntry, thirdEntry]));
    expect(screen.getByRole('dialog').textContent).toContain('2 из 3');
    await user.click(screen.getByRole('button', { name: 'Отмена' }));
    expect(names()).toEqual([firstEntry.name, thirdEntry.name]);
    await waitFor(() => expect(focusedRow()).toBe(thirdEntry.name));
  });
});

describe('SchemaList: the screen is removed', () => {
  it('focus was in a row: the timers run and leave document alone', () => {
    vi.useFakeTimers();
    const view = render(
      <SchemaList
        schemas={SCHEMAS}
        activeId="sch_a"
        onSelect={vi.fn()}
        onCreate={vi.fn()}
        onRename={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    within(row(1)).getAllByRole('button')[0]!.focus();
    view.unmount();
    const query = vi.spyOn(document, 'querySelectorAll');
    const active = vi.spyOn(document, 'activeElement', 'get');

    vi.runAllTimers();
    expect(query).not.toHaveBeenCalled();
    expect(active).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
});

describe('SchemaList: high contrast', () => {
  const forced = (element: Element) =>
    [...element.classList].filter((className) => className.startsWith('forced-colors:'));

  it('the icon and buttons of the open row are HighlightText, other rows have no mode rules', () => {
    setup('sch_a');
    const [open, other] = [row(0), row(1)];

    expect(forced(open.querySelector('button svg')!)).toEqual([
      'forced-colors:text-[HighlightText]',
    ]);

    for (const name of ['Переименовать', 'Удалить схему']) {
      expect(forced(within(open).getByRole('button', { name }))).toEqual(
        expect.arrayContaining([
          'forced-colors:forced-color-adjust-none',
          'forced-colors:bg-transparent!',
          'forced-colors:text-[HighlightText]!',
          'forced-colors:border-[HighlightText]!',
          'forced-colors:outline-[HighlightText]',
        ]),
      );
    }

    for (const element of other.querySelectorAll('button, svg')) {
      expect(forced(element)).toEqual([]);
    }
  });
});
