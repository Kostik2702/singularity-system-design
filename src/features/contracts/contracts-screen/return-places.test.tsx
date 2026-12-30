import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import { initI18n } from '@/i18n';
import {
  createEdge,
  frame,
  mount,
  newStore,
  createNode,
  rowButton,
} from '@/features/contracts/test-support';
import { ContractsScreen } from './contracts-screen';

const VIEW_HEIGHT_PX = 600;
const ROW_HEIGHT_PX = 80;
/** How far the rows lie below the top of the view; a test moves it between leaving and returning. */
let rowsTop = 100;
const pendingFrames = new Map<number, FrameRequestCallback>();

beforeEach(() => {
  rowsTop = 100;
  pendingFrames.clear();
  let lastFrame = 0;

  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    lastFrame += 1;
    pendingFrames.set(lastFrame, callback);

    return lastFrame;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    pendingFrames.delete(id);
  });
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(VIEW_HEIGHT_PX);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.tagName === 'LI' ? new DOMRect(0, rowsTop, 0, ROW_HEIGHT_PX) : new DOMRect();
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function message(id: string): Contract {
  return {
    id,
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction: 'forward',
  } as Contract;
}

function queueStore() {
  return newStore(
    [createNode('s1', 'service'), createNode('q', 'queue'), createNode('s2', 'service')],
    [
      createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
      createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
    ],
    { e1: [message('m1')], e2: [message('m2')] },
  );
}

const oneEdge: ContractSelection = { kind: 'edge', edgeId: 'e1' };
const chain: ContractSelection = { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] };

async function openFirstRow(): Promise<void> {
  const user = userEvent.setup();
  const rows = await screen.findAllByTestId('contract-row');

  await user.click(rowButton(rows[0] as HTMLElement));
}

describe('the return to the list', () => {
  it('does not use the places of another selection', async () => {
    initI18n('en');
    Element.prototype.scrollIntoView = vi.fn();
    const store = queueStore();
    const screenOf = (selection: ContractSelection) => (
      <ContractsScreen
        store={store}
        selection={selection}
        renderFrame={frame}
        onExit={vi.fn()}
        onRetry={vi.fn()}
        onStartOver={vi.fn()}
        onSelectionChange={vi.fn()}
      />
    );
    const view = render(screenOf(oneEdge));

    await openFirstRow();
    const scrolled = screen.getByTestId('contracts-view').parentElement as HTMLElement;

    scrolled.scrollTop = 0;
    rowsTop = 150;
    // one render: the step back and the other selection
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
      view.rerender(screenOf(chain));
    });

    expect(document.activeElement?.getAttribute('data-row-key')).toBe('e1/m1');
    expect(scrolled.scrollTop).toBe(0);
  });

  it('drops its delayed correction when the screen closes first', async () => {
    const view = mount(queueStore(), oneEdge);

    await openFirstRow();
    pendingFrames.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
    const scheduled = pendingFrames.size;

    view.unmount();

    expect(scheduled).toBe(1);
    expect(pendingFrames.size).toBe(0);
  });
});
