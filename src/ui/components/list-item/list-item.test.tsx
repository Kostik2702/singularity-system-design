import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusRing } from '@/ui/components/styles';
import { ListItem } from './list-item';

afterEach(cleanup);

describe('ListItem', () => {
  it('the selected item is marked aria-current, a plain one is not', () => {
    render(
      <>
        <ListItem selected>Chosen</ListItem>
        <ListItem>Plain</ListItem>
      </>,
    );
    expect(screen.getByRole('button', { name: 'Chosen' }).getAttribute('aria-current')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: 'Plain' }).hasAttribute('aria-current')).toBe(false);
  });

  // Background and weight are pure style that jsdom does not compute: held by the token name and the difference from a
  // plain item.
  it('the selected item has an accent background with opacity and weight 600, a plain one does not', () => {
    render(
      <>
        <ListItem selected>Chosen</ListItem>
        <ListItem>Plain</ListItem>
      </>,
    );
    const chosen = screen.getByRole('button', { name: 'Chosen' });
    const plain = screen.getByRole('button', { name: 'Plain' });

    expect(chosen.classList.contains('bg-accent/15')).toBe(true);
    expect(chosen.classList.contains('font-semibold')).toBe(true);
    expect(plain.classList.contains('bg-accent/15')).toBe(false);
    expect(plain.classList.contains('font-semibold')).toBe(false);
  });

  it('an item focused by keyboard is :focus-visible and has the shared focusRing; a disabled one is skipped', async () => {
    render(
      <>
        <ListItem disabled>Off</ListItem>
        <ListItem>On</ListItem>
      </>,
    );
    await userEvent.tab();
    const element = screen.getByRole('button', { name: 'On' });

    expect(document.activeElement).toBe(element);
    expect(element.matches(':focus-visible')).toBe(true);

    for (const token of focusRing.split(' ')) {
      expect(element.classList.contains(token), token).toBe(true);
    }
  });

  it('calls the handler on click and on Enter', async () => {
    const onClick = vi.fn();

    render(<ListItem onClick={onClick}>Item</ListItem>);
    await userEvent.click(screen.getByRole('button'));
    await userEvent.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('a disabled item does not call the handler', async () => {
    const onClick = vi.fn();

    render(
      <ListItem disabled onClick={onClick}>
        Item
      </ListItem>,
    );
    const element = screen.getByRole('button');

    await userEvent.click(element);
    element.focus();
    await userEvent.keyboard('{Enter}');
    expect(onClick).not.toHaveBeenCalled();
  });

  it('type=button by default: a click does not submit a form, an explicit submit does', async () => {
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());

    render(
      <form onSubmit={onSubmit}>
        <ListItem>Plain</ListItem>
        <ListItem type="submit">Send</ListItem>
      </form>,
    );
    expect(screen.getByRole('button', { name: 'Plain' }).getAttribute('type')).toBe('button');
    await userEvent.click(screen.getByRole('button', { name: 'Plain' }));
    expect(onSubmit).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('the default size md fixes the height, auto removes it and grows with the content', () => {
    render(
      <>
        <ListItem>Fixed</ListItem>
        <ListItem size="auto">Grows</ListItem>
      </>,
    );
    const fixed = screen.getByRole('button', { name: 'Fixed' });
    const auto = screen.getByRole('button', { name: 'Grows' });

    expect(fixed.className).toContain('h-control-md');
    expect(auto.className).not.toMatch(/(^| )h-control-md/);
    expect(auto.className).toContain('min-h-control-md');

    for (const token of focusRing.split(' ')) {
      expect(auto.classList.contains(token), token).toBe(true);
    }
  });
});

describe('ListItem: high contrast', () => {
  const forced = (element: Element) =>
    [...element.classList].filter((className) => className.startsWith('forced-colors:'));

  it('the selected one is filled with Highlight, a plain one has no mode rules', () => {
    render(
      <>
        <ListItem selected>Chosen</ListItem>
        <ListItem>Plain</ListItem>
      </>,
    );
    expect(forced(screen.getByRole('button', { name: 'Chosen' }))).toEqual([
      'forced-colors:enabled:forced-color-adjust-none',
      'forced-colors:enabled:bg-[Highlight]!',
      'forced-colors:enabled:text-[HighlightText]!',
      'forced-colors:enabled:outline-[Highlight]',
    ]);
    expect(forced(screen.getByRole('button', { name: 'Plain' }))).toEqual([]);
  });
});
