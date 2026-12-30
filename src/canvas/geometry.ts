import { Position, type NodeHandle } from '@xyflow/react';
import type { PathAnchor } from '@/common/types/canvas/edge-path/edge-path';
import type { SheetBounds, SelfLoopGeometry, FacingSides } from '@/common/types/canvas/geometry';
import type { Point } from '@/common/types/canvas/point';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { edgeWaypoints, nodePosition } from '@/model';
import {
  HANDLE_SIZE,
  NODE_HEIGHT,
  NODE_WIDTH,
  SELF_LOOP_RADIUS,
  SELF_LOOP_REACH,
  snapToGrid,
} from './metrics';
import { orthogonalPath } from './edge-path/edge-path';
import { nodeHeight } from './node/node-look';

const ORIGIN: Point = { x: 0, y: 0 };

/** A node without a layout entry sits at the origin. */
export function layoutPosition(schema: SchemaFile, id: string): Point {
  return nodePosition(schema, id) ?? ORIGIN;
}

/**
 * The canvas fits the view to the nodes and centres them, so the box grows evenly round its centre to reach
 * the lines with bends. See docs/code/canvas-lines.md.
 */
export function sheetBounds(schema: SchemaFile): SheetBounds {
  if (schema.nodes.length === 0) {
    return { width: 0, height: 0 };
  }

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
    if (edge.from.node === edge.to.node) {
      continue;
    }

    const bends = edgeWaypoints(schema, edge.id);

    if (bends.length === 0) {
      continue;
    }

    const from = layoutPosition(schema, edge.from.node);
    const to = layoutPosition(schema, edge.to.node);
    const sides = nearestSides(from, to);
    const ends = {
      source: handleAnchor(from, sides.source),
      target: handleAnchor(to, sides.target),
    };
    const line = orthogonalPath(ends, bends).points;

    // The two ends are on the nodes
    for (const { x, y } of [...bends, ...line.slice(1, -1)]) {
      reachX = Math.max(reachX, Math.abs(x - centreX));
      reachY = Math.max(reachY, Math.abs(y - centreY));
    }
  }

  return { width: Math.max(maxX - minX, 2 * reachX), height: Math.max(maxY - minY, 2 * reachY) };
}

/** The corner is snapped, not the centre, so that the errors of the two do not add up. */
export function nodeCornerAt(center: Point, typeKey: string): Point {
  return {
    x: snapToGrid(center.x - NODE_WIDTH / 2),
    y: snapToGrid(center.y - nodeHeight(typeKey) / 2),
  };
}

/** The one empty map every converter and the sheet start from. */
export const NO_DRAG: ReadonlyMap<string, Point> = new Map();

const HALF = HANDLE_SIZE / 2;

/** React Flow is told instead of measuring: an edge is drawn from the first frame, and in jsdom. */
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

/** The point React Flow gives the edge it draws, for code that has no React Flow (`sheetBounds`). */
export function handleAnchor(corner: Point, side: Position): PathAnchor {
  switch (side) {
    case Position.Right:
      return { x: corner.x + NODE_WIDTH + HALF, y: corner.y + NODE_HEIGHT / 2, side };
    case Position.Left:
      return { x: corner.x - HALF, y: corner.y + NODE_HEIGHT / 2, side };
    case Position.Top:
      return { x: corner.x + NODE_WIDTH / 2, y: corner.y - HALF, side };
    case Position.Bottom:
      return { x: corner.x + NODE_WIDTH / 2, y: corner.y + NODE_HEIGHT + HALF, side };
  }
}

/** The file has no ports: the sides face each other along the axis with the wider gap between the nodes. */
export function nearestSides(from: Point, to: Point): FacingSides {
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

/** Out of the right side of the node (`start`), up over it and down into the top (`end`). */
export function selfLoopGeometry(start: Point, end: Point): SelfLoopGeometry {
  const radius = SELF_LOOP_RADIUS;
  const right = start.x + SELF_LOOP_REACH;
  const top = Math.min(start.y, end.y) - SELF_LOOP_REACH;
  const path = [
    `M ${start.x} ${start.y}`,
    `L ${right - radius} ${start.y}`,
    `Q ${right} ${start.y} ${right} ${start.y - radius}`,
    `L ${right} ${top + radius}`,
    `Q ${right} ${top} ${right - radius} ${top}`,
    `L ${end.x + radius} ${top}`,
    `Q ${end.x} ${top} ${end.x} ${top + radius}`,
    `L ${end.x} ${end.y}`,
  ].join(' ');

  return { path, labelX: (right + end.x) / 2, labelY: top };
}
