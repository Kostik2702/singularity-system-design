import type { Patch } from 'immer';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { HistoryScope } from '@/common/types/editor/history';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { isContractCommand, isLinkedCommand } from './commands';

/** The paths of the contracts patches are `['edges', edgeId, …]`. */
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
 * A linked command is a reversal when it changed the contracts too, and a step of the schema alone
 * when its edge has no records in the document.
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
 * Whether the contracts view of any of these edges may undo the step. A reversal never is: it is
 * undone in the schema view only.
 */
export function isInScope(scope: HistoryScope | null, edgeIds: readonly string[]): boolean {
  return (
    scope !== null &&
    scope.kind === DOC_PART.contracts &&
    scope.edges.some((id) => edgeIds.includes(id))
  );
}
