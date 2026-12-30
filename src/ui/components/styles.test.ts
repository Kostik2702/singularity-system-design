import { describe, expect, it } from 'vitest';
import { joinClassNames, fieldClass, focusRing, labelledRowClass } from './styles';

describe('styles', () => {
  it('cx склеивает классы через пробел', () => {
    expect(joinClassNames('a', 'b c')).toBe('a b c');
  });

  it('cx пропускает пустые и ложные значения', () => {
    const mixed = ['a', undefined, '', false, null, 'b'] as const;
    const onlyEmpty = [undefined, ''] as const;

    expect(joinClassNames(...mixed)).toBe('a b');
    expect(joinClassNames(...onlyEmpty)).toBe('');
  });

  it('cx с одним классом возвращает его без пробелов', () => {
    const oneAndAbsent = ['a', undefined] as const;

    expect(joinClassNames(...oneAndAbsent)).toBe('a');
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
