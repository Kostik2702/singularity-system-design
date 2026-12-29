import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { sameValue } from './same-value';

describe('sameValue', () => {
  it('примитивы, в том числе NaN и нули с разным знаком по Object.is', () => {
    expect(sameValue('a', 'a')).toBe(true);
    expect(sameValue(1, 1)).toBe(true);
    expect(sameValue(Number.NaN, Number.NaN)).toBe(true);
    expect(sameValue(null, null)).toBe(true);
    expect(sameValue(undefined, undefined)).toBe(true);
    expect(sameValue(0, -0)).toBe(false);
    expect(sameValue('1', 1)).toBe(false);
    expect(sameValue(null, undefined)).toBe(false);
    expect(sameValue(null, {})).toBe(false);
    expect(sameValue({}, null)).toBe(false);
  });

  it('массивы и простые объекты - по содержимому, на любой глубине', () => {
    const path = (id: string) => ['body', { id }, 'name'];

    expect(sameValue(path('p_1'), path('p_1'))).toBe(true);
    expect(sameValue({ a: [1, { b: 2 }], c: 'x' }, { c: 'x', a: [1, { b: 2 }] })).toBe(true);
    expect(sameValue(path('p_1'), path('p_2'))).toBe(false);
    expect(sameValue([1, 2], [1, 2, 3])).toBe(false);
    expect(sameValue([1, 2, 3], [1, 2])).toBe(false);
    expect(sameValue({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(sameValue({ a: 1, b: 2 }, { a: 1 })).toBe(false);
  });

  it('ключ с undefined не равен отсутствующему ключу; массив не равен объекту', () => {
    expect(sameValue({ a: undefined }, {})).toBe(false);
    expect(sameValue({}, { a: undefined })).toBe(false);
    expect(sameValue({ a: 1, b: undefined }, { a: 1, c: undefined })).toBe(false);
    expect(sameValue([], {})).toBe(false);
    expect(sameValue({}, [])).toBe(false);
  });

  it('функции, экземпляры классов и элементы React - только по ссылке', () => {
    const f = () => 1;

    expect(sameValue({ run: f }, { run: f })).toBe(true);
    expect(sameValue({ run: f }, { run: () => 1 })).toBe(false);
    expect(sameValue(new Date(0), new Date(0))).toBe(false);
    const d = new Date(0);

    expect(sameValue(d, d)).toBe(true);
    expect(sameValue(createElement('b', null, 'x'), createElement('b', null, 'x'))).toBe(false);
    expect(sameValue({ node: createElement('b') }, { node: createElement('b') })).toBe(false);
  });

  it('объект без прототипа равен простому объекту с тем же содержимым', () => {
    const bare = Object.assign(Object.create(null) as Record<string, number>, { a: 1 });

    expect(sameValue(bare, { a: 1 })).toBe(true);
  });
});
