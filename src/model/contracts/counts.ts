import { current, isDraft } from 'immer';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { SchemaEdge, SchemaFile } from '../../common/types/model/schema/schema';
import { contractsOf } from './file';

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
  const edges = edgeIds === undefined ? draft.edges : listedEdges(draft.edges, new Set(edgeIds));

  for (const edge of edges) {
    const count = contractsOf(contracts, edge.id).length;

    if (count === 0) {
      if ('contractCount' in edge) {
        delete edge.contractCount;
      }
    } else if (edge.contractCount !== count) {
      edge.contractCount = count;
    }
  }
}

// A listed edge is looked up in a snapshot of the array: reading an id through the draft makes a proxy for every
// edge of the schema, and one edited contract needs one. `current` of an untouched draft is its base (no copy);
// after the recipe changed the list (insert, delete, reorder) it is the list as it stands, so indexes agree.
function listedEdges(edges: SchemaEdge[], ids: ReadonlySet<string>): SchemaEdge[] {
  const snapshot = isDraft(edges) ? current(edges) : edges;
  const listed: SchemaEdge[] = [];

  for (const [i, edge] of snapshot.entries()) {
    if (ids.has(edge.id)) {
      listed.push(requireEdge(edges, i));
    }
  }

  return listed;
}

function requireEdge(edges: readonly SchemaEdge[], index: number): SchemaEdge {
  const edge = edges[index];

  if (edge === undefined) {
    throw new Error(`No edge at index ${index} of the schema`);
  }

  return edge;
}
