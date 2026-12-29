/** The ids of the selected nodes and edges. */
export interface EditorSelection {
  nodes: string[];
  edges: string[];
}

/** What a delete acts on: the ids that are selected. */
export interface DeleteTarget {
  nodes: readonly string[];
  edges: readonly string[];
}
