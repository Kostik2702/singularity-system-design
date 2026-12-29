import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';

/** The same reference when there is nothing to drop, so a caller can tell by identity. */
export function dropOrphans(doc: ContractsFile, known: ReadonlySet<string>): ContractsFile {
  const kept = Object.entries(doc.edges).filter(([id]) => known.has(id));

  if (kept.length === Object.keys(doc.edges).length) {
    return doc;
  }

  return { ...doc, edges: Object.fromEntries(kept) };
}

/** Whether a write of the document would erase contracts of an edge that is not in `known`. */
export function holdsOrphans(doc: ContractsFile, known: ReadonlySet<string>): boolean {
  return Object.entries(doc.edges).some(([id, list]) => list.length > 0 && !known.has(id));
}
