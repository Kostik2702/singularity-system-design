import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RadioCardOption } from '@/common/types/ui/components/radio-card';
import { RadioCard } from './radio-card';

afterEach(cleanup);

const options: RadioCardOption[] = [
  { value: 'png', title: 'PNG', description: 'Raster picture' },
  { value: 'svg', title: 'SVG', description: 'Vector picture' },
  { value: 'md', title: 'Markdown' },
];

function Controlled({ onChange }: { onChange?: (value: string) => void }) {
  const [value, setValue] = useState('png');

  function handleValueChange(next: string) {
    setValue(next);
    onChange?.(next);
  }

  return (
    <RadioCard
      aria-label="Format"
      options={options}
      value={value}
      onValueChange={handleValueChange}
    />
  );
}

describe('RadioCard', () => {
  it('radiogroup and radio roles, the name from the title, the description from the explanation', () => {
    render(<Controlled />);
    expect(screen.getByRole('radiogroup', { name: 'Format' })).toBeTruthy();
    const png = screen.getByRole('radio', { name: 'PNG' });

    expect(png.getAttribute('aria-checked')).toBe('true');
    expect(png.getAttribute('aria-describedby')).toBeTruthy();
    expect(
      screen.getByRole('radio', { name: 'Markdown' }).getAttribute('aria-describedby'),
    ).toBeNull();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
  });

  it('arrows change the value', async () => {
    const onChange = vi.fn();

    render(<Controlled onChange={onChange} />);
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'PNG' }));
    await userEvent.keyboard('{ArrowDown>}');
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('svg'));
    await userEvent.keyboard('{/ArrowDown}');
    expect(screen.getByRole('radio', { name: 'SVG' }).getAttribute('aria-checked')).toBe('true');
    await userEvent.keyboard('{ArrowUp>}');
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('png'));
    await userEvent.keyboard('{/ArrowUp}');
  });

  it('a disabled group does not change the value or call the handler', async () => {
    const onValueChange = vi.fn();

    render(
      <RadioCard
        aria-label="Format"
        options={options}
        value="png"
        disabled
        onValueChange={onValueChange}
      />,
    );
    const svg = screen.getByRole('radio', { name: 'SVG' });

    await userEvent.click(svg);
    svg.focus();
    await userEvent.keyboard('{ArrowDown} ');
    expect(onValueChange).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: 'PNG' }).getAttribute('aria-checked')).toBe('true');
  });

  it('a disabled card cannot be selected', async () => {
    const onValueChange = vi.fn();

    render(
      <RadioCard
        aria-label="Format"
        options={[
          { value: 'png', title: 'PNG' },
          { value: 'svg', title: 'SVG', disabled: true },
        ]}
        value="png"
        onValueChange={onValueChange}
      />,
    );
    await userEvent.click(screen.getByRole('radio', { name: 'SVG' }));
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("an option's data-testid lands on its radio, the others have no attribute", () => {
    render(
      <RadioCard
        aria-label="Format"
        options={[
          { value: 'png', title: 'PNG', 'data-testid': 'fmt-png' },
          { value: 'svg', title: 'SVG' },
        ]}
      />,
    );
    expect(screen.getByTestId('fmt-png').getAttribute('role')).toBe('radio');
    expect(screen.getByRole('radio', { name: 'SVG' }).hasAttribute('data-testid')).toBe(false);
  });

  it('the root has the preview focus ring rule as a separate class, joined with className', () => {
    render(<RadioCard aria-label="Format" options={options} className="extra" />);
    const classes = screen.getByRole('radiogroup').className.split(' ');

    // The class is assembled from parts: Tailwind scans tests too, so a whole literal would itself emit the CSS rule
    // and hide a rollback of the root to a template string, which the scanner does not see.
    expect(classes).toContain(['data-preview-focus', '*', 'outline-2'].join(':'));
    expect(classes).toContain(['data-preview-hover', '*', 'border-edge'].join(':'));
    expect(classes.at(-1)).toBe('extra');
  });

  it("onValueChange gets the option value typed as the option's type", async () => {
    type Format = 'png' | 'svg';
    const picked: Format[] = [];

    render(
      <RadioCard<Format>
        aria-label="Format"
        options={[
          { value: 'png', title: 'PNG' },
          { value: 'svg', title: 'SVG' },
        ]}
        onValueChange={(value) => picked.push(value)}
      />,
    );
    await userEvent.click(screen.getByRole('radio', { name: 'SVG' }));
    expect(picked).toEqual(['svg']);
  });

  it('the text column shrinks and wraps a word without spaces', () => {
    render(<Controlled />);
    const column = screen.getByText('PNG').parentElement!.className.split(' ');

    expect(column).toContain('min-w-0');
    expect(column).toContain('break-words');
    expect(column).not.toContain('break-all');
  });

  it('at rest the border has the input control colour', () => {
    render(<RadioCard aria-label="Format" options={options} />);
    const classes = screen.getAllByRole('radio')[0]!.className.split(' ');

    expect(classes).toContain('border-control');
    expect(classes).not.toContain('border-border');
  });
});

describe('RadioCard: high contrast', () => {
  const forced = (element: Element) =>
    [...element.classList].filter((className) => className.startsWith('forced-colors:'));

  it('the selected one has a 2 px border with 1 px less padding, circle and dot Highlight', () => {
    render(<Controlled />);
    const card = screen.getByRole('radio', { name: 'PNG' });

    expect(forced(card)).toEqual(
      expect.arrayContaining([
        'forced-colors:data-[state=checked]:border-2',
        'forced-colors:data-[state=checked]:p-[calc(--spacing(3)-1px)]',
        'forced-colors:data-[state=checked]:enabled:border-[Highlight]!',
        'forced-colors:data-[state=checked]:outline-[Highlight]',
      ]),
    );
    const circle = card.firstElementChild!;

    expect(forced(circle)).toContain(
      'forced-colors:group-data-[state=checked]:group-enabled:border-[Highlight]',
    );
    expect(forced(circle.firstElementChild!)).toContain('forced-colors:bg-[Highlight]');
  });

  it('a disabled selected one has a GrayText border, circle and dot; the rules leave an unselected one alone', () => {
    render(<Controlled />);
    const card = screen.getByRole('radio', { name: 'PNG' });

    expect(forced(card)).toEqual(
      expect.arrayContaining([
        'forced-colors:data-[state=checked]:disabled:border-[GrayText]!',
        'forced-colors:data-[state=checked]:disabled:opacity-100',
      ]),
    );
    expect(
      forced(card).filter(
        (className) => !className.startsWith('forced-colors:data-[state=checked]:'),
      ),
    ).toEqual([]);
    const circle = card.firstElementChild!;

    expect(forced(circle)).toContain(
      'forced-colors:group-data-[state=checked]:group-disabled:border-[GrayText]',
    );
    expect(forced(circle.firstElementChild!)).toContain(
      'forced-colors:group-disabled:bg-[GrayText]',
    );
  });
});
