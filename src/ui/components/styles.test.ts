import { describe, expect, it } from 'vitest';
import { cx, fieldClass, focusRing, labelledRowClass } from './styles';

describe('styles', () => {
  it('cx склеивает классы через пробел', () => {
    expect(cx('a', 'b c')).toBe('a b c');
  });

  it('cx пропускает пустые и ложные значения', () => {
    expect(cx('a', undefined, '', false, null, 'b')).toBe('a b');
    expect(cx(undefined, '')).toBe('');
  });

  it('cx с одним классом возвращает его без пробелов', () => {
    expect(cx('a', undefined)).toBe('a');
  });

  it('поле несёт кольцо фокуса слово в слово', () => {
    for (const token of focusRing.split(' ')) {
      expect(fieldClass.split(' ')).toContain(token);
    }
  });

  it('поле в покое берёт рамку цвета элементов ввода', () => {
    expect(fieldClass.split(' ')).toContain('border-control');
    expect(fieldClass.split(' ')).not.toContain('border-border');
  });

  it('строка с подписью не задаёт выравнивание сама', () => {
    expect(labelledRowClass.split(' ')).not.toContain('items-center');
    expect(labelledRowClass.split(' ')).not.toContain('items-start');
  });
});
