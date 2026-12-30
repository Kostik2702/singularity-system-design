// @vitest-environment jsdom
// One held Enter does one action. user-event models the browser: `{Enter>6/}` is a press and five auto-repeats
// (`repeat: true`), each sent to the element in focus, with the click that the browser would make.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import { createNode } from '@/model/fixtures-graph';
import { createEdge, focusRow, http, mount, newStore, webApi } from './test-support';

const HOLD = '{Enter>6/}';
const selection: ContractSelection = { kind: 'edge', edgeId: 'e1' };

afterEach(cleanup);

async function openList(ids: string[], extra: Record<string, unknown> = {}) {
  const [nodes, edges] = webApi();
  const store = newStore([...nodes], [...edges], {
    e1: ids.map((id) => http(id, { title: id, path: `/${id}`, ...extra })),
  });
  const user = userEvent.setup();
  const view = mount(store, selection);

  await screen.findAllByTestId('contract-row');

  return { store, user, view };
}

function rows() {
  return screen.queryAllByTestId('contract-row');
}

function titles() {
  return rows().map((row) => row.dataset['contractId']);
}

function rowTarget(id: string) {
  return document.querySelector<HTMLElement>(`[data-row-key="e1/${id}"]`)!;
}

function level() {
  return screen.getByTestId('contracts-view').dataset['level'];
}

function inRow(id: string, name: string) {
  return rowTarget(id)
    .closest('[data-testid="contract-row"]')!
    .querySelector<HTMLElement>(`[aria-label="${name}"]`)!;
}

/** A repeat the browser must not act on: the event comes back refused. */
function repeatOn(element: Element, init: object = {}) {
  return fireEvent.keyDown(element, { key: 'Enter', repeat: true, ...init });
}

async function focusIn(id: string, name: string): Promise<void> {
  await focusRow(rows()[0]!);
  inRow(id, name).focus();
}

describe('held Enter does one action (FR-1)', () => {
  it('"Delete" of a row: one contract goes, the neighbour is not opened', async () => {
    const { user } = await openList(['A', 'B', 'C']);

    await focusIn('B', 'Delete contract');
    await user.keyboard(HOLD);
    expect(level()).toBe('list');
    expect(titles()).toEqual(['A', 'C']);
    expect(document.activeElement).toBe(rowTarget('C'));
  });

  it('"Delete" of the last contract: no empty contract is made', async () => {
    const { user } = await openList(['A']);

    await focusIn('A', 'Delete contract');
    await user.keyboard(HOLD);
    expect(level()).toBe('list');
    expect(titles()).toEqual([]);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add contract' }));
  });

  it('"Delete contract" of the detail: the neighbour is not opened', async () => {
    const { user } = await openList(['A', 'B', 'C']);

    await user.click(rowTarget('B'));
    screen.getByRole('button', { name: 'Delete contract' }).focus();
    await user.keyboard(HOLD);
    expect(level()).toBe('list');
    expect(titles()).toEqual(['A', 'C']);
  });

  it('"Undo" of the announcement, outside the view: the returned row is not opened', async () => {
    const { user } = await openList(['A', 'B', 'C']);

    await focusRow(rows()[0]!);
    rowTarget('B').focus();
    await user.keyboard('{Delete}');
    screen.getByRole('button', { name: 'Undo' }).focus();
    await user.keyboard(HOLD);
    expect(titles()).toEqual(['A', 'B', 'C']);
    expect(document.activeElement).toBe(rowTarget('B'));
    expect(level()).toBe('list');
  });

  it('a repeat of a press the view never saw is foreign (G-4)', async () => {
    await openList(['A']);
    await focusRow(rows()[0]!);
    expect(repeatOn(rowTarget('A'))).toBe(false);
  });

  it('a repeat during IME composition is left alone', async () => {
    await openList(['A']);
    await focusRow(rows()[0]!);
    expect(repeatOn(rowTarget('A'), { isComposing: true })).toBe(true);
  });
});

describe('a new press and the element the press began on (FR-2, FR-3)', () => {
  it('after the release, Enter opens the row in focus', async () => {
    const { user } = await openList(['A', 'B', 'C']);

    await focusIn('B', 'Delete contract');
    await user.keyboard(HOLD);
    expect(level()).toBe('list');
    await user.keyboard('{Enter}');
    expect(level()).toBe('detail');
    expect(screen.getByRole('heading', { level: 2, name: 'C' })).toBeTruthy();
  });

  it('a release the page never got does not swallow the next press', async () => {
    const { user } = await openList(['A', 'B', 'C']);

    await focusIn('B', 'Delete contract');
    await user.keyboard('{Enter>6}');
    expect(level()).toBe('list');
    fireEvent.blur(window);
    // A second keyboard holds no key: its first keydown is a new press, with no keyup before it
    await userEvent.setup().keyboard('{Enter}');
    expect(level()).toBe('detail');
  });

  it('"Move down" keeps the focus and moves the contract step by step', async () => {
    const { user } = await openList(['A', 'B', 'C', 'D']);

    await focusIn('A', 'Move down');
    await user.keyboard(HOLD);
    expect(titles()).toEqual(['B', 'C', 'D', 'A']);
    expect(document.activeElement).toBe(inRow('A', 'Move down'));
  });

  it('a multiline field that had the focus takes every repeat', async () => {
    const { user } = await openList(['A']);

    await user.click(rowTarget('A'));
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const example = screen.getByRole('textbox', {
      name: 'Request body example',
    }) as HTMLTextAreaElement;

    expect(example.tagName).toBe('TEXTAREA');
    example.focus();
    await user.keyboard(HOLD);
    expect(example.value).toBe('\n'.repeat(6));
  });

  it('the list of a select opens once and stays open', async () => {
    Element.prototype.hasPointerCapture = () => false;
    const { user } = await openList(['A']);

    await user.click(rowTarget('A'));
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    screen.getByRole('combobox', { name: 'Method' }).focus();
    await user.keyboard(HOLD);
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeNull());
    expect(screen.getByRole('option', { name: 'POST' }).dataset['state']).toBe('checked');
  });
});

describe('across the border of the view (G-4)', () => {
  const outside = () => {
    const button = document.body.appendChild(document.createElement('button'));

    button.focus();

    return button;
  };

  it('a view left with Enter down keeps the rule until the release, then lets go', async () => {
    const { view } = await openList(['A']);

    await focusRow(rows()[0]!);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Back to schema' }), { key: 'Enter' });
    view.unmount();
    const button = outside();

    expect(repeatOn(button)).toBe(false);
    fireEvent.keyUp(button, { key: 'Enter' });
    expect(repeatOn(button)).toBe(true);
    button.remove();
  });

  it('a release the page never got: the next press ends the rule', async () => {
    const { view } = await openList(['A']);

    fireEvent.keyDown(document.body, { key: 'Enter' });
    view.unmount();
    const button = outside();

    expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true);
    button.focus();
    expect(repeatOn(outside())).toBe(true);
    document.body.replaceChildren();
  });

  it('a view left with no key down leaves no listener behind', async () => {
    const { view } = await openList(['A']);

    view.unmount();
    const button = outside();

    expect(repeatOn(button)).toBe(true);
    button.remove();
  });

  it('a chain selection is guarded the same way', async () => {
    const store = newStore(
      [
        createNode('a', 'client', 'A'),
        createNode('q', 'queue', 'Q'),
        createNode('b', 'service', 'B'),
      ],
      [
        createEdge({ id: 'e1', type: 'async', from: 'a', to: 'q' }),
        createEdge({ id: 'e2', type: 'async', from: 'q', to: 'b' }),
      ],
      {},
    );

    mount(store, { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] });
    const back = await screen.findByRole('button', { name: 'Back to schema' });

    expect(repeatOn(back)).toBe(false);
  });
});
