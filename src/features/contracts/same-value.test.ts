import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { isSameValue } from './same-value';

describe('sameValue', () => {
  it('примитивы, в том числе NaN и нули с разным знаком по Object.is', () => {
    const pairs: [unknown, unknown, boolean][] = [
      ['a', 'a', true],
      [1, 1, true],
      [Number.NaN, Number.NaN, true],
      [null, null, true],
      [undefined, undefined, true],
      [0, -0, false],
      ['1', 1, false],
      [null, undefined, false],
      [null, {}, false],
      [{}, null, false],
    ];

    const answers = pairs.map(([left, right]) => [left, right, isSameValue(left, right)]);

    expect(answers).toEqual(pairs);
  });

  it('массивы и простые объекты - по содержимому, на любой глубине', () => {
    const path = (id: string) => ['body', { id }, 'name'];

    expect(isSameValue(path('p_1'), path('p_1'))).toBe(true);
    expect(isSameValue({ a: [1, { b: 2 }], c: 'x' }, { c: 'x', a: [1, { b: 2 }] })).toBe(true);
    expect(isSameValue(path('p_1'), path('p_2'))).toBe(false);
    expect(isSameValue([1, 2], [1, 2, 3])).toBe(false);
    expect(isSameValue([1, 2, 3], [1, 2])).toBe(false);
    expect(isSameValue({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(isSameValue({ a: 1, b: 2 }, { a: 1 })).toBe(false);
  });

  it('ключ с undefined не равен отсутствующему ключу; массив не равен объекту', () => {
    expect(isSameValue({ a: undefined }, {})).toBe(false);
    expect(isSameValue({}, { a: undefined })).toBe(false);
    expect(isSameValue({ a: 1, b: undefined }, { a: 1, c: undefined })).toBe(false);
    expect(isSameValue([], {})).toBe(false);
    expect(isSameValue({}, [])).toBe(false);
  });

  it('функции, экземпляры классов и элементы React - только по ссылке', () => {
    const field = () => 1;

    expect(isSameValue({ run: field }, { run: field })).toBe(true);
    expect(isSameValue({ run: field }, { run: () => 1 })).toBe(false);
    expect(isSameValue(new Date(0), new Date(0))).toBe(false);
    const date = new Date(0);

    expect(isSameValue(date, date)).toBe(true);
    expect(isSameValue(createElement('b', null, 'x'), createElement('b', null, 'x'))).toBe(false);
    expect(isSameValue({ node: createElement('b') }, { node: createElement('b') })).toBe(false);
  });

  it('объект без прототипа равен простому объекту с тем же содержимым', () => {
    const bare = Object.assign(Object.create(null) as Record<string, number>, { a: 1 });

    expect(isSameValue(bare, { a: 1 })).toBe(true);
  });
});
