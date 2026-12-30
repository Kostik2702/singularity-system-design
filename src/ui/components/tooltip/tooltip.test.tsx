import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Button } from '@/ui/components/button';
import { Tooltip } from './tooltip';

afterEach(cleanup);

// Radix Popper needs ResizeObserver in jsdom.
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
  it('appears on focus and is linked to the element', async () => {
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

  it('hides on Esc', async () => {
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

  it('does not open when focus was not set by Tab (focus returned after a dialog)', async () => {
    render(
      <Tooltip content="Undo last change">
        <Button>Undo</Button>
      </Tooltip>,
    );
    await userEvent.keyboard('{Escape}');
    screen.getByRole('button', { name: 'Undo' }).focus();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('shows on pointer hover as before', async () => {
    render(
      <Tooltip content="Undo last change">
        <Button>Undo</Button>
      </Tooltip>,
    );
    await userEvent.hover(screen.getByRole('button', { name: 'Undo' }));
    expect((await screen.findByRole('tooltip')).textContent).toBe('Undo last change');
  });

  it('inline and open show the tooltip at once', () => {
    render(
      <Tooltip isInline open content="Hint">
        <Button>Go</Button>
      </Tooltip>,
    );
    expect(screen.getByRole('tooltip').textContent).toBe('Hint');
  });
});
