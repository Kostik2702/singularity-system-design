import { Position, type NodeHandle } from '@xyflow/react';
import { edgeWaypoints, nodePosition, type SchemaFile } from '../model';
import {
  HANDLE_SIZE,
  NODE_HEIGHT,
  NODE_WIDTH,
  SELF_LOOP_RADIUS,
  SELF_LOOP_REACH,
  snapToGrid,
} from './metrics';
import { nodeHeight } from './node-look';

/**
 * A point of the sheet: the model's `Position`. The model's index does not export that type, so it is
 * taken from the layout it describes.
 */
export type Point = SchemaFile['layout']['nodes'][string];

const ORIGIN: Point = { x: 0, y: 0 };

/** Where the editor says the node is; a node without a layout entry sits at the origin. */
export function layoutPosition(schema: SchemaFile, id: string): Point {
  return nodePosition(schema, id) ?? ORIGIN;
}

/** The size of the part of the sheet a picture has to hold, in px of the sheet at 100%. */
export interface SheetBounds {
  width: number;
  height: number;
}

/**
 * The box of the nodes, widened evenly around its centre up to the farthest bend of an edge on each
 * axis: the canvas fits the view to the nodes only and centres them, so a bend outside the nodes stays
 * in view only if the area grows symmetrically. A loop has no bends on the sheet, and a layout entry
 * without an edge is not drawn. A sheet without nodes has no bounds: 0 x 0.
 */
export function sheetBounds(schema: SchemaFile): SheetBounds {
  if (schema.nodes.length === 0) return { width: 0, height: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of schema.nodes) {
    const { x, y } = layoutPosition(schema, node.id);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + NODE_WIDTH);
    maxY = Math.max(maxY, y + nodeHeight(node.type));
  }
  const centreX = (minX + maxX) / 2;
  const centreY = (minY + maxY) / 2;
  let reachX = 0;
  let reachY = 0;
  for (const edge of schema.edges) {
    if (edge.from.node === edge.to.node) continue;
    for (const { x, y } of edgeWaypoints(schema, edge.id)) {
      reachX = Math.max(reachX, Math.abs(x - centreX));
      reachY = Math.max(reachY, Math.abs(y - centreY));
    }
  }
  return { width: Math.max(maxX - minX, 2 * reachX), height: Math.max(maxY - minY, 2 * reachY) };
}

/**
 * The top-left corner a node of this type gets when it is centred on `center` (a note is taller than
 * the other nodes), snapped to the grid. The corner is snapped, not the centre, so that the errors
 * of the two do not add up.
 */
export function nodeCornerAt(center: Point, typeKey: string): Point {
  return {
    x: snapToGrid(center.x - NODE_WIDTH / 2),
    y: snapToGrid(center.y - nodeHeight(typeKey) / 2),
  };
}

/** Positions of nodes that are being dragged right now: none. The one empty map every converter and the sheet start from. */
export const NO_DRAG: ReadonlyMap<string, Point> = new Map();

const HALF = HANDLE_SIZE / 2;

/**
 * Where the four connection points of a node sit, in the node's own coordinates: centred on the
 * middle of each side. The node has a fixed size, so React Flow is told instead of measuring, and
 * an edge is drawn from the first frame (and in jsdom, which cannot measure).
 */
export const NODE_HANDLES: NodeHandle[] = [
  { id: Position.Top, position: Position.Top, x: NODE_WIDTH / 2 - HALF, y: -HALF },
  { id: Position.Right, position: Position.Right, x: NODE_WIDTH - HALF, y: NODE_HEIGHT / 2 - HALF },
  {
    id: Position.Bottom,
    position: Position.Bottom,
    x: NODE_WIDTH / 2 - HALF,
    y: NODE_HEIGHT - HALF,
  },
  { id: Position.Left, position: Position.Left, x: -HALF, y: NODE_HEIGHT / 2 - HALF },
].map((handle) => ({ ...handle, type: 'source', width: HANDLE_SIZE, height: HANDLE_SIZE }));

/**
 * Which sides of the two nodes the line runs between. The file has no ports, so the side is not
 * stored: it is the pair of facing sides along the axis on which the nodes are further apart
 * (compared by the gap between them, not by the distance between their corners).
 */
export function nearestSides(from: Point, to: Point): { source: Position; target: Position } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) - NODE_WIDTH >= Math.abs(dy) - NODE_HEIGHT) {
    return dx >= 0
      ? { source: Position.Right, target: Position.Left }
      : { source: Position.Left, target: Position.Right };
  }
  return dy >= 0
    ? { source: Position.Bottom, target: Position.Top }
    : { source: Position.Top, target: Position.Bottom };
}

/** The line of an edge from a node to itself, and the middle of its upper stretch, where the name goes. */
export interface SelfLoopGeometry {
  path: string;
  labelX: number;
  labelY: number;
}

/**
 * The loop of a node on itself: it leaves the node at `start` (the middle of the right side), runs
 * `SELF_LOOP_REACH` out to the right, up and `SELF_LOOP_REACH` above the node, back to the left over
 * `end` (the middle of the top side) and comes down into it. The corners are rounded.
 */
export function selfLoopGeometry(start: Point, end: Point): SelfLoopGeometry {
  const r = SELF_LOOP_RADIUS;
  const right = start.x + SELF_LOOP_REACH;
  const top = Math.min(start.y, end.y) - SELF_LOOP_REACH;
  const path = [
    `M ${start.x} ${start.y}`,
    `L ${right - r} ${start.y}`,
    `Q ${right} ${start.y} ${right} ${start.y - r}`,
    `L ${right} ${top + r}`,
    `Q ${right} ${top} ${right - r} ${top}`,
    `L ${end.x + r} ${top}`,
    `Q ${end.x} ${top} ${end.x} ${top + r}`,
    `L ${end.x} ${end.y}`,
  ].join(' ');
  return { path, labelX: (right + end.x) / 2, labelY: top };
}
