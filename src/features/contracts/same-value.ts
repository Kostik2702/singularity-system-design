/**
 * Равенство данных по содержимому без сериализации: массивы и простые объекты сравниваются поэлементно, всё остальное
 * (функции, элементы React, экземпляры классов) - по ссылке. Ложный «не равны» стоит лишней отрисовки, ложный
 * «равны» невозможен: сравнение останавливается на первом отличии и ничего не выделяет в памяти.
 */
export function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }

  if (!isObject(left) || !isObject(right)) {
    return false;
  }

  if (Array.isArray(left)) {
    return sameArray(left, right);
  }

  if (Array.isArray(right) || !isPlain(left) || !isPlain(right)) {
    return false;
  }

  return sameRecord(left as Record<string, unknown>, right as Record<string, unknown>);
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

function sameArray(left: readonly unknown[], right: object): boolean {
  if (!Array.isArray(right) || left.length !== right.length) {
    return false;
  }

  for (let i = 0; i < left.length; i += 1) {
    if (!sameValue(left[i], right[i])) {
      return false;
    }
  }

  return true;
}

function sameRecord(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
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
