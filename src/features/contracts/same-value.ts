/**
 * Compares arrays and plain objects by content without serialising, everything else by reference.
 * A false "differs" costs only an extra render, a false "equal" cannot happen.
 * It stops at the first difference and allocates nothing.
 */
export function isSameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }

  if (!isObject(left) || !isObject(right)) {
    return false;
  }

  if (Array.isArray(left)) {
    return isSameArray(left, right);
  }

  if (Array.isArray(right) || !isPlain(left) || !isPlain(right)) {
    return false;
  }

  return isSameRecord(left as Record<string, unknown>, right as Record<string, unknown>);
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

function isSameArray(left: readonly unknown[], right: object): boolean {
  if (!Array.isArray(right) || left.length !== right.length) {
    return false;
  }

  for (let i = 0; i < left.length; i += 1) {
    if (!isSameValue(left[i], right[i])) {
      return false;
    }
  }

  return true;
}

function isSameRecord(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
  let count = 0;

  for (const key in left) {
    if (!Object.prototype.hasOwnProperty.call(left, key)) {
      continue;
    }

    if (!Object.prototype.hasOwnProperty.call(right, key) || !isSameValue(left[key], right[key])) {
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
