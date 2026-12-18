import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n, setLanguage } from '../../../i18n';
import type { SchemaEdge } from '../../../model';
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
        bends,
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
