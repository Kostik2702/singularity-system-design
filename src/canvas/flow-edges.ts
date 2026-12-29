import { MarkerType, Position, type EdgeMarker } from '@xyflow/react';
import type {
  FlowEdgesConverter,
  FlowEdgesContext,
  FlowEdgesCall,
  FlowEdgesPass,
  FlowEdgeCacheEntry,
  FlowEdgeInputs,
  SchemaEdgeData,
  SchemaFlowEdge,
  EdgeAttributes,
} from '../common/types/canvas/flow-edges';
import type { FacingSides } from '../common/types/canvas/geometry';
import type { Point } from '../common/types/canvas/point';
import type { SpokenNames } from '../common/types/canvas/spoken-names';
import type { SchemaEdge, SchemaFile } from '../common/types/model/schema/schema';
import { EDGE_LINE } from '../common/constants/model/edge-line';
import { EDGE_ARROWS } from '../common/constants/model/edge-arrows';
import { edgeWaypoints, samePoints } from '../model';
import { getEdgeType } from '../model/registry';
import { edgeColor, edgeLabel } from './edge-style';
import { NO_DRAG, layoutPosition, nearestSides } from './geometry';
import { EDGE_DASH, EDGE_STROKE, EDGE_STROKE_SELECTED } from './metrics';
import { hasSameItems } from './same-items';
import { currentLanguage, spokenEdge } from './spoken-names';

/** The orthogonal edge, right angles with rounded corners, drawn as React Flow's `smoothstep` is (flow-edge/use-edge-path.ts). */
export const FLOW_EDGE_TYPE = 'smoothstep';

/** The edge of a node to itself: it has no other node to run to, so it is its own component (self-loop-edge.tsx). */
export const LOOP_EDGE_TYPE = 'selfLoop';

/**
 * A converter of editor state to React Flow edges that remembers what it returned: an edge whose
 * inputs (type, name, ends, positions of the ends, selection) are the same as last
 * time comes back as the very same object, so React Flow redraws only the edges that changed. The
 * inputs are compared by value, not by the reference of the schema edge: an undo hands out copies
 * of untouched edges. Only the latest call is remembered, so removed edges are not kept. The layer of
 * names is not an input: it is not in the edge (`labelLayer`).
 * `dragged` holds positions of nodes that are being dragged right now, so the line follows the node.
 * The `waypoints` of the layout are read (copied, compared by value) and never changed: an edge that
 * has some is drawn through them (flow-edge/use-edge-path.ts), one that has none is as before.
 */
export function createFlowEdges(spoken: SpokenNames = currentLanguage): FlowEdgesConverter {
  const context: FlowEdgesContext = { spoken, entries: new Map(), previous: [] };

  return (schema, selectedIds, dragged = NO_DRAG) =>
    convertEdges(context, { schema, selectedIds, dragged });
}

function convertEdges(context: FlowEdgesContext, input: FlowEdgesCall): SchemaFlowEdge[] {
  const names = new Map(input.schema.nodes.map((node) => [node.id, node.name]));
  const pass: FlowEdgesPass = { ...input, names, next: new Map() };
  const flows = input.schema.edges.map((edge) => flowOfEdge(context, pass, edge));

  context.entries = pass.next;

  if (hasSameItems(flows, context.previous)) {
    return context.previous;
  }

  context.previous = flows;

  return flows;
}

/** The object of one edge: the one made last time while nothing it depends on has changed. */
function flowOfEdge(
  context: FlowEdgesContext,
  pass: FlowEdgesPass,
  edge: SchemaEdge,
): SchemaFlowEdge {
  const { schema, dragged } = pass;
  // an end the file has no node for is spoken by its id
  const endNames: readonly [string, string] = [
    pass.names.get(edge.from.node) ?? edge.from.node,
    pass.names.get(edge.to.node) ?? edge.to.node,
  ];
  const source = positionOf(pass, edge.from.node);
  const target = positionOf(pass, edge.to.node);
  const selected = pass.selectedIds.has(edge.id);
  const last = context.entries.get(edge.id);
  const waypoints = keptWaypoints(last, bendsOf(schema, edge));
  const isMoving =
    waypoints !== undefined && (dragged.has(edge.from.node) || dragged.has(edge.to.node));
  const isSameInput =
    last !== undefined &&
    isSameEdge(last.inputs, edge, endNames) &&
    isSamePlace(last.inputs, source, target);

  if (
    isSameInput &&
    last.inputs.selected === selected &&
    isSameLine(last.inputs, waypoints, isMoving)
  ) {
    pass.next.set(edge.id, last);

    return last.flow;
  }

  const inputs: FlowEdgeInputs = {
    type: edge.type,
    name: edge.name,
    from: edge.from.node,
    to: edge.to.node,
    endNames,
    selected,
    sourceX: source.x,
    sourceY: source.y,
    targetX: target.x,
    targetY: target.y,
    sides: sidesOf(edge, source, target),
    waypoints,
    isMoving,
  };
  const flow = buildFlowEdge(edge, inputs, context.spoken);

  pass.next.set(edge.id, { inputs, flow });

  return flow;
}

function positionOf({ schema, dragged }: FlowEdgesPass, id: string): Point {
  return dragged.get(id) ?? layoutPosition(schema, id);
}

// The same bends keep their array when only the name or the selection made the object anew: the line
// is looked for again when the array changes (flow-edge/use-edge-path.ts), and a rename or a click does not move it.
function keptWaypoints(
  last: FlowEdgeCacheEntry | undefined,
  bends: readonly Point[] | undefined,
): readonly Point[] | undefined {
  return last !== undefined && sameWaypoints(last.inputs.waypoints, bends)
    ? last.inputs.waypoints
    : bends;
}

/** Whether the edge itself is the one the entry was made from, between the same names. */
function isSameEdge(
  inputs: FlowEdgeInputs,
  edge: SchemaEdge,
  endNames: readonly [string, string],
): boolean {
  const isSameLink = inputs.from === edge.from.node && inputs.to === edge.to.node;

  if (!isSameLink || inputs.type !== edge.type || inputs.name !== edge.name) {
    return false;
  }

  return inputs.endNames[0] === endNames[0] && inputs.endNames[1] === endNames[1];
}

function isSamePlace(inputs: FlowEdgeInputs, source: Point, target: Point): boolean {
  const isSameStart = inputs.sourceX === source.x && inputs.sourceY === source.y;

  return isSameStart && inputs.targetX === target.x && inputs.targetY === target.y;
}

function isSameLine(
  inputs: FlowEdgeInputs,
  waypoints: readonly Point[] | undefined,
  isMoving: boolean,
): boolean {
  return inputs.isMoving === isMoving && sameWaypoints(inputs.waypoints, waypoints);
}

function isLoop(edge: SchemaEdge): boolean {
  return edge.from.node === edge.to.node;
}

/** The bends of the edge's line, copied; `undefined` for none. A loop has no bends: its line is its own. */
function bendsOf(schema: SchemaFile, edge: SchemaEdge): readonly Point[] | undefined {
  if (isLoop(edge)) {
    return undefined;
  }

  const points = edgeWaypoints(schema, edge.id);

  if (points.length === 0) {
    return undefined;
  }

  return points.map(({ x, y }) => ({ x, y }));
}

function sameWaypoints(a: readonly Point[] | undefined, b: readonly Point[] | undefined): boolean {
  if (a === undefined || b === undefined) {
    return a === b;
  }

  return samePoints(a, b);
}

function sidesOf(edge: SchemaEdge, source: Point, target: Point): FacingSides {
  return isLoop(edge)
    ? { source: Position.Right, target: Position.Top }
    : nearestSides(source, target);
}

function edgeData(
  edge: SchemaEdge,
  waypoints: readonly Point[] | undefined,
  isMoving: boolean,
): SchemaEdgeData {
  const data: SchemaEdgeData = { typeKey: edge.type, label: edgeLabel(edge) };

  if (waypoints === undefined) {
    return data;
  }

  data.waypoints = waypoints;

  if (isMoving) {
    data.moving = true;
  }

  return data;
}

function buildFlowEdge(
  edge: SchemaEdge,
  inputs: FlowEdgeInputs,
  spoken: SpokenNames,
): SchemaFlowEdge {
  const { selected, sides, waypoints, isMoving } = inputs;
  const [sourceName, targetName] = inputs.endNames;
  const { line, arrows } = getEdgeType(edge.type);
  const color = edgeColor(selected);
  const marker: EdgeMarker = { type: MarkerType.ArrowClosed, color };
  const attributes: EdgeAttributes = {
    'data-testid': 'canvas-edge',
    'data-edge-id': edge.id,
    'data-edge-type': edge.type,
    'data-selected': selected ? 'true' : 'false',
  };

  return {
    id: edge.id,
    type: isLoop(edge) ? LOOP_EDGE_TYPE : FLOW_EDGE_TYPE,
    source: edge.from.node,
    target: edge.to.node,
    sourceHandle: sides.source,
    targetHandle: sides.target,
    selected,
    data: edgeData(edge, waypoints, isMoving),
    style: {
      stroke: color,
      strokeWidth: selected ? EDGE_STROKE_SELECTED : EDGE_STROKE,
      strokeDasharray: line === EDGE_LINE.dashed ? EDGE_DASH : undefined,
    },
    markerEnd: marker,
    markerStart: arrows === EDGE_ARROWS.both ? marker : undefined,
    // the name is drawn by `EdgeLabel`, not inside the edge; the library's own text is English and spells out ids.
    // Spoken: the kind of object, its own name (not the type's, which is no name), and the two ends.
    ariaLabel: spokenEdge(edge, sourceName, targetName, spoken),
    domAttributes: attributes,
  };
}

/** Editor state -> React Flow edges, all of them made anew; the canvas uses `createFlowEdges`. */
export function toFlowEdges(
  schema: SchemaFile,
  selectedIds: ReadonlySet<string>,
  dragged: ReadonlyMap<string, Point> = NO_DRAG,
  spoken: SpokenNames = currentLanguage,
): SchemaFlowEdge[] {
  return createFlowEdges(spoken)(schema, selectedIds, dragged);
}
