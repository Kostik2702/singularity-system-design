import type { EdgeChange, NodeChange } from '@xyflow/react';
import type { EditorSelection } from '../common/types/editor/editor-selection';

/** Applies select / deselect changes to the selected ids (of nodes or of edges); returns `current` itself when nothing changed. */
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

  const same = next.size === current.length && current.every((id) => next.has(id));

  return same ? current : [...next];
}

export interface SelectionDeps {
  /** Must return the selection as it is now: a click reports its node and edge changes one after the other. */
  getSelection: () => EditorSelection;
  select: (selection: EditorSelection) => void;
}

/**
 * Select / deselect of edges goes into the editor selection, the nodes stay as they are. A plain
 * click on an edge deselects the nodes in the same event, and a plain click on a node deselects the
 * edges: React Flow reports each half separately, `handleNodeChanges` and this one write their own.
 */
export function handleEdgeChanges(changes: readonly EdgeChange[], deps: SelectionDeps): void {
  const selection = deps.getSelection();
  const edges = applySelectionChanges(selection.edges, changes);

  if (edges !== selection.edges) {
    deps.select({ nodes: [...selection.nodes], edges: [...edges] });
  }
}
