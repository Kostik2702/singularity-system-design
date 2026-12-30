import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createEdge, http, mount, newStore, createNode, rowButton } from './test-support';

afterEach(cleanup);

// SSD-911: jsdom не считает раскладку, поэтому держим классы; пиксели меряет e2e.

async function openEditor() {
  const user = userEvent.setup();
  const store = newStore(
    [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
    [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
    {
      e1: [http('c1', { title: 'one', body: [{ id: 'p_1', name: 'x', type: 'string' }] })],
    },
  );

  mount(store, { kind: 'edge', edgeId: 'e1' });
  await user.click(rowButton((await screen.findAllByTestId('contract-row'))[0]!));
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
}

function classes(element: Element) {
  return element.className.split(' ');
}

describe('строка действий и строка таблицы полей: раскладка', () => {
  it('строка действий прилипает к верху области, минуя её поле, а прокрутка к фокусу оставляет под неё место', async () => {
    await openEditor();
    const bar = document.querySelector('[data-actions]')!;
    const area = screen.getByTestId('contracts-view').parentElement!;

    // поле области p-5, высота строки действий 48 px
    expect(classes(area)).toEqual(expect.arrayContaining(['p-5', 'scroll-pt-12']));
    expect(classes(bar)).toEqual(expect.arrayContaining(['sticky', '-top-5']));
    expect(classes(bar)).not.toContain('top-0');
  });

  it('выключатель и значки стоят по середине поля имени в первой строке', async () => {
    await openEditor();
    const row = screen.getAllByRole('row')[1]!;

    // поле 32 px; выключатель 16 px с отступом 8 px; значки в коробке 32 px по середине
    expect(classes(within(row).getByRole('textbox', { name: 'Field' }))).toContain('h-control-md');
    expect(classes(within(row).getByRole('switch'))).toEqual(
      expect.arrayContaining(['h-4', 'my-2', 'align-top']),
    );
    const actions = within(row).getByRole('button', { name: /Delete field/ }).parentElement!;

    expect(classes(actions)).toEqual(expect.arrayContaining(['flex', 'h-8', 'items-center']));
  });
});
