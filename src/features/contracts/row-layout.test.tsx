import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@/model/fixtures-graph';
import { createEdge, http, mount, newStore, rowButton } from './test-support';

afterEach(cleanup);

// `jsdom` does no layout, so the classes are held here; the pixels are measured by e2e.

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

describe('the action row and the field table row: layout', () => {
  it('the action row sticks to the top of the area, past its padding, and focus scrolling leaves room for it', async () => {
    await openEditor();
    const bar = document.querySelector('[data-actions]')!;
    const area = screen.getByTestId('contracts-view').parentElement!;

    // The area has padding p-5, the action row is 48 px high
    expect(classes(area)).toEqual(expect.arrayContaining(['p-5', 'scroll-pt-12']));
    expect(classes(bar)).toEqual(expect.arrayContaining(['sticky', '-top-5']));
    expect(classes(bar)).not.toContain('top-0');
  });

  it('the switch and the icons sit at the middle of the name field in the first line', async () => {
    await openEditor();
    const row = screen.getAllByRole('row')[1]!;

    // A 32 px field; a 16 px switch with an 8 px gap; icons centred in a 32 px box
    expect(classes(within(row).getByRole('textbox', { name: 'Field' }))).toContain('h-control-md');
    expect(classes(within(row).getByRole('switch'))).toEqual(
      expect.arrayContaining(['h-4', 'my-2', 'align-top']),
    );
    const actions = within(row).getByRole('button', { name: /Delete field/ }).parentElement!;

    expect(classes(actions)).toEqual(expect.arrayContaining(['flex', 'h-8', 'items-center']));
  });
});
