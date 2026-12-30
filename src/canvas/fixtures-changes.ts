import type { EdgeChange, NodeChange } from '@xyflow/react';
import type { Point } from '@/common/types/canvas/point';

export function nodeSelected(id: string): NodeChange {
  return { id, type: 'select', selected: true };
}

export function nodeDeselected(id: string): NodeChange {
  return { id, type: 'select', selected: false };
}

export function nodeDragging(id: string, at: Point): NodeChange {
  return { id, type: 'position', position: at, dragging: true };
}

/** The settled batch: the end of a drag, or an arrow key, which sends no stream before it. */
export function nodeReleased(id: string, at: Point): NodeChange {
  return { id, type: 'position', position: at, dragging: false };
}

export function edgeSelected(id: string): EdgeChange {
  return { id, type: 'select', selected: true };
}

export function edgeDeselected(id: string): EdgeChange {
  return { id, type: 'select', selected: false };
}
