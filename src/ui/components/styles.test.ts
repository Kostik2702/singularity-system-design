import { describe, expect, it } from 'vitest';
import { joinClassNames, fieldClass, focusRing, labelledRowClass } from './styles';

describe('styles', () => {
  it('cx joins classes with a space', () => {
    expect(joinClassNames('a', 'b c')).toBe('a b c');
  });

  it('cx skips empty and falsy values', () => {
    const mixed = ['a', undefined, '', false, null, 'b'] as const;
    const onlyEmpty = [undefined, ''] as const;

    expect(joinClassNames(...mixed)).toBe('a b');
    expect(joinClassNames(...onlyEmpty)).toBe('');
  });

  it('cx with a single class returns it without spaces', () => {
    const oneAndAbsent = ['a', undefined] as const;

    expect(joinClassNames(...oneAndAbsent)).toBe('a');
  });

  it('a field carries the focus ring verbatim', () => {
    for (const token of focusRing.split(' ')) {
      expect(fieldClass.split(' ')).toContain(token);
    }
  });

  it('a field at rest takes the input control border colour', () => {
    expect(fieldClass.split(' ')).toContain('border-control');
    expect(fieldClass.split(' ')).not.toContain('border-border');
  });

  it('a row with a label does not set alignment itself', () => {
    expect(labelledRowClass.split(' ')).not.toContain('items-center');
    expect(labelledRowClass.split(' ')).not.toContain('items-start');
  });
});
