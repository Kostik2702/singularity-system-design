/**
 * Равенство данных по содержимому без сериализации: массивы и простые объекты сравниваются поэлементно, всё остальное
 * (функции, элементы React, экземпляры классов) - по ссылке. Ложный «не равны» стоит лишней отрисовки, ложный
 * «равны» невозможен: сравнение останавливается на первом отличии и ничего не выделяет в памяти.
 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }

  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }

  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) {
      return false;
    }

    for (let i = 0; i < a.length; i += 1) {
      if (!sameValue(a[i], b[i])) {
        return false;
      }
    }

    return true;
  }

  if (Array.isArray(b) || !isPlain(a) || !isPlain(b)) {
    return false;
  }

  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  let count = 0;

  for (const key in left) {
    if (!Object.prototype.hasOwnProperty.call(left, key)) {
      continue;
    }

    if (!Object.prototype.hasOwnProperty.call(right, key) || !sameValue(left[key], right[key])) {
      return false;
    }

    count += 1;
  }

  for (const key in right) {
    if (Object.prototype.hasOwnProperty.call(right, key)) {
      count -= 1;
    }
  }

  return count === 0;
}

function isPlain(value: object): boolean {
  const proto = Object.getPrototypeOf(value) as unknown;

  return (proto === Object.prototype || proto === null) && !('$$typeof' in value);
}
