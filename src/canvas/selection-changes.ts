import type { EdgeChange, NodeChange } from '@xyflow/react';
import type { SelectionDeps } from '@/common/types/canvas/selection-changes';

/** Returns `current` itself when nothing changed. */
export function applySelectionChanges(
  current: readonly string[],
  changes: readonly (NodeChange | EdgeChange)[],
): readonly string[] {
  const next = new Set(current);

  for (const change of changes) {
    if (change.type !== 'select') {
      continue;
    }

    if (change.selected) {
      next.add(change.id);
    } else {
      next.delete(change.id);
    }
  }

  const isUnchanged = next.size === current.length && current.every((id) => next.has(id));

  return isUnchanged ? current : [...next];
}

/**
 * A click on an edge deselects the nodes in the same event, and the other way round: React Flow reports each
 * half separately, so each handler writes its own.
 */
export function handleEdgeChanges(changes: readonly EdgeChange[], deps: SelectionDeps): void {
  const selection = deps.getSelection();
  const edges = applySelectionChanges(selection.edges, changes);

  if (edges !== selection.edges) {
    deps.select({ nodes: [...selection.nodes], edges: [...edges] });
  }
}
