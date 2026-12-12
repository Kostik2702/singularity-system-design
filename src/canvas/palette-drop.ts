import { createCommandRunner, type EditorCommand } from '../editor';
import { getNodeType, isNodeTypeKey } from '../model/registry';
import type { CommandDeps } from './command-deps';
import { nodeCornerAt, type Point } from './geometry';

/** Drag-and-drop data type of the palette; the value is a node type key. */
export const NODE_TYPE_MIME = 'application/x-ssd-node-type';

/** The part of a drag event the drop logic reads; React's DragEvent fits it. */
export interface DragEventLike {
  dataTransfer: Pick<DataTransfer, 'getData' | 'types'> | null;
  clientX: number;
  clientY: number;
  preventDefault: () => void;
}

/** True while a palette drag is over the canvas; other drags are not accepted. */
export function acceptsNodeDrag(event: Pick<DragEventLike, 'dataTransfer'>): boolean {
  return event.dataTransfer?.types.includes(NODE_TYPE_MIME) ?? false;
}

/** The command that adds a node of this type at `corner` (the top-left corner, as the layout stores it), named by its type. */
export function newNodeCommand(id: string, typeKey: string, corner: Point): EditorCommand {
  return {
    type: 'addNode',
    args: { id, type: typeKey, name: getNodeType(typeKey).label, position: corner },
  };
}

export interface DropDeps extends CommandDeps {
  /** Screen (client) coordinates -> canvas coordinates, accounting for pan and zoom. */
  toFlowPosition: (screen: Point) => Point;
  newId: () => string;
  /** The corner of a node of this type centred on a point of the canvas; defaults to `nodeCornerAt`. */
  cornerAt?: (center: Point, typeKey: string) => Point;
}

/**
 * A palette drop creates one node centred on the drop point (canvas coordinates); its corner is snapped
 * to the grid, and `cornerAt` may move it off a place where the node would not be seen.
 */
export function handleDrop(event: DragEventLike, deps: DropDeps): void {
  event.preventDefault();
  const key = event.dataTransfer?.getData(NODE_TYPE_MIME) ?? '';
  if (!isNodeTypeKey(key)) return;
  const point = deps.toFlowPosition({ x: event.clientX, y: event.clientY });
  createCommandRunner(
    deps.dispatch,
    deps.onRejected,
  )(newNodeCommand(deps.newId(), key, (deps.cornerAt ?? nodeCornerAt)(point, key)));
}
