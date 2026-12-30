import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { initI18n } from '@/i18n';
import { Inspector } from './inspector';

beforeEach(() => {
  initI18n('ru');
});

afterEach(() => {
  cleanup();
  document.body.querySelectorAll('[data-test-overlay]').forEach((element) => element.remove());
  document.body.removeAttribute('inert');
});

const schema: SchemaFile = {
  formatVersion: 1,
  id: 's1',
  kind: 'system',
  name: 'S',
  nodes: [
    { id: 'n1', type: 'service', name: 'Chat Server', description: 'Держит соединения' },
    { id: 'n2', type: 'client', name: 'UI' },
  ],
  edges: [{ id: 'e1', type: 'http', from: { node: 'n2' }, to: { node: 'n1' }, name: 'Вход' }],
  layout: { nodes: {}, edges: {} },
};

function renderInspector(selection: { nodes: string[]; edges: string[] }) {
  const onUpdateNode = vi.fn();

  render(
    <Inspector
      schema={schema}
      selection={selection}
      onUpdateNode={onUpdateNode}
      onUpdateEdge={vi.fn()}
      onDelete={vi.fn()}
      onSelect={vi.fn()}
    />,
  );

  return { onUpdateNode };
}

function openDialog(): HTMLElement {
  const dialog = document.createElement('div');

  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('data-test-overlay', '');

  act(() => {
    document.body.appendChild(dialog);
  });

  return dialog;
}

function textFields() {
  return Array.from(
    screen
      .getByTestId('inspector')
      .querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'),
  );
}

describe('Inspector: поля под модальным окном', () => {
  it('узел: окно открыто - все текстовые поля readOnly, закрыто - снова редактируемы', async () => {
    renderInspector({ nodes: ['n1'], edges: [] });
    const fields = textFields();

    expect(fields.length).toBeGreaterThanOrEqual(3);
    expect(fields.every((field) => !field.readOnly)).toBe(true);

    const dialog = openDialog();

    await waitFor(() => expect(textFields().every((field) => field.readOnly)).toBe(true));

    act(() => dialog.remove());
    await waitFor(() => expect(textFields().every((field) => !field.readOnly)).toBe(true));
  });

  it('связь: поля readOnly под окном aria-modal', async () => {
    renderInspector({ nodes: [], edges: ['e1'] });
    const dialog = document.createElement('div');

    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('data-test-overlay', '');

    act(() => {
      document.body.appendChild(dialog);
    });

    await waitFor(() => expect(textFields().every((field) => field.readOnly)).toBe(true));
    act(() => dialog.remove());
    await waitFor(() => expect(textFields().every((field) => !field.readOnly)).toBe(true));
  });

  it('окно открыто атрибутом на существующем элементе (aria-hidden у корня страницы)', async () => {
    renderInspector({ nodes: ['n1'], edges: [] });
    const host = document.createElement('div');

    host.setAttribute('data-test-overlay', '');

    act(() => {
      document.body.appendChild(host);
    });

    expect(textFields().every((field) => !field.readOnly)).toBe(true);
    act(() => host.setAttribute('aria-hidden', 'true'));
    await waitFor(() => expect(textFields().every((field) => field.readOnly)).toBe(true));
    act(() => host.removeAttribute('aria-hidden'));
    await waitFor(() => expect(textFields().every((field) => !field.readOnly)).toBe(true));
  });

  it('открытие окна не делает лишней правки модели: введённое уже ушло с вводом', async () => {
    const { onUpdateNode } = renderInspector({ nodes: ['n1'], edges: [] });
    const name = screen.getByTestId('inspector-name') as HTMLInputElement;

    await userEvent.click(name);
    await userEvent.type(name, ' x');
    const calls = onUpdateNode.mock.calls.length;
    const last = onUpdateNode.mock.calls.at(-1);

    expect(calls).toBeGreaterThan(0);

    const dialog = openDialog();

    await waitFor(() => expect(name.readOnly).toBe(true));
    act(() => dialog.remove());
    await waitFor(() => expect(name.readOnly).toBe(false));

    expect(onUpdateNode.mock.calls.length).toBe(calls);
    expect(onUpdateNode.mock.calls.at(-1)).toEqual(last);
  });

  it.each([
    ['inspector-name', 'узел: название'],
    ['inspector-description', 'узел: описание (textarea)'],
  ])('окно открыто при фокусе в поле (%s): поле теряет фокус', async (testId) => {
    renderInspector({ nodes: ['n1'], edges: [] });
    const field = screen.getByTestId(testId) as HTMLInputElement;

    await userEvent.click(field);
    expect(document.activeElement).toBe(field);
    openDialog();
    await waitFor(() => expect(document.activeElement).not.toBe(field));
    expect(field.readOnly).toBe(true);
  });

  it('открытие окна фиксирует ввод ровно один раз и сбрасывает черновик как обычный blur', async () => {
    const { onUpdateNode } = renderInspector({ nodes: ['n1'], edges: [] });
    const name = screen.getByTestId('inspector-name') as HTMLInputElement;

    await userEvent.click(name);
    await userEvent.type(name, ' x');
    expect(name.value).toBe('Chat Server x');
    const calls = onUpdateNode.mock.calls.length;

    expect(onUpdateNode.mock.calls.at(-1)?.[0]).toBe('n1');

    openDialog();
    await waitFor(() => expect(document.activeElement).not.toBe(name));
    // The draft is dropped, and the field shows the value of the model: the schema of this test never changes
    expect(name.value).toBe('Chat Server');
    expect(onUpdateNode.mock.calls.length).toBe(calls);
  });

  it('после закрытия окна ввод в поле работает', async () => {
    const { onUpdateNode } = renderInspector({ nodes: ['n1'], edges: [] });
    const name = screen.getByTestId('inspector-name') as HTMLInputElement;

    await userEvent.click(name);
    const dialog = openDialog();

    await waitFor(() => expect(document.activeElement).not.toBe(name));
    act(() => dialog.remove());
    await waitFor(() => expect(name.readOnly).toBe(false));

    const calls = onUpdateNode.mock.calls.length;

    await userEvent.click(name);
    await userEvent.type(name, 'Z');
    expect(onUpdateNode.mock.calls.length).toBe(calls + 1);
  });

  it('окно само взяло фокус (автофокус): его поле не трогаем', async () => {
    renderInspector({ nodes: ['n1'], edges: [] });
    const name = screen.getByTestId('inspector-name') as HTMLInputElement;

    await userEvent.click(name);
    const dialog = document.createElement('div');

    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('data-test-overlay', '');
    const own = document.createElement('input');

    dialog.appendChild(own);

    act(() => {
      document.body.appendChild(dialog);
      own.focus();
    });

    await waitFor(() => expect(name.readOnly).toBe(true));
    expect(document.activeElement).toBe(own);
  });

  it('поле без фокуса при открытии окна ничего не делает: нет blur и правок', async () => {
    const { onUpdateNode } = renderInspector({ nodes: ['n1'], edges: [] });
    const name = screen.getByTestId('inspector-name') as HTMLInputElement;
    const onBlur = vi.fn();

    name.addEventListener('blur', onBlur);
    openDialog();
    await waitFor(() => expect(name.readOnly).toBe(true));
    expect(onBlur).not.toHaveBeenCalled();
    expect(onUpdateNode).not.toHaveBeenCalled();
  });
});
