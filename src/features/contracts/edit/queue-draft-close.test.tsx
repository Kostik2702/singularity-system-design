import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import { contractsOfEdge } from '@/editor/core/test-support';
import { createNode } from '@/model/fixtures-graph';
import {
  createEdge,
  mount,
  newStore,
  rowButton,
  createOrderMessage,
} from '@/features/contracts/test-support';
import { flushContractDrafts } from './draft-flush';

afterEach(() => {
  cleanup();
  flushContractDrafts('release');
});

function queueStore(hasTwoCopies: boolean) {
  return newStore(
    [
      createNode('s1', 'service', 'Order Service'),
      createNode('q', 'queue', 'Orders Queue'),
      createNode('s2', 'service', 'Billing'),
    ],
    [
      createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
      createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
    ],
    { e1: [createOrderMessage('m1')], e2: hasTwoCopies ? [createOrderMessage('m2')] : [] },
  );
}

async function typeName(store: EditorStore, text: string) {
  const user = userEvent.setup();

  mount(store, { kind: 'edge', edgeId: 'e1' });
  const rows = await screen.findAllByTestId('contract-row');

  await user.click(rowButton(rows[0]!));
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  const name = screen.getByLabelText('Message name') as HTMLInputElement;

  await user.type(name, text);

  return name;
}

describe('closing the window and the draft of a queue message name', () => {
  it('group of more than 1: the close flush neither commits the draft nor wipes it from the field', async () => {
    const store = queueStore(true);
    const name = await typeName(store, 'X');

    expect(name.value).toBe('OrderCreatedX');
    act(() => flushContractDrafts('leave'));
    expect(contractsOfEdge(store, 'e1')[0]!['name']).toBe('OrderCreated');
    expect(contractsOfEdge(store, 'e2')[0]!['name']).toBe('OrderCreated');
    expect(name.value).toBe('OrderCreatedX');
  });

  it('group of 1: the close flush commits the draft (the former behaviour)', async () => {
    const store = queueStore(false);

    await typeName(store, 'X');
    act(() => flushContractDrafts('leave'));
    expect(contractsOfEdge(store, 'e1')[0]!['name']).toBe('OrderCreatedX');
  });
});

describe('the question about closing the window takes focus from the field', () => {
  const outsideButton = () => {
    const button = document.createElement('button');

    document.body.appendChild(button);

    return button;
  };

  it('group of more than 1: while the window asks, leaving and a click away keep the draft and ask nothing', async () => {
    const store = queueStore(true);
    const name = await typeName(store, 'X');

    act(() => flushContractDrafts('hold'));
    act(() => outsideButton().focus());
    act(() => outsideButton().focus());
    fireEvent.pointerDown(outsideButton());
    expect(name.value).toBe('OrderCreatedX');
    expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull();
    expect(contractsOfEdge(store, 'e1')[0]!['name']).toBe('OrderCreated');
    expect(contractsOfEdge(store, 'e2')[0]!['name']).toBe('OrderCreated');
  });

  it('"Cancel": after the hold the draft stays in the field, and the next leaving asks as usual', async () => {
    const store = queueStore(true);
    const name = await typeName(store, 'X');

    act(() => flushContractDrafts('hold'));
    act(() => outsideButton().focus());
    act(() => flushContractDrafts('release'));
    act(() => name.focus());
    expect(name.value).toBe('OrderCreatedX');
    act(() => outsideButton().focus());
    expect(screen.getByRole('button', { name: 'Rename' })).toBeTruthy();
    expect(contractsOfEdge(store, 'e1')[0]!['name']).toBe('OrderCreated');
  });

  it('the "Rename?" question already open: the close dialog does not close it while the window asks', async () => {
    const store = queueStore(true);
    const name = await typeName(store, 'X');

    fireEvent.keyDown(name, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Rename' })).toBeTruthy();
    act(() => flushContractDrafts('hold'));
    act(() => outsideButton().focus());
    fireEvent.pointerDown(outsideButton());
    expect(screen.getByRole('button', { name: 'Rename' })).toBeTruthy();
    expect(name.value).toBe('OrderCreatedX');
    act(() => flushContractDrafts('release'));
    fireEvent.pointerDown(outsideButton());
    expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull();
    expect(name.value).toBe('OrderCreated');
  });

  it('without a close question a click away with "Rename?" open still restores the value', async () => {
    const store = queueStore(true);
    const name = await typeName(store, 'X');

    act(() => outsideButton().focus());
    act(() => outsideButton().focus());
    expect(name.value).toBe('OrderCreated');
  });

  it('group of 1: during the hold leaving the field commits the name, as before', async () => {
    const store = queueStore(false);

    await typeName(store, 'X');
    act(() => flushContractDrafts('hold'));
    act(() => outsideButton().focus());
    expect(contractsOfEdge(store, 'e1')[0]!['name']).toBe('OrderCreatedX');
  });
});
