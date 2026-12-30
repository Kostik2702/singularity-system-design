// The description draft of a queue message: no second write, one history step and no lost text, even under
// StrictMode or when the contract is deleted first.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContractsScreen } from '@/features/contracts/contracts-screen';
import { flushContractDrafts } from '@/features/contracts/edit/draft-flush';
import {
  frame,
  mount,
  newQueueStore,
  createOrderMessage,
  openContractEditor,
} from '@/features/contracts/test-support';
import { initI18n } from '@/i18n';
import { contractsOfEdge } from '@/editor/core/test-support';

afterEach(cleanup);

function behavior() {
  return screen.getByLabelText('Behavior') as HTMLTextAreaElement;
}

describe('queue message description draft', () => {
  it('two flushes in one tick (Ctrl+S and closing the window): one write, one history step', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([createOrderMessage('m1', { description: 'A' })], []);

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openContractEditor(user);
    await user.type(behavior(), 'B');

    act(() => {
      flushContractDrafts('save');
      flushContractDrafts('leave');
    });

    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('AB');
    act(() => store.getState().undo());
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('A');
    expect(store.getState().canUndo).toBe(false);
  });

  it('StrictMode: the typed text is committed in one step, the draft is visible in the field', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([createOrderMessage('m1', { description: 'A' })], []);

    initI18n('en');
    Element.prototype.scrollIntoView = vi.fn();
    render(
      <StrictMode>
        <ContractsScreen
          store={store}
          selection={{ kind: 'edge', edgeId: 'e1' }}
          renderFrame={frame}
          onExit={vi.fn()}
          onRetry={vi.fn()}
          onStartOver={vi.fn(() => Promise.resolve({ copy: null }))}
          onSelectionChange={vi.fn()}
        />
      </StrictMode>,
    );
    await openContractEditor(user);
    await user.type(behavior(), 'BC');
    expect(behavior().value).toBe('ABC');
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('A');
    act(() => flushContractDrafts('save'));
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('ABC');
    act(() => store.getState().undo());
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('A');
    expect(store.getState().canUndo).toBe(false);
  });

  it('on an empty string: erase the description to empty, type it again, Tab: the second copy is empty', async () => {
    const user = userEvent.setup();
    const store = newQueueStore(
      [createOrderMessage('m1', { description: 'Old' })],
      [createOrderMessage('m2')],
    );

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openContractEditor(user);
    await user.clear(behavior());
    await user.type(behavior(), 'New');
    await user.tab();
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('New');
    expect(contractsOfEdge(store, 'e2')[0]!['description'] ?? '').toBe('');
    expect(within(screen.getByRole('status')).queryByText(/matched/)).toBeNull();
  });

  it('unmount flush into a deleted contract: data intact, undo brings the contract back without the draft', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([createOrderMessage('m1', { description: 'A' })], []);

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openContractEditor(user);
    await user.type(behavior(), 'B');
    // Removed past the interface: there every click first takes focus away from the field
    let isRemoved = false;

    act(() => {
      isRemoved = store
        .getState()
        .dispatch({ type: 'removeContract', edgeId: 'e1', contractId: 'm1' }).ok;
    });

    expect(isRemoved, 'control: the contract is deleted by the command').toBe(true);
    expect(contractsOfEdge(store, 'e1')).toEqual([]);
    // What the user sees: the announcement about the failed edit is not visible
    expect(screen.getByRole('status').textContent).toBe('Contract deleted');
    act(() => store.getState().undo());
    expect(contractsOfEdge(store, 'e1').map((contract) => contract['description'])).toEqual(['A']);
    expect(store.getState().canUndo).toBe(false);
  });
});
