import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Textarea } from './textarea';

afterEach(cleanup);

describe('Textarea', () => {
  it('подпись связана с полем: поиск по подписи находит настоящий textarea', () => {
    render(<Textarea label="Name" />);
    const field = screen.getByLabelText('Name');
    expect(field.tagName).toBe('TEXTAREA');
    const label = screen.getByText('Name');
    expect(label.tagName).toBe('LABEL');
    expect(label.getAttribute('for')).toBe(field.id);
  });

  it('два поля получают разные id, явный id уважается', () => {
    render(
      <>
        <Textarea label="A" />
        <Textarea label="B" />
        <Textarea label="C" id="custom" />
      </>,
    );
    expect(screen.getByLabelText('A').id).not.toBe(screen.getByLabelText('B').id);
    expect(screen.getByLabelText('C').id).toBe('custom');
  });

  it('фокус переходит клавишей Tab; выключенное поле пропускается', async () => {
    render(
      <>
        <Textarea label="Off" disabled />
        <Textarea label="On" />
      </>,
    );
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByLabelText('On'));
  });

  it('клик по подписи переводит фокус на поле', async () => {
    render(<Textarea label="Name" />);
    await userEvent.click(screen.getByText('Name'));
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
  });

  it('пробрасывает ref, onChange и атрибуты; принимает ввод', async () => {
    const ref = createRef<HTMLTextAreaElement>();
    const onChange = vi.fn();
    render(
      <Textarea ref={ref} label="Name" data-testid="f" aria-describedby="h" onChange={onChange} />,
    );
    const field = screen.getByTestId('f');
    expect(ref.current).toBe(field);
    expect(field.getAttribute('aria-describedby')).toBe('h');
    await userEvent.type(field, 'ab');
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('выключенное поле не принимает ввод', async () => {
    const onChange = vi.fn();
    render(<Textarea label="Name" disabled onChange={onChange} />);
    await userEvent.type(screen.getByLabelText('Name'), 'ab');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('высота поля 32 (control-md) и видимый фокус на accent', () => {
    render(<Textarea label="Name" />);
    const cls = screen.getByLabelText('Name').className;
    expect(cls).toContain('control-md');
    expect(cls).toContain('focus-visible:outline-2');
    expect(cls).toContain('outline-accent');
  });
});
