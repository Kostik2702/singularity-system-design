import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button, buttonVariantClass } from './button';
import { focusRing } from '../styles';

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

  it('высота 30 (h-control-sm); jsdom не считает вёрстку, размер закреплён именем токена', () => {
    render(<Button>Go</Button>);
    expect(screen.getByRole('button').classList.contains('h-control-sm')).toBe(true);
  });

  // Единственное место, где закреплён сам состав кольца фокуса: остальные компоненты сверяются
  // с экспортом focusRing (classList.contains для каждого слова focusRing), а не с копией строки в каждом тесте.
  // Нарисованное кольцо jsdom не показывает; его ловят tests/e2e/design-system/keyboard.spec.ts.
  it('кольцо фокуса: контур 2px на токене accent при focus-visible и в галерее (data-preview-focus)', () => {
    const tokens = focusRing.split(' ');
    expect(tokens).toContain('focus-visible:outline-2');
    expect(tokens).toContain('data-preview-focus:outline-2');
    expect(tokens).toContain('outline-accent');
  });

  it('кнопка получает кольцо фокуса из общего focusRing', () => {
    render(<Button>Go</Button>);
    const { classList } = screen.getByRole('button');
    for (const token of focusRing.split(' ')) expect(classList.contains(token), token).toBe(true);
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

  const variants = ['primary', 'default', 'quiet', 'danger'] as const;

  // jsdom does not apply the Tailwind CSS, so the names of the variants stand for the look (SSD-841).
  it('aria-disabled has the look of the unavailable button, and the focus stays', () => {
    render(<Button aria-disabled>Off</Button>);
    const button = screen.getByRole('button');
    expect(button.classList.contains('aria-disabled:cursor-not-allowed')).toBe(true);
    expect(button.classList.contains('aria-disabled:opacity-50')).toBe(true);
    button.focus();
    expect(document.activeElement).toBe(button);
  });

  it.each(variants)('variant %s: no hover colours under aria-disabled or disabled', (variant) => {
    const hover = buttonVariantClass[variant].split(' ').filter((c) => c.includes('hover:'));
    expect(hover.length).toBeGreaterThan(0);
    for (const token of hover) {
      expect(token).toMatch(
        /^(enabled:not-aria-disabled:hover|not-aria-disabled:data-preview-hover):/,
      );
    }
  });

  it.each(variants)(
    'вариант %s: свои классы из buttonVariantClass, кнопка остаётся рабочей',
    async (variant) => {
      const onClick = vi.fn();
      render(
        <Button variant={variant} onClick={onClick}>
          V
        </Button>,
      );
      const button = screen.getByRole('button', { name: 'V' });
      for (const token of buttonVariantClass[variant].split(' ')) {
        expect(button.classList.contains(token), token).toBe(true);
      }
      await userEvent.click(button);
      expect(onClick).toHaveBeenCalledTimes(1);
    },
  );

  it('полужирное начертание (font-semibold, вес 600) только у primary', () => {
    for (const variant of variants) {
      const { unmount } = render(<Button variant={variant}>V</Button>);
      expect(screen.getByRole('button').classList.contains('font-semibold'), variant).toBe(
        variant === 'primary',
      );
      unmount();
    }
  });

  it('варианты различаются между собой и отсутствие variant равно default', () => {
    const classes = variants.map((variant) => {
      const { unmount } = render(<Button variant={variant}>V</Button>);
      const cls = screen.getByRole('button').className;
      unmount();
      return cls;
    });
    expect(new Set(classes).size).toBe(variants.length);
    render(<Button>V</Button>);
    expect(screen.getByRole('button').className).toBe(classes[variants.indexOf('default')]);
  });

  it('size xs и radius sm: свои классы вместо переопределений, классов размера по умолчанию нет', () => {
    render(
      <Button size="xs" radius="sm">
        Fit
      </Button>,
    );
    const cls = screen.getByRole('button').classList;
    for (const token of ['h-control-xs', 'px-2', 'text-caption', 'rounded-sm']) {
      expect(cls.contains(token), token).toBe(true);
    }
    for (const token of ['h-control-sm', 'px-3', 'text-body', 'rounded-md']) {
      expect(cls.contains(token), token).toBe(false);
    }
    expect(screen.getByRole('button').className).not.toContain('!');
  });
});
