import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Button } from '../button';
import { Tooltip } from './tooltip';

afterEach(cleanup);

// Radix Popper требует ResizeObserver в jsdom.
beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

describe('Tooltip', () => {
  it('появляется при фокусе и связана с элементом', async () => {
    render(
      <Tooltip content="Undo last change">
        <Button>Undo</Button>
      </Tooltip>,
    );
    expect(screen.queryByRole('tooltip')).toBeNull();
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Undo' }));
    const tip = await screen.findByRole('tooltip');
    expect(tip.textContent).toBe('Undo last change');
    expect(screen.getByRole('button', { name: 'Undo' }).getAttribute('aria-describedby')).toBe(
      tip.id,
    );
  });

  it('скрывается по Esc', async () => {
    render(
      <Tooltip content="Undo last change">
        <Button>Undo</Button>
      </Tooltip>,
    );
    await userEvent.tab();
    await screen.findByRole('tooltip');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('inline и open показывают подсказку сразу', () => {
    render(
      <Tooltip inline open content="Hint">
        <Button>Go</Button>
      </Tooltip>,
    );
    expect(screen.getByRole('tooltip').textContent).toBe('Hint');
  });
});
