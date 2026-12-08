import { MarkerType, Position, type Edge, type EdgeMarker } from '@xyflow/react';
import type { SchemaEdge, SchemaFile } from '../model';
import { getEdgeType } from '../model/registry';
import { currentLanguage, layoutPosition, type Point, type SpokenNames } from './flow-nodes';
import {
  EDGE_DASH,
  EDGE_STROKE,
  EDGE_STROKE_SELECTED,
  NODE_HEIGHT,
  NODE_WIDTH,
  SELF_LOOP_RADIUS,
  SELF_LOOP_REACH,
} from './metrics';

/** The orthogonal edge, right angles with rounded corners, drawn as React Flow's `smoothstep` is (flow-edge.tsx). */
export const FLOW_EDGE_TYPE = 'smoothstep';

export interface SchemaEdgeData extends Record<string, unknown> {
  /** The type key exactly as stored in the file. */
  typeKey: string;
  /** What is written on the line: the edge's name, else the label of its type. */
  label: string;
  /** The bends of the line in the coordinates of the sheet; absent for an edge without any. */
  waypoints?: readonly Point[];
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

/** The colour of an edge's line, and of the frame of its name: accent while it is selected. */
export function edgeColor(selected: boolean): string {
  return selected ? 'var(--color-accent)' : 'var(--color-edge)';
}

/**
 * How much React Flow adds to the z-index of a selected edge, and of an edge that runs to a selected
 * node (`elevateEdgesOnSelect`). The library does not export the number.
 */
export const EDGE_RAISE = 1000;

/**
 * The z-index of the layer of names: above the line that React Flow raised highest, so that no line
 * crosses a name. The names are drawn by `EdgeLabel`, outside of the edges, and read this from the
 * sheet (`LabelLayerContext`), not from the edge: it moves with every selection, and an edge that
 * held it would be made anew for each of them. React Flow raises an edge by `EDGE_RAISE` for being
 * selected and again for each of its nodes that is selected, so the highest line is the sum over one edge.
 */
export function labelLayer(
  schema: SchemaFile,
  selectedIds: ReadonlySet<string>,
  selectedNodeIds: ReadonlySet<string>,
): number {
  let layer = 0;
  for (const edge of schema.edges) {
    const raised =
      (selectedIds.has(edge.id) ? EDGE_RAISE : 0) +
      (selectedNodeIds.has(edge.from.node) || selectedNodeIds.has(edge.to.node) ? EDGE_RAISE : 0);
    if (raised > layer) layer = raised;
  }
  return layer;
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

/** What the object of an edge depends on: when none of it changed, the object is reused. */
interface EdgeEntry {
  type: string;
  name: string | undefined;
  from: string;
  to: string;
  /** The names of the two nodes: the spoken name of the edge has them in it. */
  endNames: readonly [string, string];
  selected: boolean;
  /** Where the two ends are: the sides of the line follow them. */
  ends: readonly [number, number, number, number];
  /** The bends the line was made with; `undefined` for none. */
  waypoints: readonly Point[] | undefined;
  flow: SchemaFlowEdge;
}

export type FlowEdges = (
  schema: SchemaFile,
  selectedIds: ReadonlySet<string>,
  dragged?: ReadonlyMap<string, Point>,
) => SchemaFlowEdge[];

const NOT_DRAGGED: ReadonlyMap<string, Point> = new Map();

/**
 * A converter of editor state to React Flow edges that remembers what it returned: an edge whose
 * inputs (type, name, ends, positions of the ends, selection) are the same as last
 * time comes back as the very same object, so React Flow redraws only the edges that changed. The
 * inputs are compared by value, not by the reference of the schema edge: an undo hands out copies
 * of untouched edges. Only the latest call is remembered, so removed edges are not kept. The layer of
 * names is not an input: it is not in the edge (`labelLayer`).
 * `dragged` holds positions of nodes that are being dragged right now, so the line follows the node.
 * The `waypoints` of the layout are read (copied, compared by value) and never changed: an edge that
 * has some is drawn through them (flow-edge.tsx), one that has none is as before.
 */
export function createFlowEdges(spoken: SpokenNames = currentLanguage): FlowEdges {
  let entries = new Map<string, EdgeEntry>();
  let previous: SchemaFlowEdge[] = [];
  return (schema, selectedIds, dragged = NOT_DRAGGED) => {
    const position = (id: string) => dragged.get(id) ?? layoutPosition(schema, id);
    const next = new Map<string, EdgeEntry>();
    const names = new Map(schema.nodes.map((node) => [node.id, node.name]));
    const flows = schema.edges.map((edge) => {
      // an end the file has no node for is spoken by its id
      const endNames: readonly [string, string] = [
        names.get(edge.from.node) ?? edge.from.node,
        names.get(edge.to.node) ?? edge.to.node,
      ];
      const source = position(edge.from.node);
      const target = position(edge.to.node);
      const selected = selectedIds.has(edge.id);
      const waypoints = edgeWaypoints(schema, edge);
      const entry = entries.get(edge.id);
      if (
        entry !== undefined &&
        entry.type === edge.type &&
        entry.name === edge.name &&
        entry.from === edge.from.node &&
        entry.to === edge.to.node &&
        entry.endNames[0] === endNames[0] &&
        entry.endNames[1] === endNames[1] &&
        entry.selected === selected &&
        entry.ends[0] === source.x &&
        entry.ends[1] === source.y &&
        entry.ends[2] === target.x &&
        entry.ends[3] === target.y &&
        sameWaypoints(entry.waypoints, waypoints)
      ) {
        next.set(edge.id, entry);
        return entry.flow;
      }
      const flow = buildFlowEdge(edge, source, target, selected, endNames, spoken, waypoints);
      next.set(edge.id, {
        type: edge.type,
        name: edge.name,
        from: edge.from.node,
        to: edge.to.node,
        endNames,
        selected,
        ends: [source.x, source.y, target.x, target.y],
        waypoints,
        flow,
      });
      return flow;
    });
    entries = next;
    if (flows.length === previous.length && flows.every((flow, i) => flow === previous[i])) {
      return previous;
    }
    previous = flows;
    return flows;
  };
}

/** The bends of the edge's line, copied; `undefined` for none. A loop has no bends: its line is its own. */
function edgeWaypoints(schema: SchemaFile, edge: SchemaEdge): readonly Point[] | undefined {
  if (edge.from.node === edge.to.node) return undefined;
  const points = schema.layout.edges[edge.id]?.waypoints;
  if (points === undefined || points.length === 0) return undefined;
  return points.map(({ x, y }) => ({ x, y }));
}

function sameWaypoints(a: readonly Point[] | undefined, b: readonly Point[] | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.length === b.length && a.every((p, i) => p.x === b[i]?.x && p.y === b[i]?.y);
}

function spokenName(edge: SchemaEdge, source: string, target: string, spoken: SpokenNames): string {
  const name = edge.name?.trim();
  return spoken.edge(name === '' ? undefined : name, source, target);
}

function buildFlowEdge(
  edge: SchemaEdge,
  source: Point,
  target: Point,
  selected: boolean,
  [sourceName, targetName]: readonly [string, string],
  spoken: SpokenNames,
  waypoints: readonly Point[] | undefined,
): SchemaFlowEdge {
  const { line, arrows } = getEdgeType(edge.type);
  const label = edgeLabel(edge);
  const color = edgeColor(selected);
  const marker: EdgeMarker = { type: MarkerType.ArrowClosed, color };
  const isLoop = edge.from.node === edge.to.node;
  const sides = isLoop
    ? { source: Position.Right, target: Position.Top }
    : nearestSides(source, target);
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
    data:
      waypoints === undefined
        ? { typeKey: edge.type, label }
        : { typeKey: edge.type, label, waypoints },
    style: {
      stroke: color,
      strokeWidth: selected ? EDGE_STROKE_SELECTED : EDGE_STROKE,
      strokeDasharray: line === 'dashed' ? EDGE_DASH : undefined,
    },
    markerEnd: marker,
    markerStart: arrows === 'both' ? marker : undefined,
    // the name is drawn by `EdgeLabel`, not inside the edge; the library's own text is English and spells out ids.
    // Spoken: the kind of object, its own name (not the type's, which is no name), and the two ends.
    ariaLabel: spokenName(edge, sourceName, targetName, spoken),
    domAttributes: attributes,
  };
}

/** Editor state -> React Flow edges, all of them made anew; the canvas uses `createFlowEdges`. */
export function toFlowEdges(
  schema: SchemaFile,
  selectedIds: ReadonlySet<string>,
  dragged: ReadonlyMap<string, Point> = NOT_DRAGGED,
  spoken: SpokenNames = currentLanguage,
): SchemaFlowEdge[] {
  return createFlowEdges(spoken)(schema, selectedIds, dragged);
}
