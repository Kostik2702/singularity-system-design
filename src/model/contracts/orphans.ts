import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';

/**
 * The document without the records of edges that are not in `known` (3.2.7). The same reference when there are
 * no such records, so a caller can tell "nothing to drop" by identity. Other keys keep their place.
 */
export function dropOrphans(doc: ContractsFile, known: ReadonlySet<string>): ContractsFile {
  const kept = Object.entries(doc.edges).filter(([id]) => known.has(id));

  if (kept.length === Object.keys(doc.edges).length) {
    return doc;
  }

  return { ...doc, edges: Object.fromEntries(kept) };
}

/** Whether the document has contracts of an edge that is not in `known`: what a write of it would erase. */
export function holdsOrphans(doc: ContractsFile, known: ReadonlySet<string>): boolean {
  return Object.entries(doc.edges).some(([id, list]) => list.length > 0 && !known.has(id));
}
