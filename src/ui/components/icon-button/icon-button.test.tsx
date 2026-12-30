import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusRing } from '@/ui/components/styles';
import { IconButton } from './icon-button';

afterEach(cleanup);

describe('IconButton', () => {
  it('omitting aria-label is a type error', () => {
    // @ts-expect-error aria-label is required
    render(<IconButton icon="plus" />);
    expect(screen.getByRole('button')).toBeTruthy();
  });

  it('the accessible name comes from aria-label, the ref and attributes are forwarded', () => {
    const ref = createRef<HTMLButtonElement>();

    render(<IconButton ref={ref} icon="plus" aria-label="Add node" data-testid="ib" />);
    const element = screen.getByRole('button', { name: 'Add node' });

    expect(element).toBe(screen.getByTestId('ib'));
    expect(ref.current).toBe(element);
    expect(element.getAttribute('type')).toBe('button');
  });

  it('sizes 30 and 24 (jsdom does no layout: the size is pinned by the token name)', () => {
    render(
      <>
        <IconButton icon="plus" aria-label="a" />
        <IconButton icon="plus" aria-label="b" size={24} />
      </>,
    );
    expect(screen.getByRole('button', { name: 'a' }).className).toContain('size-control-sm');
    expect(screen.getByRole('button', { name: 'b' }).className).toContain('size-control-xs');
  });

  it('a disabled button does not call the handler, an enabled one does', async () => {
    const onClick = vi.fn();

    render(
      <>
        <IconButton icon="plus" aria-label="off" disabled onClick={onClick} />
        <IconButton icon="plus" aria-label="on" onClick={onClick} />
      </>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'off' }));
    expect(onClick).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'on' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('Tab focus: the element is :focus-visible with the shared focusRing; a disabled one is skipped', async () => {
    render(
      <>
        <IconButton icon="plus" aria-label="off" disabled />
        <IconButton icon="plus" aria-label="on" />
      </>,
    );
    await userEvent.tab();
    const element = screen.getByRole('button', { name: 'on' });

    expect(document.activeElement).toBe(element);
    expect(element.matches(':focus-visible')).toBe(true);

    for (const token of focusRing.split(' ')) {
      expect(element.classList.contains(token), token).toBe(true);
    }
  });

  it('radius sm replaces rounded-md with rounded-sm', () => {
    render(
      <>
        <IconButton icon="plus" aria-label="a" />
        <IconButton icon="plus" aria-label="b" radius="sm" />
      </>,
    );
    const first = screen.getByRole('button', { name: 'a' }).classList;
    const second = screen.getByRole('button', { name: 'b' }).classList;

    expect([first.contains('rounded-md'), first.contains('rounded-sm')]).toEqual([true, false]);
    expect([second.contains('rounded-md'), second.contains('rounded-sm')]).toEqual([false, true]);
  });
});
