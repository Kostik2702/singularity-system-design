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
  for (const edge of draft.edges) {
    if (only !== null && !only.has(edge.id)) continue;
    const n = contractsOf(contracts, edge.id).length;
    if (n === 0) {
      if ('contractCount' in edge) delete edge.contractCount;
    } else if (edge.contractCount !== n) {
      edge.contractCount = n;
    }
  }
}
