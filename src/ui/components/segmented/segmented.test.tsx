import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SegmentedOption } from '@/common/types/ui/components/segmented';
import { SegmentedControl } from './segmented';

afterEach(cleanup);

const options: SegmentedOption[] = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
  { value: 'c', label: 'Gamma' },
];

function Controlled({ onChange }: { onChange?: (value: string) => void }) {
  const [value, setValue] = useState('a');

  function handleValueChange(next: string) {
    setValue(next);
    onChange?.(next);
  }

  return (
    <SegmentedControl
      aria-label="Mode"
      options={options}
      value={value}
      onValueChange={handleValueChange}
    />
  );
}

describe('SegmentedControl', () => {
  it('роли radiogroup и radio, выбран один сегмент', () => {
    render(<Controlled />);
    expect(screen.getByRole('radiogroup', { name: 'Mode' })).toBeTruthy();
    const radios = screen.getAllByRole('radio');

    expect(radios).toHaveLength(3);
    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
    ]);
  });

  it('стрелки меняют значение', async () => {
    const onChange = vi.fn();

    render(<Controlled onChange={onChange} />);
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Alpha' }));
    await userEvent.keyboard('{ArrowRight>}');
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('b'));
    await userEvent.keyboard('{/ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Beta' }).getAttribute('aria-checked')).toBe('true');
    await userEvent.keyboard('{ArrowLeft>}');
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('a'));
    await userEvent.keyboard('{/ArrowLeft}');
  });

  it('клик выбирает сегмент', async () => {
    const onChange = vi.fn();

    render(<Controlled onChange={onChange} />);
    await userEvent.click(screen.getByRole('radio', { name: 'Gamma' }));
    expect(onChange).toHaveBeenCalledWith('c');
  });

  it('выключенная группа не меняет значение и не зовёт обработчик', async () => {
    const onValueChange = vi.fn();

    render(
      <SegmentedControl
        aria-label="Mode"
        options={options}
        value="a"
        disabled
        onValueChange={onValueChange}
      />,
    );
    const beta = screen.getByRole('radio', { name: 'Beta' });

    await userEvent.click(beta);
    beta.focus();
    await userEvent.keyboard('{ArrowRight} ');
    expect(onValueChange).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: 'Alpha' }).getAttribute('aria-checked')).toBe('true');
  });

  it('выключенный сегмент не выбирается', async () => {
    const onValueChange = vi.fn();

    render(
      <SegmentedControl
        aria-label="Mode"
        options={[...options.slice(0, 2), { value: 'c', label: 'Gamma', disabled: true }]}
        value="a"
        onValueChange={onValueChange}
      />,
    );
    await userEvent.click(screen.getByRole('radio', { name: 'Gamma' }));
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('data-testid опции попадает на radio, у остальных атрибута нет', () => {
    render(
      <SegmentedControl
        aria-label="Mode"
        options={[
          { value: 'a', label: 'Alpha', 'data-testid': 'seg-a' },
          { value: 'b', label: 'Beta' },
        ]}
      />,
    );
    expect(screen.getByTestId('seg-a').getAttribute('role')).toBe('radio');
    expect(screen.getByRole('radio', { name: 'Beta' }).hasAttribute('data-testid')).toBe(false);
  });

  it('onValueChange получает значение опции типом опции', async () => {
    type Mode = 'a' | 'b';
    const picked: Mode[] = [];

    render(
      <SegmentedControl<Mode>
        aria-label="Mode"
        options={[
          { value: 'a', label: 'Alpha' },
          { value: 'b', label: 'Beta' },
        ]}
        onValueChange={(value) => picked.push(value)}
      />,
    );
    await userEvent.click(screen.getByRole('radio', { name: 'Beta' }));
    expect(picked).toEqual(['b']);
  });

  it('в покое рамка цвета элементов ввода', () => {
    render(<Controlled />);
    const classes = screen.getByRole('radiogroup').className.split(' ');

    expect(classes).toContain('border-control');
    expect(classes).not.toContain('border-border');
  });
});

describe('SegmentedControl: высокая контрастность', () => {
  const forced = (element: Element) =>
    [...element.classList].filter((className) => className.startsWith('forced-colors:'));

  it('выбранный отрезок залит Highlight, фокус той же системной краской', () => {
    render(<Controlled />);
    expect(forced(screen.getByRole('radio', { name: 'Alpha' }))).toEqual(
      expect.arrayContaining([
        'forced-colors:data-[state=checked]:enabled:forced-color-adjust-none',
        'forced-colors:data-[state=checked]:enabled:bg-[Highlight]!',
        'forced-colors:data-[state=checked]:enabled:text-[HighlightText]!',
        'forced-colors:data-[state=checked]:enabled:outline-[Highlight]',
      ]),
    );
  });

  it('недоступный выбранный - рамка GrayText по краю без полупрозрачности, заливка только у доступного', () => {
    render(<Controlled />);
    const classes = forced(screen.getByRole('radio', { name: 'Alpha' }));

    expect(classes).toEqual(
      expect.arrayContaining([
        'forced-colors:data-[state=checked]:disabled:opacity-100',
        'forced-colors:data-[state=checked]:disabled:outline-1',
        'forced-colors:data-[state=checked]:disabled:-outline-offset-1',
        'forced-colors:data-[state=checked]:disabled:outline-[GrayText]',
      ]),
    );
    // Every rule of this mode is bound to the chosen segment: the others keep their look
    expect(
      classes.filter((className) => !className.startsWith('forced-colors:data-[state=checked]:')),
    ).toEqual([]);
  });
});
