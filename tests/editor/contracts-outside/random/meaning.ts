/** In the lost entry of every file that has an entry written twice: once parsed, the file does not hold it. */
export const TWICE_MARK = 'written twice';

export function isWrittenTwice(content: string): boolean {
  return content.includes(TWICE_MARK);
}

export interface WatchedFile {
  path: string;
  schemaId: string;
  /** The edges of the diagram. */
  edges: ReadonlySet<string>;
}

interface ParsedContracts {
  schemaId?: string;
  edges?: Record<string, unknown[]>;
}

function parsedOrNull(content: string): ParsedContracts | null {
  try {
    return JSON.parse(content.replace(/^\uFEFF/, '')) as ParsedContracts;
  } catch {
    return null;
  }
}

/** The order of keys means nothing, the order of a list does. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sorted);
  }

  if (value === null || typeof value !== 'object') {
    return value;
  }

  const entries = Object.entries(value).sort(([one], [two]) => (one < two ? -1 : 1));

  return Object.fromEntries(entries.map(([key, inner]) => [key, sorted(inner)]));
}

function meaningWith(
  content: string,
  schemaId: string,
  isKept: (id: string, list: unknown[]) => boolean,
): string {
  const parsed = parsedOrNull(content);

  if (parsed === null) {
    return `damaged ${content}`;
  }

  if (parsed.schemaId !== schemaId) {
    return `other ${content}`;
  }

  const kept = Object.entries(parsed.edges ?? {}).filter(([id, list]) => isKept(id, list));

  return JSON.stringify(sorted({ ...parsed, edges: Object.fromEntries(kept) }));
}

/**
 * What the content on the disk says: spaces, the order of keys and empty lists of other edges aside. An entry written
 * twice says more than any window can read.
 */
export function meaningOf(content: string, { schemaId, edges }: WatchedFile): string {
  if (isWrittenTwice(content)) {
    return `twice ${content}`;
  }

  return meaningWith(content, schemaId, (id, list) => edges.has(id) || list.length > 0);
}

/** What of it entered the window: nothing of the edges that are not there. Null: nothing at all. */
export function enteredOf(content: string | null, { schemaId, edges }: WatchedFile): string | null {
  const meaning =
    content === null ? 'damaged' : meaningWith(content, schemaId, (id) => edges.has(id));

  return /^(other|damaged)/.test(meaning) ? null : meaning;
}
