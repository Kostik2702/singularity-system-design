export interface EditorSelection {
  nodes: string[];
  edges: string[];
}

export interface DeleteTarget {
  nodes: readonly string[];
  edges: readonly string[];
}
