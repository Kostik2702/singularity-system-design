import { createCommandRunner, type EditorCommand, type EditorSelection } from '../editor';
import { nodePosition, type SchemaFile } from '../model';
import { getNodeType, isNodeTypeKey } from '../model/registry';
import type { CommandDeps } from './command-deps';
import { nodeCornerAt, type Point } from './geometry';
import { NODE_WIDTH, SNAP_STEP } from './metrics';
import { nodeHeight } from './node-look';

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

/** A node that stands on the sheet: its type (the height depends on it) and its top-left corner. */
export interface PlacedNode {
  typeKey: string;
  position: Point;
}

/** The nodes of the schema that have a place on the sheet. */
export function placedNodes(schema: SchemaFile): PlacedNode[] {
  return schema.nodes.flatMap((node) => {
    const position = nodePosition(schema, node.id);
    return position === undefined ? [] : [{ typeKey: node.type, position }];
  });
}

const MAX_STEPS = 32;

const overlaps = (corner: Point, typeKey: string, other: PlacedNode) =>
  corner.x < other.position.x + NODE_WIDTH &&
  corner.x + NODE_WIDTH > other.position.x &&
  corner.y < other.position.y + nodeHeight(other.typeKey) &&
  corner.y + nodeHeight(typeKey) > other.position.y;

/**
 * The corner for a new node of this type: `start` when the node there would touch none of `nodes`,
 * else the first of the places moved down and to the right by `2 * SNAP_STEP` at a time that does not.
 * `at` gives the corner for a shift of the pointer (default: the start moved by the shift), so the
 * caller may keep every try inside the view and off the stamp. When none of the tries is free
 * (a corner that cannot move on), the first place no node stands on exactly is taken, else the last one.
 */
export function freeCorner(
  start: Point,
  typeKey: string,
  nodes: readonly PlacedNode[],
  at: (shift: number) => Point = (shift) => ({ x: start.x + shift, y: start.y + shift }),
): Point {
  const covers = (corner: Point) => nodes.some((n) => overlaps(corner, typeKey, n));
  let corner = start;
  for (let step = 1; step <= MAX_STEPS && covers(corner); step++) corner = at(2 * SNAP_STEP * step);
  if (!covers(corner)) return corner;
  // no free place in the view (a tight view clamps every try onto nodes): at least not the very corner
  // of a node, so that repeated adds do not stack
  const taken = (c: Point) => nodes.some((n) => n.position.x === c.x && n.position.y === c.y);
  corner = start;
  for (let step = 1; step <= MAX_STEPS && taken(corner); step++) corner = at(2 * SNAP_STEP * step);
  return corner;
}

export interface DropDeps extends CommandDeps {
  getSchema: () => SchemaFile;
  /** Selects the node that was added. */
  select: (selection: EditorSelection) => void;
  /** Screen (client) coordinates -> canvas coordinates, accounting for pan and zoom. */
  toFlowPosition: (screen: Point) => Point;
  newId: () => string;
  /** The corner of a node of this type centred on a point of the canvas; defaults to `nodeCornerAt`. */
  cornerAt?: (center: Point, typeKey: string) => Point;
}

/**
 * A palette drop creates one node centred on the drop point (canvas coordinates) and selects it; its
 * corner is snapped to the grid, `cornerAt` may move it off a place where the node would not be seen,
 * and it is moved on diagonally while it would cover another node.
 */
export function handleDrop(event: DragEventLike, deps: DropDeps): void {
  event.preventDefault();
  const key = event.dataTransfer?.getData(NODE_TYPE_MIME) ?? '';
  if (!isNodeTypeKey(key)) return;
  const point = deps.toFlowPosition({ x: event.clientX, y: event.clientY });
  const cornerAt = deps.cornerAt ?? nodeCornerAt;
  const corner = freeCorner(cornerAt(point, key), key, placedNodes(deps.getSchema()), (shift) =>
    cornerAt({ x: point.x + shift, y: point.y + shift }, key),
  );
  const id = deps.newId();
  const added = createCommandRunner(
    deps.dispatch,
    deps.onRejected,
  )(newNodeCommand(id, key, corner));
  if (added) deps.select({ nodes: [id], edges: [] });
}
