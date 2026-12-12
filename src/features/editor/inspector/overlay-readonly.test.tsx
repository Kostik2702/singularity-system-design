import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '../../../i18n';
import type { SchemaFile } from '../../../model';
import { Inspector } from './inspector';

beforeEach(() => {
  initI18n('ru');
});
afterEach(() => {
  cleanup();
  document.body.querySelectorAll('[data-test-overlay]').forEach((el) => el.remove());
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

const textFields = () =>
  Array.from(
    screen
      .getByTestId('inspector')
      .querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'),
  );

describe('Inspector: поля под модальным окном', () => {
  it('узел: окно открыто - все текстовые поля readOnly, закрыто - снова редактируемы', async () => {
    renderInspector({ nodes: ['n1'], edges: [] });
    const fields = textFields();
    expect(fields.length).toBeGreaterThanOrEqual(3);
    expect(fields.every((f) => !f.readOnly)).toBe(true);

    const dialog = openDialog();
    await waitFor(() => expect(textFields().every((f) => f.readOnly)).toBe(true));

    act(() => dialog.remove());
    await waitFor(() => expect(textFields().every((f) => !f.readOnly)).toBe(true));
  });

  it('связь: поля readOnly под окном aria-modal', async () => {
    renderInspector({ nodes: [], edges: ['e1'] });
    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('data-test-overlay', '');
    act(() => {
      document.body.appendChild(dialog);
    });
    await waitFor(() => expect(textFields().every((f) => f.readOnly)).toBe(true));
    act(() => dialog.remove());
    await waitFor(() => expect(textFields().every((f) => !f.readOnly)).toBe(true));
  });

  it('окно открыто атрибутом на существующем элементе (aria-hidden у корня страницы)', async () => {
    renderInspector({ nodes: ['n1'], edges: [] });
    const host = document.createElement('div');
    host.setAttribute('data-test-overlay', '');
    act(() => {
      document.body.appendChild(host);
    });
    expect(textFields().every((f) => !f.readOnly)).toBe(true);
    act(() => host.setAttribute('aria-hidden', 'true'));
    await waitFor(() => expect(textFields().every((f) => f.readOnly)).toBe(true));
    act(() => host.removeAttribute('aria-hidden'));
    await waitFor(() => expect(textFields().every((f) => !f.readOnly)).toBe(true));
  });

  it('открытие и закрытие окна не меняют значение поля и не вызывают правку модели', async () => {
    const { onUpdateNode } = renderInspector({ nodes: ['n1'], edges: [] });
    const name = screen.getByTestId('inspector-name') as HTMLInputElement;
    await userEvent.click(name);
    await userEvent.type(name, ' x');
    const typed = name.value;
    const calls = onUpdateNode.mock.calls.length;

    const dialog = openDialog();
    await waitFor(() => expect(name.readOnly).toBe(true));
    expect(name.value).toBe(typed);
    act(() => dialog.remove());
    await waitFor(() => expect(name.readOnly).toBe(false));

    expect(name.value).toBe(typed);
    expect(onUpdateNode.mock.calls.length).toBe(calls);
  });

  it('readOnly не мешает фокусу: поле остаётся активным, пока окно открыто', async () => {
    renderInspector({ nodes: ['n1'], edges: [] });
    const name = screen.getByTestId('inspector-name') as HTMLInputElement;
    name.focus();
    openDialog();
    await waitFor(() => expect(name.readOnly).toBe(true));
    expect(document.activeElement).toBe(name);
  });
});
