import type { Patch } from 'immer';
import type { EditorCommand } from '../../common/types/editor/editor-command';
import type { HistoryScope } from '../../common/types/editor/history';
import { DOC_PART } from '../../common/constants/model/doc-part';
import { isContractCommand, isLinkedCommand } from './commands';

/** The edges whose records the patches of the contracts document touch: its paths are `['edges', edgeId, …]`. */
export function editedEdges(patches: readonly Patch[]): string[] {
  const edges = new Set<string>();

  for (const { path } of patches) {
    const [root, edgeId] = path;

    if (root === 'edges' && typeof edgeId === 'string') {
      edges.add(edgeId);
    }
  }

  return [...edges];
}

/**
 * The scope of a step: the edges of the contracts patches for a contract command, the schema otherwise. A linked
 * command is a reversal when it changed the contracts too, and a step of the schema alone when the edge has no
 * records in the document (the edge it names is the only one a reversal touches).
 */
export function scopeOf(command: EditorCommand, contractsRedo: readonly Patch[]): HistoryScope {
  if (isContractCommand(command)) {
    return { kind: DOC_PART.contracts, edges: editedEdges(contractsRedo) };
  }

  if (isLinkedCommand(command) && contractsRedo.length > 0) {
    return { kind: DOC_PART.reversal, edges: [command.id] };
  }

  return { kind: DOC_PART.schema };
}

/**
 * FR-84: the step may be undone in the contracts view of these edges (any one of them for a chain). A reversal
 * never is, for any edge: it is undone in the schema view only (Q3).
 */
export function scopeIn(scope: HistoryScope | null, edgeIds: readonly string[]): boolean {
  return (
    scope !== null &&
    scope.kind === DOC_PART.contracts &&
    scope.edges.some((id) => edgeIds.includes(id))
  );
}
