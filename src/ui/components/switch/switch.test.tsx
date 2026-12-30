import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusRing } from '@/ui/components/styles';
import { Switch } from './switch';

afterEach(cleanup);

/** Classes of the high contrast mode, in alphabetical order. */
function forcedColorsOf(element: Element) {
  return [...element.classList]
    .filter((className) => className.startsWith('forced-colors:'))
    .sort();
}

function Controlled({ onChange }: { onChange?: (value: boolean) => void }) {
  const [isChecked, setIsChecked] = useState(false);

  function handleCheckedChange(isNext: boolean) {
    setIsChecked(isNext);
    onChange?.(isNext);
  }

  return <Switch aria-label="Snap" checked={isChecked} onCheckedChange={handleCheckedChange} />;
}

describe('Switch', () => {
  it('the switch role and aria-checked reflect the value', async () => {
    render(<Controlled />);
    const element = screen.getByRole('switch', { name: 'Snap' });

    expect(element.getAttribute('aria-checked')).toBe('false');
    await userEvent.click(element);
    expect(element.getAttribute('aria-checked')).toBe('true');
  });

  it('Space changes the value', async () => {
    const onChange = vi.fn();

    render(<Controlled onChange={onChange} />);
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('switch'));
    await userEvent.keyboard(' ');
    expect(onChange).toHaveBeenLastCalledWith(true);
    await userEvent.keyboard(' ');
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it('a disabled switch does not change the value or call the handler', async () => {
    const onCheckedChange = vi.fn();

    render(<Switch aria-label="Snap" disabled checked={false} onCheckedChange={onCheckedChange} />);
    const element = screen.getByRole('switch');

    await userEvent.click(element);
    element.focus();
    await userEvent.keyboard(' ');
    expect(onCheckedChange).not.toHaveBeenCalled();
    expect(element.getAttribute('aria-checked')).toBe('false');
    expect((element as HTMLButtonElement).disabled).toBe(true);
  });

  it('a switch focused by keyboard is :focus-visible and has the shared focusRing', async () => {
    render(<Switch aria-label="Snap" />);
    await userEvent.tab();
    const element = screen.getByRole('switch');

    expect(document.activeElement).toBe(element);
    expect(element.matches(':focus-visible')).toBe(true);

    for (const token of focusRing.split(' ')) {
      expect(element.classList.contains(token), token).toBe(true);
    }
  });

  it('the regular size is 36x20 with a 16 thumb and an 18 shift', () => {
    render(<Switch aria-label="Snap" />);
    const element = screen.getByRole('switch');

    for (const className of ['h-5', 'w-9']) {
      expect(element.classList.contains(className), className).toBe(true);
    }

    const thumb = element.firstElementChild as HTMLElement;

    for (const className of ['size-4', 'data-[state=checked]:translate-x-4.5']) {
      expect(thumb.classList.contains(className), className).toBe(true);
    }

    expect(element.classList.contains('h-4')).toBe(false);
  });

  it('the small size is 30x16 with a 12 thumb and a 16 shift, the rest as the regular one', () => {
    render(<Switch aria-label="Snap" size="sm" />);
    const element = screen.getByRole('switch');

    for (const className of ['h-4', 'w-7.5']) {
      expect(element.classList.contains(className), className).toBe(true);
    }

    for (const className of ['h-5', 'w-9']) {
      expect(element.classList.contains(className), className).toBe(false);
    }

    const thumb = element.firstElementChild as HTMLElement;

    for (const className of ['size-3', 'data-[state=checked]:translate-x-4']) {
      expect(thumb.classList.contains(className), className).toBe(true);
    }

    for (const className of ['size-4', 'data-[state=checked]:translate-x-4.5']) {
      expect(thumb.classList.contains(className), className).toBe(false);
    }

    for (const token of focusRing.split(' ')) {
      expect(element.classList.contains(token), token).toBe(true);
    }
  });

  it('a small switch changes the value the same way and accepts className', async () => {
    const onCheckedChange = vi.fn();

    render(
      <Switch aria-label="Snap" size="sm" className="extra" onCheckedChange={onCheckedChange} />,
    );
    const element = screen.getByRole('switch');

    expect(element.classList.contains('extra')).toBe(true);
    await userEvent.click(element);
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it('a small one has an invisible 24 px tall hit area, a regular one does not', () => {
    const { unmount } = render(<Switch aria-label="Snap" size="sm" />);
    const smallSwitch = screen.getByRole('switch');

    for (const className of ['relative', 'after:absolute', 'after:inset-x-0', 'after:-inset-y-1']) {
      expect(smallSwitch.classList.contains(className), className).toBe(true);
    }

    unmount();
    render(<Switch aria-label="Snap" />);
    const mediumSwitch = screen.getByRole('switch');

    for (const className of ['relative', 'after:absolute', 'after:inset-x-0', 'after:-inset-y-1']) {
      expect(mediumSwitch.classList.contains(className), className).toBe(false);
    }
  });

  it('the new colour border is only in the off position, as an inset shadow', () => {
    render(<Switch aria-label="Snap" />);
    const classes = screen.getByRole('switch').className.split(' ');
    const off = 'data-[state=unchecked]';

    for (const className of [
      `${off}:inset-ring`,
      `${off}:inset-ring-control`,
      `${off}:enabled:hover:inset-ring-edge`,
      `${off}:data-preview-hover:inset-ring-edge`,
    ]) {
      expect(classes, className).toContain(className);
    }

    // A real border would shift the thumb and shrink the hit area of the small one.
    expect(classes.filter((className) => /(^|:)border(-|$)/.test(className))).toEqual([]);
  });

  // `jsdom` does not compute CSS: the mode classes and the attributes their selectors pick are compared.
  it.each(['md', 'sm'] as const)(
    'high contrast, %s: border, track and thumb in system colours',
    (size) => {
      render(<Switch aria-label="Snap" size={size} />);
      const element = screen.getByRole('switch');

      expect(forcedColorsOf(element)).toEqual(
        [
          // Off
          'forced-colors:bg-[Canvas]!',
          'forced-colors:before:outline-[ButtonText]',
          // On
          'forced-colors:data-[state=checked]:enabled:bg-[Highlight]!',
          'forced-colors:data-[state=checked]:enabled:before:outline-[Highlight]',
          // Disabled in both positions
          'forced-colors:disabled:before:outline-[GrayText]',
          'forced-colors:disabled:opacity-100',
          // A frame over the track, outlined inwards: the thumb and the hit area do not change
          'forced-colors:relative',
          'forced-colors:before:absolute',
          'forced-colors:before:inset-0',
          'forced-colors:before:rounded-full',
          'forced-colors:before:outline-1',
          'forced-colors:before:-outline-offset-1',
        ].sort(),
      );
      expect(forcedColorsOf(element.firstElementChild!)).toEqual(
        [
          'forced-colors:bg-[ButtonText]',
          'forced-colors:data-[state=checked]:not-data-disabled:bg-[HighlightText]',
          'forced-colors:data-disabled:bg-[GrayText]',
        ].sort(),
      );
    },
  );

  it.each([
    { checked: false, disabled: false },
    { checked: true, disabled: false },
    { checked: false, disabled: true },
    { checked: true, disabled: true },
  ])(
    'the button and thumb carry their state attributes: checked $checked, disabled $disabled',
    ({ checked, disabled }) => {
      render(<Switch aria-label="Snap" checked={checked} disabled={disabled} />);
      const element = screen.getByRole('switch') as HTMLButtonElement;
      const state = checked ? 'checked' : 'unchecked';

      expect(element.disabled).toBe(disabled);

      for (const node of [element, element.firstElementChild!]) {
        expect(node.getAttribute('data-state')).toBe(state);
        expect(node.hasAttribute('data-disabled')).toBe(disabled);
      }
    },
  );
});

describe('Switch under a held Enter', () => {
  it.each([5, 6])('toggles once, whatever the number of repeats (%i)', async (presses) => {
    const onChange = vi.fn();

    render(<Controlled onChange={onChange} />);
    screen.getByRole('switch').focus();
    await userEvent.setup().keyboard(`{Enter>${presses}/}`);
    expect(onChange.mock.calls).toEqual([[true]]);
  });

  it('a new press toggles again and the handler of the caller sees every keydown', async () => {
    const onChange = vi.fn();
    const onKeyDown = vi.fn();

    render(<Switch aria-label="Snap" onCheckedChange={onChange} onKeyDown={onKeyDown} />);
    screen.getByRole('switch').focus();
    await userEvent.setup().keyboard('{Enter>3/}{Enter}');
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onKeyDown).toHaveBeenCalledTimes(4);
  });
});
