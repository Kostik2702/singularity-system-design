// @vitest-environment node
// Reading and marking the files of a random run.
import { toJsonText } from '@tests/storage/stale-project/support';
import type { RawEntry } from '@tests/storage/stale-project/support';

export function last<Item>(all: readonly Item[]): Item | undefined {
  return all[all.length - 1];
}

export function json<Value>(content: string | null | undefined): Value | null {
  try {
    return JSON.parse(content ?? '') as Value;
  } catch {
    return null;
  }
}

/** The value whatever the order of its keys. */
export function flat(value: unknown): string {
  return JSON.stringify(value, (key, item: unknown) => {
    if (key === LYING) {
      return undefined;
    }

    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return item;
    }

    return Object.fromEntries(
      Object.entries(item).sort(([leftKey], [rightKey]) => (leftKey < rightKey ? -1 : 1)),
    );
  });
}

/** Contracts of an edge that no sheet of X has; the window never shows them, so `flat` passes them over */
const LYING = 'e_9';

export function hasLying(content: string | null | undefined): boolean {
  return (json<{ edges?: Record<string, unknown[]> }>(content)?.edges?.[LYING]?.length ?? 0) > 0;
}

export function withLying(content: string, mark: string): string {
  const doc = JSON.parse(content) as { edges: Record<string, unknown[]> };

  doc.edges[LYING] = [{ id: 'c_9', form: 'http', method: 'GET', path: `/${mark}` }];

  return toJsonText(doc);
}

export function entriesIn(content: string | null) {
  return json<{ schemas: RawEntry[] }>(content)?.schemas ?? [];
}
