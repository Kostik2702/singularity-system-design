import { isDraft, original } from 'immer';
import type { SchemaFile } from '../schema/format';
import { contractsOf, type ContractsFile } from './file';

/**
 * Recipe body over the draft of the schema: the index of an edge becomes the length of its list in the contracts
 * document; an edge without contracts has no index key at all. `edgeIds` absent means every edge. A value that
 * already equals the document is not written, so a reconciliation of a consistent pair makes no patch.
 */
export function syncContractCounts(
  draft: SchemaFile,
  contracts: ContractsFile,
  edgeIds?: readonly string[],
): void {
  const only = edgeIds === undefined ? null : new Set(edgeIds);
  // A listed edge is looked up in the array the recipe started from: reading an id through the draft makes a
  // proxy for every edge of the schema, and one edited contract needs one. The recipe starts on a fresh draft.
  const edges = draft.edges;
  const ids = only !== null && isDraft(edges) ? (original(edges) ?? edges) : edges;
  for (let i = 0; i < edges.length; i += 1) {
    if (only !== null && !only.has(ids[i]!.id)) continue;
    const edge = edges[i]!;
    const n = contractsOf(contracts, edge.id).length;
    if (n === 0) {
      if ('contractCount' in edge) delete edge.contractCount;
    } else if (edge.contractCount !== n) {
      edge.contractCount = n;
    }
  }
}
