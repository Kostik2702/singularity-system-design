// Enter and Escape that end composed input are not commands, and a held key repeats nothing.
// Cases that need a real browser are in tests/e2e/projects/ime-keys.spec.ts.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { SchemaList } from '@/features/editor/left-panel/schema-list';
import { ProjectsScreen } from '@/features/projects';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';

const ROOT = '/projects';

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  initI18n('en');
});

afterEach(cleanup);

/** MemoryStorage has no delays of its own, so one turn lets everything the field started reach it */
function settle() {
  return act(async () => {
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
}

interface Opened {
  input: HTMLInputElement;
  /** project names on disk, or the calls that create and rename a schema */
  done(): Promise<string[]>;
  /** failed tries count as well */
  attempts(): number;
  /** `true` makes writing fail, `false` lets it pass again */
  refuse(isOn: boolean): void;
}

function ignoreOpen() {
  // the suite never leaves the projects screen
}

function ignoreSelect() {
  // switching schemas is not under test
}

function refuseDelete() {
  return false;
}

async function openProject(): Promise<Opened> {
  const storage = new ScriptedStorage(new MemoryStorage());

  render(
    <AppContextProvider value={fakeAppContext({ storage, projectsRoot: ROOT })}>
      <ProjectsScreen onOpen={ignoreOpen} />
    </AppContextProvider>,
  );
  await screen.findByTestId('projects-empty');
  await userEvent.click(screen.getByTestId('create-project'));
  const manifest = (path: string) => path.endsWith('/project.json');

  return {
    input: screen.getByLabelText<HTMLInputElement>('Project name'),
    async done() {
      await settle();
      const { inner } = storage;

      const hasRoot = await inner.exists(ROOT);

      if (!hasRoot) {
        return [];
      }

      const names: string[] = [];

      for (const entry of await inner.list(ROOT)) {
        const file = inner.join(ROOT, entry.name, 'project.json');

        const hasFile = await inner.exists(file);

        if (hasFile) {
          names.push((JSON.parse(await inner.readText(file)) as { name: string }).name);
        }
      }

      return names;
    },
    attempts: () =>
      storage.log.filter(({ op, path }) => op === 'writeText' && manifest(path)).length,
    refuse: (isOn) =>
      isOn
        ? storage.failOn('writeText', { match: manifest, times: Infinity })
        : storage.clearFailures(),
  };
}

async function openSchema(button: 'New diagram' | 'Rename'): Promise<Opened> {
  const done: string[] = [];
  let attempts = 0;
  let isRefused = false;
  const run = async (command: string) => {
    attempts++;
    await Promise.resolve();

    if (isRefused) {
      return false;
    }

    done.push(command);

    return true;
  };

  function Panel() {
    const [schemas, setSchemas] = useState([{ id: 'a', file: 'schemas/a.json', name: 'Заказы' }]);

    async function handleCreate(name: string) {
      const ok = await run(name);

      if (ok) {
        setSchemas((all) => [...all, { id: 'b', file: 'schemas/b.json', name }]);
      }

      return ok;
    }

    async function handleRename(id: string, name: string) {
      const ok = await run(name);

      if (ok) {
        setSchemas((all) => all.map((schema) => (schema.id === id ? { ...schema, name } : schema)));
      }

      return ok;
    }

    return (
      <SchemaList
        schemas={schemas}
        activeId="a"
        onSelect={ignoreSelect}
        onDelete={refuseDelete}
        onCreate={handleCreate}
        onRename={handleRename}
      />
    );
  }

  render(<Panel />);
  await userEvent.click(screen.getByRole('button', { name: button }));

  return {
    input: screen.getByLabelText<HTMLInputElement>('Diagram name'),
    async done() {
      await settle();

      return done;
    },
    attempts: () => attempts,
    refuse: (isOn) => {
      isRefused = isOn;
    },
  };
}

const FIELDS = [
  ['Название нового проекта', openProject],
  ['Название новой схемы', () => openSchema('New diagram')],
  ['Название схемы при переименовании', () => openSchema('Rename')],
] as const;
const [, CREATE_SCHEMA, RENAME_SCHEMA] = FIELDS;
const SIGNS = [
  ['isComposing', { isComposing: true }],
  ['keyCode 229', { keyCode: 229 }],
] as const;
const PAIRS = FIELDS.flatMap(([field, open]) =>
  SIGNS.map(([sign, ime]) => [field, sign, { open, ime }] as const),
);

function type(input: HTMLInputElement, value: string) {
  fireEvent.change(input, { target: { value } });
}

function enter(input: Element, extra: KeyboardEventInit = {}) {
  return fireEvent.keyDown(input, { key: 'Enter', keyCode: 13, ...extra });
}

function escape(input: Element, extra: KeyboardEventInit = {}) {
  return fireEvent.keyDown(input, { key: 'Escape', keyCode: 27, ...extra });
}

function expectOpen(input: HTMLInputElement, value: string) {
  expect(input.isConnected).toBe(true);
  expect(input.disabled).toBe(false);
  expect(input.value).toBe(value);
  expect(document.activeElement).toBe(input);
}

describe('SSD-863 клавиши составного ввода', () => {
  it.each(PAIRS)(
    'S-1 %s, %s: Enter команду не выполняет, действие клавиши не отменено',
    async (_field, _sign, { open, ime }) => {
      const { input, done } = await open();

      type(input, '日本');
      const isKept = enter(input, ime);

      expect(await done()).toEqual([]);
      expectOpen(input, '日本');
      expect(isKept).toBe(true);
    },
  );

  it.each(FIELDS.slice(0, 2))(
    'S-2 %s: Enter ввода в пустом поле ошибку не показывает, обычный показывает',
    async (_field, open) => {
      const { input, done } = await open();

      type(input, '');
      enter(input, { keyCode: 229 });
      expect(screen.queryByText('Enter a name')).toBeNull();
      expect(input.getAttribute('aria-invalid')).toBeNull();
      enter(input);
      expect(screen.getByText('Enter a name')).toBeTruthy();
      expect(await done()).toEqual([]);
    },
  );

  it.each(SIGNS)(
    'S-3 переименование схемы, %s: Esc ввода оставляет поле открытым',
    async (_, ime) => {
      const { input, done } = await RENAME_SCHEMA[1]();

      type(input, 'Заказы 日本');
      const isKept = escape(input, ime);

      expect(await done()).toEqual([]);
      expectOpen(input, 'Заказы 日本');
      expect(isKept).toBe(true);
    },
  );

  it.each(SIGNS)(
    'S-4 окно «Создать проект», %s: Esc ввода окно не закрывает, обычный закрывает',
    async (_sign, ime) => {
      const { input, done } = await openProject();

      type(input, '日本');
      escape(input, ime);
      expect(await done()).toEqual([]);
      expect(screen.getByRole('dialog')).toBeTruthy();
      expectOpen(input, '日本');
      escape(input);
      expect(await done()).toEqual([]);
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );

  it.each(FIELDS)(
    'S-5 %s: обычный Enter сразу за Enter ввода выполняет команду один раз',
    async (_field, open) => {
      const { input, done, attempts } = await open();

      type(input, '한글');
      enter(input, { isComposing: true });
      expect(attempts()).toBe(0);
      fireEvent.compositionEnd(input, { data: '한글' });
      enter(input);
      expect(await done()).toEqual(['한글']);
      expect(attempts()).toBe(1);
      expect(input.isConnected).toBe(false);
    },
  );

  it('S-6 обычный Esc после Esc ввода отменяет переименование', async () => {
    const { input, done } = await RENAME_SCHEMA[1]();

    type(input, 'Заказы 日本');
    escape(input, { keyCode: 229 });
    expectOpen(input, 'Заказы 日本');
    escape(input);
    expect(await done()).toEqual([]);
    expect(input.isConnected).toBe(false);
    expect(screen.getByTestId('schema-item').textContent).toBe('Заказы');
  });

  it.each(FIELDS)(
    'S-10 %s: удержание Enter, который завершил ввод, ничего не пишет; новое нажатие пишет один раз',
    async (_field, open) => {
      const { input, done, attempts } = await open();

      type(input, '日本');
      enter(input, { keyCode: 229 });
      enter(input, { repeat: true });
      enter(input, { repeat: true });
      expect(await done()).toEqual([]);
      expectOpen(input, '日本');
      fireEvent.keyUp(input, { key: 'Enter', keyCode: 13 });
      enter(input);
      expect(await done()).toEqual(['日本']);
      expect(attempts()).toBe(1);
    },
  );
});

describe('SSD-863 зажатая клавиша (FR-4)', () => {
  it.each([CREATE_SCHEMA, RENAME_SCHEMA])(
    '%s: автоповтор Esc поле не закрывает, новое нажатие закрывает',
    async (_field, open) => {
      const { input, done } = await open();

      type(input, '日本');
      escape(input, { keyCode: 229 });
      escape(input, { repeat: true });
      escape(input, { repeat: true });
      expectOpen(input, '日本');
      escape(input);
      expect(input.isConnected).toBe(false);
      expect(await done()).toEqual([]);
    },
  );

  it.each([CREATE_SCHEMA, RENAME_SCHEMA])(
    '%s, поле пустое: автоповтор Enter ошибку не показывает, новое нажатие показывает',
    async (_field, open) => {
      const { input, done, attempts } = await open();

      type(input, '');
      enter(input, { repeat: true });
      enter(input, { repeat: true });
      expect(screen.queryByText('Enter a name')).toBeNull();
      expect(await done()).toEqual([]);
      expectOpen(input, '');
      enter(input);
      expect(screen.getByText('Enter a name')).toBeTruthy();
      expectOpen(input, '');
      expect(attempts()).toBe(0);
    },
  );

  it.each([CREATE_SCHEMA, RENAME_SCHEMA])(
    '%s, поле пустое: автоповтор Esc поле не закрывает, новое нажатие закрывает',
    async (_field, open) => {
      const { input, done } = await open();

      type(input, '');
      escape(input, { repeat: true });
      escape(input, { repeat: true });
      expectOpen(input, '');
      escape(input);
      expect(input.isConnected).toBe(false);
      expect(await done()).toEqual([]);
    },
  );

  it('зажатый Esc окно «Создать проект» закрывает, как раньше (G-2)', async () => {
    const { input, done } = await openProject();

    type(input, '日本');
    escape(input, { repeat: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await done()).toEqual([]);
  });

  it.each(FIELDS)(
    '%s: запись отказала, удержание Enter её не повторяет, новое нажатие повторяет один раз',
    async (_field, open) => {
      const { input, done, attempts, refuse } = await open();

      refuse(true);
      type(input, '日本');
      enter(input);
      expect(await done()).toEqual([]);
      const refusedOnce = attempts();

      expect(refusedOnce).toBeGreaterThan(0);
      expect(input.isConnected).toBe(true);
      expect(input.disabled).toBe(false);

      for (let i = 0; i < 3; i++) {
        enter(input, { repeat: true });
        await settle();
      }

      expect(attempts()).toBe(refusedOnce);
      refuse(false);
      enter(input);
      expect(await done()).toEqual(['日本']);
    },
  );
});
