/**
 * Whether a text of `pairCount` key-value pairs wrote a key twice in one object: `JSON.parse` keeps each key once, so
 * `parsed`, its very answer to that text, has fewer keys. Iterative: nesting depth and width are not ours to limit.
 */
export function hasMorePairsThanKeys(pairCount: number, parsed: unknown): boolean {
  const pending: unknown[] = [parsed];
  let keyCount = 0;

  // The list grows while it is walked
  for (const value of pending) {
    if (typeof value !== 'object' || value === null) {
      continue;
    }

    const children: unknown[] = Object.values(value);

    if (!Array.isArray(value)) {
      keyCount += children.length;
    }

    for (const child of children) {
      if (typeof child === 'object') {
        pending.push(child);
      }
    }
  }

  return pairCount > keyCount;
}
