import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

  it('видимый фокус на токене accent', () => {
    render(<Switch aria-label="Snap" />);
    const cls = screen.getByRole('switch').className;
    expect(cls).toContain('focus-visible:outline-2');
    expect(cls).toContain('outline-accent');
  });
});
