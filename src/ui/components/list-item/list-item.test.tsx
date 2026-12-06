import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListItem } from './list-item';

afterEach(cleanup);

describe('ListItem', () => {
  it('выбранный отмечен aria-current, обычный нет', () => {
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

  it('выбранный выделен фоном accent с прозрачностью и весом 600', () => {
    render(<ListItem selected>Chosen</ListItem>);
    const cls = screen.getByRole('button').className;
    expect(cls).toContain('bg-accent/15');
    expect(cls).toContain('font-semibold');
  });

  it('вызывает обработчик по клику и по Enter', async () => {
    const onClick = vi.fn();
    render(<ListItem onClick={onClick}>Item</ListItem>);
    await userEvent.click(screen.getByRole('button'));
    await userEvent.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('выключенный элемент не зовёт обработчик', async () => {
    const onClick = vi.fn();
    render(
      <ListItem disabled onClick={onClick}>
        Item
      </ListItem>,
    );
    const el = screen.getByRole('button');
    await userEvent.click(el);
    el.focus();
    await userEvent.keyboard('{Enter}');
    expect(onClick).not.toHaveBeenCalled();
  });

  it('по умолчанию type=button: клик в форме её не отправляет, явный submit отправляет', async () => {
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
});
