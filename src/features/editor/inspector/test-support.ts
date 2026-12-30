import type { EditorSelection } from '@/common/types/editor/editor-selection';

export function nodeSelection(id: string): EditorSelection {
  return { nodes: [id], edges: [] };
}

export function edgeSelection(id: string): EditorSelection {
  return { nodes: [], edges: [id] };
}
