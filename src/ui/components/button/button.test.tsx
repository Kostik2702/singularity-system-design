import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createRef } from 'react';
import { compile } from 'tailwindcss';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusRing } from '@/ui/components/styles';
import { Button, buttonVariantClass } from './button';

afterEach(cleanup);

// `jsdom` does not apply the Tailwind CSS, so the styles of the app are built here and their selectors are matched
// against the rendered button: the check does not depend on how a variant is called.
async function utilityRules(classes: string) {
  // Of the packages only Tailwind is read: the other imports are fonts, which have no utilities.
  const load = async (id: string, base: string) => {
    let path = id === 'tailwindcss' ? 'node_modules/tailwindcss/index.css' : '';

    if (id.startsWith('.')) {
      path = resolve(base, id);
    }

    return { path, base: dirname(path), content: path && readFileSync(path, 'utf8') };
  };

  const { content, base } = await load('./src/ui/styles.css', '.');
  const compiler = await compile(content, { base, loadStylesheet: load });
  const rules: { selector: string; declaration: string }[] = [];
  const open: string[] = [];
  const css = compiler.build(classes.split(' ')).replace(/\/\*[\s\S]*?\*\//g, '');

  for (const [, text = '', mark] of css.matchAll(/([^{};]*)([{};])/g)) {
    if (mark === '{') {
      open.push(text.trim());
      continue;
    }

    if (open[0] === '@layer utilities' && text.trim() !== '') {
      const selector = nestedSelector(open.filter((part) => !part.startsWith('@')));

      rules.push({ selector, declaration: text.trim() });
    }

    if (mark === '}') {
      open.pop();
    }
  }

  return rules;
}

/** Every `&` of an inner selector stands for the selector around it. */
function nestedSelector([outer, ...inner]: string[]) {
  if (outer === undefined) {
    throw new Error('a declaration outside any selector');
  }

  let selector = outer;

  for (const part of inner) {
    selector = part.replaceAll('&', `:is(${selector})`);
  }

  return selector;
}

type Rules = Awaited<ReturnType<typeof utilityRules>>;

// An escaped `\:hover` is a part of a class name, not the pseudo-class.
const POINTER = /(?<!\\):hover\b/g;
const PREVIEW = '[data-preview-hover]';

/** The declarations of the hover rules which act on the element while the pointer is over it. */
function hovered(rules: Rules, element: Element) {
  return rules
    .filter((rule) => rule.selector.search(POINTER) >= 0 || rule.selector.includes(PREVIEW))
    .filter((rule) => element.matches(rule.selector.replace(POINTER, '')))
    .map((rule) => rule.declaration);
}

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
    const element = screen.getByTestId('b');

    expect(element.tagName).toBe('BUTTON');
    expect(ref.current).toBe(element);
    expect(element.getAttribute('aria-describedby')).toBe('hint');
    expect(element.getAttribute('type')).toBe('submit');
    render(<Button data-testid="d">Plain</Button>);
    expect(screen.getByTestId('d').getAttribute('type')).toBe('button');
  });

  it('высота 30 (h-control-sm); jsdom не считает вёрстку, размер закреплён именем токена', () => {
    render(<Button>Go</Button>);
    expect(screen.getByRole('button').classList.contains('h-control-sm')).toBe(true);
  });

  // The only place that pins the parts of the focus ring; other components are compared with the focusRing export.
  // jsdom draws no ring: tests/e2e/design-system/keyboard.spec.ts catches the drawn one.
  it('кольцо фокуса: контур 2px на токене accent при focus-visible и в галерее (data-preview-focus)', () => {
    const tokens = focusRing.split(' ');

    expect(tokens).toContain('focus-visible:outline-2');
    expect(tokens).toContain('data-preview-focus:outline-2');
    expect(tokens).toContain('outline-accent');
  });

  it('кнопка получает кольцо фокуса из общего focusRing', () => {
    render(<Button>Go</Button>);
    const { classList } = screen.getByRole('button');

    for (const token of focusRing.split(' ')) {
      expect(classList.contains(token), token).toBe(true);
    }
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

  it('aria-disabled has the look of the unavailable button, and the focus stays', async () => {
    render(
      <>
        <Button>On</Button>
        <Button disabled>Off</Button>
        <Button aria-disabled>Held</Button>
      </>,
    );
    const [on, off, held] = screen.getAllByRole('button') as [Element, Element, HTMLElement];
    const rules = await utilityRules(held.className);
    const added = (element: Element) =>
      rules
        .filter((rule) => element.matches(rule.selector) && !on.matches(rule.selector))
        .map((rule) => rule.declaration)
        .sort();

    expect(added(off)).toEqual(['cursor: not-allowed', 'opacity: 50%']);
    expect(added(held)).toEqual(added(off));
    held.focus();
    expect(document.activeElement).toBe(held);
  });

  it.each(variants)(
    'variant %s: no hover colours under aria-disabled or disabled',
    async (variant) => {
      render(
        <>
          <Button variant={variant}>On</Button>
          <Button variant={variant} disabled>
            Off
          </Button>
          <Button variant={variant} aria-disabled>
            Held
          </Button>
        </>,
      );
      const [on, off, held] = screen.getAllByRole('button') as [
        HTMLElement,
        HTMLElement,
        HTMLElement,
      ];
      const rules = await utilityRules(on.className);

      // The pointer: a control first, so that an empty result below means something.
      expect(hovered(rules, on)).not.toEqual([]);
      expect(hovered(rules, off)).toEqual([]);
      expect(hovered(rules, held)).toEqual([]);
      // The hover look which the gallery draws without a pointer.
      const still = rules.filter((rule) => rule.selector.includes(PREVIEW));

      for (const element of [on, held]) {
        element.setAttribute('data-preview-hover', '');
      }

      expect(still.filter((result) => on.matches(result.selector))).not.toEqual([]);
      expect(still.filter((result) => held.matches(result.selector))).toEqual([]);
    },
  );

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
      const className = screen.getByRole('button').className;

      unmount();

      return className;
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
    const className = screen.getByRole('button').classList;

    for (const token of ['h-control-xs', 'px-2', 'text-caption', 'rounded-sm']) {
      expect(className.contains(token), token).toBe(true);
    }

    for (const token of ['h-control-sm', 'px-3', 'text-body', 'rounded-md']) {
      expect(className.contains(token), token).toBe(false);
    }

    expect(screen.getByRole('button').className).not.toContain('!');
  });
});
