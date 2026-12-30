import { act, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import { createNode } from '@/model/fixtures-graph';
import { createEdge, mount, newStore, rowButton } from '@/features/contracts/test-support';
import { flushContractDrafts } from './draft-flush';

afterEach(cleanup);

function message(id: string, extra: Record<string, unknown> = {}): Contract {
  const base = { id, form: 'async', name: 'OrderCreated', channel: 'orders', direction: 'forward' };

  return { ...base, ...extra } as Contract;
}

/** Opens the editor of the message `m1` on the link into the queue. */
async function openEditor(first: Contract, second: Contract) {
  const user = userEvent.setup();
  const store = newStore(
    [
      createNode('s1', 'service', 'Orders'),
      createNode('q', 'queue', 'Queue'),
      createNode('s2', 'service', 'Billing'),
    ],
    [
      createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
      createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
    ],
    { e1: [first], e2: [second] },
  );
  const view = mount(store, { kind: 'edge', edgeId: 'e1' });

  await user.click(rowButton(await screen.findByTestId('contract-row')));
  await user.click(await screen.findByRole('button', { name: 'Edit' }));

  return { user, store, onExit: view.onExit };
}

function nameField(): HTMLInputElement {
  return screen.getByLabelText('Message name') as HTMLInputElement;
}

function question(): HTMLElement | null {
  return screen.queryByRole('group', { name: /Rename the message/ });
}

function savedName(store: EditorStore): unknown {
  const phase = store.getState().contracts;
  const saved = phase.kind === 'ready' ? phase.doc.edges['e1']?.[0] : undefined;

  return (saved as Record<string, unknown> | undefined)?.['name'];
}

async function askToRename() {
  const opened = await openEditor(message('m1'), message('m2'));

  await opened.user.type(nameField(), 'X');
  await opened.user.keyboard('{Enter}');

  return opened;
}

describe('Escape in the name of a queue message', () => {
  it('brings the old name back without selecting it', async () => {
    const { user } = await openEditor(message('m1'), message('m2'));

    await user.type(nameField(), 'X');

    await user.keyboard('{Escape}');

    expect(nameField().value).toBe('OrderCreated');
    expect(nameField().selectionStart).toBe(nameField().selectionEnd);
  });
});

describe('the open question about a rename', () => {
  it('keeps Escape away from the view and the page around it', async () => {
    const { user, onExit } = await askToRename();
    const onPageKey = vi.fn();

    document.addEventListener('keydown', onPageKey);

    await user.keyboard('{Escape}');
    document.removeEventListener('keydown', onPageKey);

    expect(question()).toBeNull();
    expect(screen.getByTestId('contract-editor')).toBeTruthy();
    expect(onPageKey).not.toHaveBeenCalled();
    expect(onExit).not.toHaveBeenCalled();
  });

  it.each(['save', 'leave'] as const)('writes nothing on a flush for %s', async (reason) => {
    const { store } = await askToRename();

    // The other copy goes away while the question stands, so the draft now belongs to one link
    act(() => {
      store.getState().dispatch({ type: 'removeContract', edgeId: 'e2', contractId: 'm2' });
    });

    expect(question()).not.toBeNull();

    act(() => flushContractDrafts(reason));

    expect(savedName(store)).toBe('OrderCreated');
  });
});

describe('the note "description filled in"', () => {
  it('goes away with the next fix of the name', async () => {
    const other = message('m2', { description: 'Order placed' });
    const { user } = await openEditor(message('m1', { name: 'Draft' }), other);

    await user.clear(nameField());
    await user.type(nameField(), 'OrderCreated');
    await user.tab();
    const note = 'Queue message found, description filled in';

    expect(screen.queryAllByText(note).length).toBeGreaterThan(0);

    await user.type(nameField(), 'X');
    await user.keyboard('{Enter}');
    await user.click(screen.getByRole('button', { name: 'Rename' }));

    expect(nameField().value).toBe('OrderCreatedX');
    expect(screen.getByTestId('contract-editor').textContent).not.toContain(note);
  });
});
