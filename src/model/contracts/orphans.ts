import type { ContractsFile } from './file';

/**
 * The document without the records of edges that are not in `known` (3.2.7). The same reference when there are
 * no such records, so a caller can tell "nothing to drop" by identity. Other keys keep their place.
 */
export function dropOrphans(doc: ContractsFile, known: ReadonlySet<string>): ContractsFile {
  const kept = Object.entries(doc.edges).filter(([id]) => known.has(id));
  if (kept.length === Object.keys(doc.edges).length) return doc;
  return { ...doc, edges: Object.fromEntries(kept) };
}
