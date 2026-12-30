import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import { initI18n, setLanguage } from '@/i18n';
import { EdgePanel } from './edge-panel';

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  initI18n('en');
});
afterEach(cleanup);

const edge: SchemaEdge = {
  id: 'e1',
  type: 'http',
  from: { node: 'n1' },
  to: { node: 'n2' },
};

function mount(bends: boolean) {
  render(
    <EdgePanel
      schema={{
        nodes: [
          { id: 'n1', type: 'client', name: 'A' },
          { id: 'n2', type: 'service', name: 'B' },
        ],
        edges: [edge],
        hasBends: bends,
      }}
      edge={edge}
      onUpdateEdge={vi.fn()}
      onDelete={vi.fn()}
      onSelect={vi.fn()}
      onResetBends={vi.fn()}
    />,
  );
}

describe('EdgePanel: the hint about bends', () => {
  it('shows it for an edge with no bends, with no reset button', () => {
    mount(false);
    expect(screen.getByTestId('inspector-bend-hint').textContent).toBe(
      'Double-click the line or click the circle to add a bend.',
    );
    expect(screen.queryByTestId('inspector-reset-bends')).toBeNull();
  });

  it('shows it with the reset button when the edge has bends', () => {
    mount(true);
    expect(screen.getByTestId('inspector-bend-hint')).toBeDefined();
    expect(screen.getByTestId('inspector-reset-bends')).toBeDefined();
  });

  it('is written in Russian too', async () => {
    await setLanguage('ru');
    mount(false);
    expect(screen.getByTestId('inspector-bend-hint').textContent).toBe(
      'Двойной щелчок по линии или клик по кружку добавляет излом.',
    );
    await setLanguage('en');
  });
});

describe('EdgePanel: the entry to the contracts', () => {
  const nodes = [
    { id: 'n1', type: 'client', name: 'A' },
    { id: 'n2', type: 'service', name: 'B' },
  ];
  const draw = (extra: Partial<Parameters<typeof EdgePanel>[0]> = {}) =>
    render(
      <EdgePanel
        schema={{ nodes, edges: [edge] }}
        edge={edge}
        onUpdateEdge={vi.fn()}
        onDelete={vi.fn()}
        onSelect={vi.fn()}
        onResetBends={vi.fn()}
        {...extra}
      />,
    );
  const entry = {
    kind: 'edge',
    selection: { kind: 'edge', edgeId: 'e1' },
    count: 2,
  } as const;

  it('the button stands right above the field "Type" and opens the edge', () => {
    const onOpenContracts = vi.fn();

    draw({ entry, onOpenContracts });
    const button = screen.getByTestId('contracts-entry');
    const type = screen.getByTestId('inspector-type');

    expect(button.compareDocumentPosition(type) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(button.getAttribute('aria-label')).toBe('Contracts (2)');
    button.click();
    expect(onOpenContracts).toHaveBeenCalledWith({ kind: 'edge', edgeId: 'e1' });
  });

  it('a blocked file: "!" on the button', () => {
    draw({ entry, onOpenContracts: vi.fn(), blocked: 'warning' });
    expect(screen.getByTestId('contracts-entry-count').textContent).toBe('!');
  });

  it('without the entry or without the handler there is no button', () => {
    draw({ onOpenContracts: vi.fn() });
    expect(screen.queryByTestId('contracts-entry')).toBeNull();
    cleanup();
    draw({ entry });
    expect(screen.queryByTestId('contracts-entry')).toBeNull();
    expect(screen.getByTestId('inspector-type')).toBeTruthy();
  });
});

describe('EdgePanel: the button "Reverse"', () => {
  const nodes = [
    { id: 'n1', type: 'client', name: 'A' },
    { id: 'n2', type: 'service', name: 'B' },
  ];
  const loop: SchemaEdge = { id: 'e2', type: 'http', from: { node: 'n1' }, to: { node: 'n1' } };
  const draw = (
    extra: Partial<Parameters<typeof EdgePanel>[0]> = {},
    shown: SchemaEdge = edge,
    bends = true,
  ) =>
    render(
      <EdgePanel
        schema={{ nodes, edges: [shown], hasBends: bends }}
        edge={shown}
        onUpdateEdge={vi.fn()}
        onDelete={vi.fn()}
        onSelect={vi.fn()}
        onResetBends={vi.fn()}
        {...extra}
      />,
    );
  const button = () => screen.getByTestId('inspector-reverse');

  it('is not there without a handler', () => {
    draw();
    expect(screen.queryByTestId('inspector-reverse')).toBeNull();
  });

  it('stands after "To" and before "Reset bends"; a click asks for the reversal of the edge', () => {
    const onReverseEdge = vi.fn(() => undefined);

    draw({ onReverseEdge });
    expect(button().textContent).toBe('⇄ Reverse');
    const following = Node.DOCUMENT_POSITION_FOLLOWING;

    expect(
      screen.getByTestId('inspector-to').compareDocumentPosition(button()) & following,
    ).toBeTruthy();
    expect(
      button().compareDocumentPosition(screen.getByTestId('inspector-reset-bends')) & following,
    ).toBeTruthy();
    expect(button().getAttribute('aria-disabled')).toBeNull();
    expect(button().getAttribute('aria-describedby')).toBeNull();
    button().click();
    expect(onReverseEdge).toHaveBeenCalledExactlyOnceWith('e1');
  });

  it('is written in Russian too', async () => {
    await setLanguage('ru');
    draw({ onReverseEdge: vi.fn() });
    expect(button().textContent).toBe('⇄ Развернуть');
    await setLanguage('en');
  });

  it('a loop: aria-disabled and not disabled, described by the hint, reached by Tab, a click does nothing', async () => {
    const onReverseEdge = vi.fn();

    draw({ onReverseEdge }, loop);
    expect(button().getAttribute('aria-disabled')).toBe('true');
    expect(button().hasAttribute('disabled')).toBe(false);
    const hint = document.getElementById(button().getAttribute('aria-describedby') ?? '');

    expect(hint?.textContent).toBe('A loop cannot be reversed: both ends are the same node.');
    const user = userEvent.setup();

    for (let i = 0; i < 20 && document.activeElement !== button(); i += 1) {
      await user.tab();
    }

    expect(document.activeElement).toBe(button());
    await user.click(button());
    await user.keyboard('{Enter}');
    expect(onReverseEdge).not.toHaveBeenCalled();
  });

  it('while a reversal waits for the contracts (any edge): aria-busy and aria-disabled, no new text, clicks and keys do nothing; free again after', async () => {
    const onReverseEdge = vi.fn(() => undefined);
    const panel = (reversePending: boolean) => (
      <EdgePanel
        schema={{ nodes, edges: [edge], hasBends: true }}
        edge={edge}
        onUpdateEdge={vi.fn()}
        onDelete={vi.fn()}
        onSelect={vi.fn()}
        onReverseEdge={onReverseEdge}
        isReversePending={reversePending}
      />
    );
    const { rerender } = render(panel(true));

    expect(button().getAttribute('aria-busy')).toBe('true');
    expect(button().getAttribute('aria-disabled')).toBe('true');
    expect(button().hasAttribute('disabled')).toBe(false);
    expect(button().textContent).toBe('⇄ Reverse');
    const user = userEvent.setup();

    for (let i = 0; i < 30 && document.activeElement !== button(); i += 1) {
      await user.tab();
    }

    expect(document.activeElement).toBe(button());
    await user.click(button());
    await user.keyboard(' ');
    await user.keyboard('{Enter}');
    expect(onReverseEdge).not.toHaveBeenCalled();
    rerender(panel(false));
    expect(button().getAttribute('aria-busy')).toBeNull();
    expect(button().getAttribute('aria-disabled')).toBeNull();
    await user.click(button());
    expect(onReverseEdge).toHaveBeenCalledExactlyOnceWith('e1');
  });

  it('a click that asks for a read does not make the panel busy by itself: the screen says so through the prop', async () => {
    let finish: () => void = () => {};
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const onReverseEdge = vi.fn(() => pending);

    draw({ onReverseEdge });
    await act(async () => button().click());
    expect(onReverseEdge).toHaveBeenCalledExactlyOnceWith('e1');
    expect(button().getAttribute('aria-busy')).toBeNull();
    await act(async () => finish());
  });

  it('a step done at once (nothing to wait for) never shows the busy state', async () => {
    draw({ onReverseEdge: vi.fn(() => undefined) });
    await act(async () => button().click());
    expect(button().getAttribute('aria-busy')).toBeNull();
  });
});

// SSD-744 (tester): the loop does nothing on Space and Enter either; a usual edge does on Space (control).
describe('SSD-744 acc: keys on a button that cannot act', () => {
  const nodes = [
    { id: 'n1', type: 'client', name: 'A' },
    { id: 'n2', type: 'service', name: 'B' },
  ];
  const loopEdge: SchemaEdge = { id: 'e2', type: 'http', from: { node: 'n1' }, to: { node: 'n1' } };
  const drawOne = (shown: SchemaEdge, onReverseEdge: () => undefined) =>
    render(
      <EdgePanel
        schema={{ nodes, edges: [shown], hasBends: true }}
        edge={shown}
        onUpdateEdge={vi.fn()}
        onDelete={vi.fn()}
        onSelect={vi.fn()}
        onReverseEdge={onReverseEdge}
      />,
    );
  const reach = async (user: ReturnType<typeof userEvent.setup>) => {
    const button = () => screen.getByTestId('inspector-reverse');

    for (let i = 0; i < 30 && document.activeElement !== button(); i += 1) {
      await user.tab();
    }

    expect(document.activeElement).toBe(button());
  };

  it('a loop reached by Tab: Space and Enter do not call the handler', async () => {
    const onReverseEdge = vi.fn(() => undefined);

    drawOne(loopEdge, onReverseEdge);
    const user = userEvent.setup();

    await reach(user);
    await user.keyboard(' ');
    await user.keyboard('{Enter}');
    expect(onReverseEdge).not.toHaveBeenCalled();
  });
  it('control: a usual edge reached by Tab is reversed by Space and by Enter', async () => {
    const onReverseEdge = vi.fn(() => undefined);

    drawOne(edge, onReverseEdge);
    const user = userEvent.setup();

    await reach(user);
    await user.keyboard(' ');
    await user.keyboard('{Enter}');
    expect(onReverseEdge).toHaveBeenCalledTimes(2);
  });
});
