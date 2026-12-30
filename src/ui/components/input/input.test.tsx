import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusRing } from '@/ui/components/styles';
import { isComposingKey } from './index';
import { Input } from './input';

afterEach(cleanup);

describe('Input', () => {
  it('подпись связана с полем: поиск по подписи находит настоящий input', () => {
    render(<Input label="Name" />);
    const field = screen.getByLabelText('Name');

    expect(field.tagName).toBe('INPUT');
    const label = screen.getByText('Name');

    expect(label.tagName).toBe('LABEL');
    expect(label.getAttribute('for')).toBe(field.id);
  });

  it('два поля получают разные id, явный id уважается', () => {
    render(
      <>
        <Input label="A" />
        <Input label="B" />
        <Input label="C" id="custom" />
      </>,
    );
    expect(screen.getByLabelText('A').id).not.toBe(screen.getByLabelText('B').id);
    expect(screen.getByLabelText('C').id).toBe('custom');
  });

  it('фокус переходит клавишей Tab; выключенное поле пропускается', async () => {
    render(
      <>
        <Input label="Off" disabled />
        <Input label="On" />
      </>,
    );
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByLabelText('On'));
  });

  it('клик по подписи переводит фокус на поле', async () => {
    render(<Input label="Name" />);
    await userEvent.click(screen.getByText('Name'));
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
  });

  it('пробрасывает ref, onChange и атрибуты; принимает ввод', async () => {
    const ref = createRef<HTMLInputElement>();
    const onChange = vi.fn();

    render(
      <Input ref={ref} label="Name" data-testid="f" aria-describedby="h" onChange={onChange} />,
    );
    const field = screen.getByTestId('f');

    expect(ref.current).toBe(field);
    expect(field.getAttribute('aria-describedby')).toBe('h');
    await userEvent.type(field, 'ab');
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('выключенное поле не принимает ввод', async () => {
    const onChange = vi.fn();

    render(<Input label="Name" disabled onChange={onChange} />);
    await userEvent.type(screen.getByLabelText('Name'), 'ab');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('высота поля 32 (control-md): jsdom не считает вёрстку, размер закреплён именем токена', () => {
    render(<Input label="Name" />);
    expect(screen.getByLabelText('Name').className).toContain('control-md');
  });

  it('сфокусированное клавишей поле в :focus-visible и несёт общее кольцо focusRing', async () => {
    render(<Input label="Name" />);
    await userEvent.tab();
    const element = screen.getByLabelText('Name');

    expect(document.activeElement).toBe(element);
    expect(element.matches(':focus-visible')).toBe(true);

    for (const token of focusRing.split(' ')) {
      expect(element.classList.contains(token), token).toBe(true);
    }
  });

  it('hideLabel: поле находится по подписи, подпись остаётся label и скрыта (sr-only)', () => {
    render(<Input label="Имя поля" isLabelHidden />);
    const field = screen.getByLabelText('Имя поля');

    expect(field.tagName).toBe('INPUT');
    const label = screen.getByText('Имя поля');

    expect(label.tagName).toBe('LABEL');
    expect(label.className).toContain('sr-only');
    expect(label.className).not.toContain('text-muted');
  });

  it('без hideLabel подпись видима: нет sr-only', () => {
    render(<Input label="Имя поля" />);
    expect(screen.getByText('Имя поля').className).not.toContain('sr-only');
  });
});

describe('isComposingKey', () => {
  const answer = (init: KeyboardEventInit) => {
    const seen: boolean[] = [];

    render(<Input label="Name" onKeyDown={(event) => seen.push(isComposingKey(event))} />);
    fireEvent.keyDown(screen.getByLabelText('Name'), init);

    return seen;
  };

  it('isComposing без keyCode 229: нажатие принадлежит составному вводу', () => {
    expect(answer({ key: 'Enter', isComposing: true })).toEqual([true]);
  });

  it('keyCode 229 без isComposing: нажатие принадлежит составному вводу', () => {
    expect(answer({ key: 'Enter', keyCode: 229 })).toEqual([true]);
  });

  it('обычный Enter составному вводу не принадлежит', () => {
    expect(answer({ key: 'Enter', keyCode: 13 })).toEqual([false]);
  });
});
