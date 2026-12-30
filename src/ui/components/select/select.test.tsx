import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SelectOption } from '@/common/types/ui/components/select';
import { focusRing } from '@/ui/components/styles';
import { Select } from './select';

// `jsdom` lacks these APIs and Radix Select calls them.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();

  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

const options: SelectOption[] = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
  { value: 'c', label: 'Gamma' },
];

function Controlled({ onValueChange }: { onValueChange: (value: string) => void }) {
  const [value, setValue] = useState('a');

  function handleValueChange(next: string) {
    setValue(next);
    onValueChange(next);
  }

  return <Select label="Type" options={options} value={value} onValueChange={handleValueChange} />;
}

afterEach(cleanup);

/** A controlled list with the keyboard focus on its trigger. */
async function focusByTab() {
  const onValueChange = vi.fn();
  const user = userEvent.setup();

  render(<Controlled onValueChange={onValueChange} />);
  await user.tab();
  const trigger = screen.getByRole('combobox', { name: 'Type' });

  return { user, trigger, onValueChange };
}

describe('Select', () => {
  it('the label is tied to the trigger (search by label)', () => {
    render(<Select label="Type" options={options} defaultValue="a" />);
    const trigger = screen.getByLabelText('Type');

    expect(trigger.getAttribute('role')).toBe('combobox');
    expect(trigger.tagName).toBe('BUTTON');
    expect(screen.getByText('Type').tagName).toBe('LABEL');
  });

  it('works from the keyboard: open, choose with arrows and Enter', async () => {
    const { user, trigger, onValueChange } = await focusByTab();

    expect(document.activeElement).toBe(trigger);
    expect(screen.queryByRole('listbox')).toBeNull();

    await user.keyboard('{Enter}');
    expect(screen.getByRole('listbox')).toBeTruthy();

    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith('c');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger.textContent).toContain('Gamma');
    expect(document.activeElement).toBe(trigger);
  });

  it('Escape closes the open list and keeps the selection', async () => {
    const { user, trigger, onValueChange } = await focusByTab();

    await user.keyboard('{Enter}');
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('listbox')).toBeTruthy();
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(trigger.textContent).toContain('Gamma');
  });

  it('a disabled Select does not open and is skipped by Tab', async () => {
    const user = userEvent.setup();

    render(<Select label="Type" options={options} defaultValue="a" disabled />);
    await user.tab();
    const trigger = screen.getByRole('combobox', { name: 'Type' });

    expect(document.activeElement).not.toBe(trigger);
    await user.click(trigger);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('forwards the ref and attributes to the trigger, shows the placeholder', () => {
    const ref = createRef<HTMLButtonElement>();

    render(
      <Select
        ref={ref}
        label="Type"
        options={options}
        placeholder="Choose"
        data-testid="sel"
        aria-describedby="h"
      />,
    );
    const trigger = screen.getByTestId('sel');

    expect(ref.current).toBe(trigger);
    expect(trigger.getAttribute('aria-describedby')).toBe('h');
    expect(trigger.textContent).toContain('Choose');
  });

  it('field height 32 (h-control-md): jsdom does no layout, so the size is pinned by the token name', () => {
    render(<Select label="Type" options={options} />);
    expect(screen.getByLabelText('Type').className).toContain('h-control-md');
  });

  it('a trigger focused by keyboard is :focus-visible and has the shared focusRing', async () => {
    render(<Select label="Type" options={options} />);
    await userEvent.tab();
    const element = screen.getByLabelText('Type');

    expect(document.activeElement).toBe(element);
    expect(element.matches(':focus-visible')).toBe(true);

    for (const token of focusRing.split(' ')) {
      expect(element.classList.contains(token), token).toBe(true);
    }
  });
});

describe('Select layout', () => {
  it('by default the label is above the list, the button has no width limit', () => {
    render(<Select label="Type" options={options} defaultValue="a" />);
    const label = screen.getByText('Type');

    expect(label.parentElement?.className).toBe('flex flex-col gap-1');
    expect(screen.getByRole('combobox').className).not.toContain('w-55');
  });

  it('labelPlacement="start" puts the label in a 160px column on the left; label for is kept', () => {
    render(<Select label="Type" options={options} defaultValue="a" labelPlacement="start" />);
    const label = screen.getByText('Type');

    expect(label.parentElement?.className).toContain('grid-cols-[--spacing(40)_minmax(0,1fr)]');
    expect(label.tagName).toBe('LABEL');
    expect(screen.getByLabelText('Type')).toBe(screen.getByRole('combobox'));
  });

  it('triggerWidth="fixed" limits the button to 220px (w-55) and no wider than the window', () => {
    render(<Select label="Type" options={options} defaultValue="a" triggerWidth="fixed" />);
    const className = screen.getByRole('combobox').className;

    expect(className).toContain('w-55');
    expect(className).toContain('max-w-full');
  });

  it('hideLabel: the trigger is found by label, the label is hidden, the "start" layout holds', () => {
    render(<Select label="Тип" options={options} labelPlacement="start" isLabelHidden />);
    expect(screen.getByLabelText('Тип').getAttribute('role')).toBe('combobox');
    const label = screen.getByText('Тип');

    expect(label.tagName).toBe('LABEL');
    expect(label.className).toContain('sr-only');
    expect(label.parentElement?.className).not.toContain('grid');
  });

  it('without hideLabel the label is visible', () => {
    render(<Select label="Тип" options={options} />);
    expect(screen.getByText('Тип').className).not.toContain('sr-only');
  });

  it('at rest the border has the input control colour', () => {
    render(<Select label="Type" options={options} />);
    const classes = screen.getByRole('combobox').className.split(' ');

    expect(classes).toContain('border-control');
    expect(classes).not.toContain('border-border');
  });
});

describe('Select: high contrast', () => {
  const forced = (element: Element) =>
    [...element.classList].filter((className) => className.startsWith('forced-colors:'));

  it('the option under keyboard or mouse is filled with Highlight, its check mark is HighlightText', () => {
    render(
      <Select label="Type" options={[{ value: 'a', label: 'Alpha' }]} value="a" defaultOpen />,
    );
    const item = screen.getByRole('option', { name: 'Alpha' });

    expect(forced(item)).toEqual([
      'forced-colors:data-highlighted:forced-color-adjust-none',
      'forced-colors:data-highlighted:bg-[Highlight]',
      'forced-colors:data-highlighted:text-[HighlightText]',
    ]);
    expect(forced(item.lastElementChild!)).toEqual([
      'forced-colors:group-data-highlighted:text-[HighlightText]',
    ]);
  });
});
