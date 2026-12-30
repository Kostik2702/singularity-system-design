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
  it('роли radiogroup и radio, имя из заголовка, описание из пояснения', () => {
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

  it('стрелки меняют значение', async () => {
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

  it('выключенная группа не меняет значение и не зовёт обработчик', async () => {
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

  it('выключенная карточка не выбирается', async () => {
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

  it('data-testid опции попадает на radio, у остальных атрибута нет', () => {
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

  it('корень несёт правило кольца фокуса превью отдельным классом и склеивается с className', () => {
    render(<RadioCard aria-label="Format" options={options} className="extra" />);
    const classes = screen.getByRole('radiogroup').className.split(' ');

    // The class is assembled from parts: Tailwind scans tests too, so a whole literal would itself emit the CSS rule
    // and hide a rollback of the root to a template string, which the scanner does not see.
    expect(classes).toContain(['data-preview-focus', '*', 'outline-2'].join(':'));
    expect(classes).toContain(['data-preview-hover', '*', 'border-edge'].join(':'));
    expect(classes.at(-1)).toBe('extra');
  });

  it('onValueChange получает значение опции типом опции', async () => {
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

  it('колонка текста сжимается и переносит слово без пробелов', () => {
    render(<Controlled />);
    const column = screen.getByText('PNG').parentElement!.className.split(' ');

    expect(column).toContain('min-w-0');
    expect(column).toContain('break-words');
    expect(column).not.toContain('break-all');
  });

  it('в покое рамка цвета элементов ввода', () => {
    render(<RadioCard aria-label="Format" options={options} />);
    const classes = screen.getAllByRole('radio')[0]!.className.split(' ');

    expect(classes).toContain('border-control');
    expect(classes).not.toContain('border-border');
  });
});

describe('RadioCard: высокая контрастность', () => {
  const forced = (element: Element) =>
    [...element.classList].filter((className) => className.startsWith('forced-colors:'));

  it('у выбранной рамка 2 px с отступом на 1 px меньше, кружок и точка Highlight', () => {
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

  it('у недоступной выбранной рамка, кружок и точка GrayText; невыбранной правила не касаются', () => {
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
