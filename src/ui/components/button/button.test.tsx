import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from './button';

afterEach(cleanup);

describe('Button', () => {
  it('вызывает обработчик по клику', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('выключенная кнопка не вызывает обработчик', async () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Save
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Save' });
    await userEvent.click(button);
    button.focus();
    await userEvent.keyboard('{Enter}');
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('настоящий button с type=button по умолчанию, пробрасывает ref и атрибуты', () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <Button ref={ref} data-testid="b" aria-describedby="hint" type="submit">
        Go
      </Button>,
    );
    const el = screen.getByTestId('b');
    expect(el.tagName).toBe('BUTTON');
    expect(ref.current).toBe(el);
    expect(el.getAttribute('aria-describedby')).toBe('hint');
    expect(el.getAttribute('type')).toBe('submit');
    render(<Button data-testid="d">Plain</Button>);
    expect(screen.getByTestId('d').getAttribute('type')).toBe('button');
  });

  it('высота 30 (h-control-sm) и видимый фокус на токене accent', () => {
    render(<Button>Go</Button>);
    const cls = screen.getByRole('button').className;
    expect(cls).toContain('h-control-sm');
    expect(cls).toContain('focus-visible:outline-2');
    expect(cls).toContain('outline-accent');
  });

  it('фокус переходит на кнопку клавишей Tab, на выключенную - нет', async () => {
    render(
      <>
        <Button disabled>Off</Button>
        <Button>On</Button>
      </>,
    );
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'On' }));
  });

  it.each(['primary', 'default', 'quiet', 'danger'] as const)(
    'вариант %s рендерится',
    (variant) => {
      render(<Button variant={variant}>V</Button>);
      expect(screen.getByRole('button').className).not.toBe('');
    },
  );
});
