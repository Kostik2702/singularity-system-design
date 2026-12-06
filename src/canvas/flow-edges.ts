import { MarkerType, Position, type Edge, type EdgeMarker } from '@xyflow/react';
import type { SchemaEdge, SchemaFile } from '../model';
import { getEdgeType } from '../model/registry';
import { layoutPosition, type Point } from './flow-nodes';
import {
  EDGE_DASH,
  EDGE_LABEL_PADDING,
  EDGE_LABEL_RADIUS,
  EDGE_STROKE,
  EDGE_STROKE_SELECTED,
  NODE_HEIGHT,
  NODE_WIDTH,
  SELF_LOOP_RADIUS,
  SELF_LOOP_REACH,
} from './metrics';

/** React Flow's built-in orthogonal edge: right angles with rounded corners. */
export const FLOW_EDGE_TYPE = 'smoothstep';

export interface SchemaEdgeData extends Record<string, unknown> {
  /** The type key exactly as stored in the file. */
  typeKey: string;
  /** What is written on the line: the edge's name, else the label of its type. */
  label: string;
}

/** The edge of a node to itself: it has no other node to run to, so it is its own component (self-loop-edge.tsx). */
export const LOOP_EDGE_TYPE = 'selfLoop';

export type SchemaFlowEdge = Edge<SchemaEdgeData, typeof FLOW_EDGE_TYPE | typeof LOOP_EDGE_TYPE>;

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

/** The name of the edge; without one (or with a blank one) the label of the type, for an unknown type its key. */
export function edgeLabel(edge: SchemaEdge): string {
  const name = edge.name?.trim();
  return name !== undefined && name !== '' ? name : getEdgeType(edge.type).label;
}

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

/** Attributes the tests and the e2e suite find an edge by. `data-*` is not in React's SVG attribute types. */
type EdgeAttributes = NonNullable<Edge['domAttributes']> & Record<`data-${string}`, string>;

/**
 * Editor state -> React Flow edges. `dragged` holds positions of nodes that are being dragged right
 * now, so the line follows the node. The `waypoints` of the layout are not read: the line is
 * always drawn by React Flow, and the file keeps them as they are.
 */
export function toFlowEdges(
  schema: SchemaFile,
  selectedIds: ReadonlySet<string>,
  dragged: ReadonlyMap<string, Point> = new Map(),
): SchemaFlowEdge[] {
  const position = (id: string) => dragged.get(id) ?? layoutPosition(schema, id);
  return schema.edges.map((edge) => {
    const { line, arrows } = getEdgeType(edge.type);
    const selected = selectedIds.has(edge.id);
    const label = edgeLabel(edge);
    const color = selected ? 'var(--color-accent)' : 'var(--color-edge)';
    const marker: EdgeMarker = { type: MarkerType.ArrowClosed, color };
    const isLoop = edge.from.node === edge.to.node;
    const sides = isLoop
      ? { source: Position.Right, target: Position.Top }
      : nearestSides(position(edge.from.node), position(edge.to.node));
    const attributes: EdgeAttributes = {
      'data-testid': 'canvas-edge',
      'data-edge-id': edge.id,
      'data-edge-type': edge.type,
      'data-selected': selected ? 'true' : 'false',
    };
    return {
      id: edge.id,
      type: isLoop ? LOOP_EDGE_TYPE : FLOW_EDGE_TYPE,
      source: edge.from.node,
      target: edge.to.node,
      sourceHandle: sides.source,
      targetHandle: sides.target,
      selected,
      data: { typeKey: edge.type, label },
      style: {
        stroke: color,
        strokeWidth: selected ? EDGE_STROKE_SELECTED : EDGE_STROKE,
        strokeDasharray: line === 'dashed' ? EDGE_DASH : undefined,
      },
      markerEnd: marker,
      markerStart: arrows === 'both' ? marker : undefined,
      label,
      labelStyle: {
        fill: 'var(--color-text)',
        fontFamily: 'var(--font-sans)',
        fontSize: 'var(--text-caption)',
      },
      labelShowBg: true,
      labelBgStyle: {
        fill: 'var(--color-canvas)',
        fillOpacity: 1,
        stroke: color,
      },
      labelBgPadding: EDGE_LABEL_PADDING,
      labelBgBorderRadius: EDGE_LABEL_RADIUS,
      // the name is already the visible text; the library's own text is English and spells out ids
      ariaLabel: label,
      domAttributes: attributes,
    };
  });
}
