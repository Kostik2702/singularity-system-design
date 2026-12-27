import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusRing } from '../styles';
import { Switch } from './switch';

afterEach(cleanup);

function Controlled({ onChange }: { onChange?: (value: boolean) => void }) {
  const [checked, setChecked] = useState(false);
  return (
    <Switch
      aria-label="Snap"
      checked={checked}
      onCheckedChange={(value) => {
        setChecked(value);
        onChange?.(value);
      }}
    />
  );
}

describe('Switch', () => {
  it('роль switch и aria-checked отражают значение', async () => {
    render(<Controlled />);
    const el = screen.getByRole('switch', { name: 'Snap' });
    expect(el.getAttribute('aria-checked')).toBe('false');
    await userEvent.click(el);
    expect(el.getAttribute('aria-checked')).toBe('true');
  });

  it('меняет значение пробелом', async () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('switch'));
    await userEvent.keyboard(' ');
    expect(onChange).toHaveBeenLastCalledWith(true);
    await userEvent.keyboard(' ');
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it('выключенный переключатель не меняет значение и не зовёт обработчик', async () => {
    const onCheckedChange = vi.fn();
    render(<Switch aria-label="Snap" disabled checked={false} onCheckedChange={onCheckedChange} />);
    const el = screen.getByRole('switch');
    await userEvent.click(el);
    el.focus();
    await userEvent.keyboard(' ');
    expect(onCheckedChange).not.toHaveBeenCalled();
    expect(el.getAttribute('aria-checked')).toBe('false');
    expect((el as HTMLButtonElement).disabled).toBe(true);
  });

  it('сфокусированный клавишей переключатель в :focus-visible и несёт общее кольцо focusRing', async () => {
    render(<Switch aria-label="Snap" />);
    await userEvent.tab();
    const el = screen.getByRole('switch');
    expect(document.activeElement).toBe(el);
    expect(el.matches(':focus-visible')).toBe(true);
    for (const token of focusRing.split(' '))
      expect(el.classList.contains(token), token).toBe(true);
  });

  it('обычный размер 36x20 с ползунком 16 и сдвигом 18', () => {
    render(<Switch aria-label="Snap" />);
    const el = screen.getByRole('switch');
    for (const c of ['h-5', 'w-9']) expect(el.classList.contains(c), c).toBe(true);
    const thumb = el.firstElementChild as HTMLElement;
    for (const c of ['size-4', 'data-[state=checked]:translate-x-4.5'])
      expect(thumb.classList.contains(c), c).toBe(true);
    expect(el.classList.contains('h-4')).toBe(false);
  });

  it('малый размер 30x16 с ползунком 12 и сдвигом 16, остальное как у обычного', () => {
    render(<Switch aria-label="Snap" size="sm" />);
    const el = screen.getByRole('switch');
    for (const c of ['h-4', 'w-7.5']) expect(el.classList.contains(c), c).toBe(true);
    for (const c of ['h-5', 'w-9']) expect(el.classList.contains(c), c).toBe(false);
    const thumb = el.firstElementChild as HTMLElement;
    for (const c of ['size-3', 'data-[state=checked]:translate-x-4'])
      expect(thumb.classList.contains(c), c).toBe(true);
    for (const c of ['size-4', 'data-[state=checked]:translate-x-4.5'])
      expect(thumb.classList.contains(c), c).toBe(false);
    for (const token of focusRing.split(' '))
      expect(el.classList.contains(token), token).toBe(true);
  });

  it('малый переключатель так же меняет значение и принимает className', async () => {
    const onCheckedChange = vi.fn();
    render(
      <Switch aria-label="Snap" size="sm" className="extra" onCheckedChange={onCheckedChange} />,
    );
    const el = screen.getByRole('switch');
    expect(el.classList.contains('extra')).toBe(true);
    await userEvent.click(el);
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it('у малого есть невидимая область нажатия 24 px по высоте, у обычного нет', () => {
    const { unmount } = render(<Switch aria-label="Snap" size="sm" />);
    const sm = screen.getByRole('switch');
    for (const c of ['relative', 'after:absolute', 'after:inset-x-0', 'after:-inset-y-1'])
      expect(sm.classList.contains(c), c).toBe(true);
    unmount();
    render(<Switch aria-label="Snap" />);
    const md = screen.getByRole('switch');
    for (const c of ['relative', 'after:absolute', 'after:inset-x-0', 'after:-inset-y-1'])
      expect(md.classList.contains(c), c).toBe(false);
  });

  it('рамка нового цвета только в выключенном положении, внутренней тенью', () => {
    render(<Switch aria-label="Snap" />);
    const classes = screen.getByRole('switch').className.split(' ');
    const off = 'data-[state=unchecked]';
    for (const c of [
      `${off}:inset-ring`,
      `${off}:inset-ring-control`,
      `${off}:enabled:hover:inset-ring-edge`,
      `${off}:data-preview-hover:inset-ring-edge`,
    ])
      expect(classes, c).toContain(c);
    // Настоящая рамка сдвинула бы кружок и сжала область нажатия малого.
    expect(classes.filter((c) => /(^|:)border(-|$)/.test(c))).toEqual([]);
  });
});
