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
