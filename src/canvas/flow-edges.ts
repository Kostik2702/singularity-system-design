import { MarkerType, Position, type EdgeMarker } from '@xyflow/react';
import type {
  FlowEdgesConverter,
  FlowEdgeCacheEntry,
  SchemaFlowEdge,
  EdgeAttributes,
} from '../common/types/canvas/flow-edges';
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
import { currentLanguage, spokenEdge } from './spoken-names';

/** The orthogonal edge, right angles with rounded corners, drawn as React Flow's `smoothstep` is (flow-edge.tsx). */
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
 * has some is drawn through them (flow-edge.tsx), one that has none is as before.
 */
export function createFlowEdges(spoken: SpokenNames = currentLanguage): FlowEdgesConverter {
  let entries = new Map<string, FlowEdgeCacheEntry>();
  let previous: SchemaFlowEdge[] = [];

  return (schema, selectedIds, dragged = NO_DRAG) => {
    const position = (id: string) => dragged.get(id) ?? layoutPosition(schema, id);
    const next = new Map<string, FlowEdgeCacheEntry>();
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
      const entry = entries.get(edge.id);
      const bends = bendsOf(schema, edge);
      // The same bends keep their array when only the name or the selection made the object anew: the line
      // is looked for again when the array changes (flow-edge.tsx), and a rename or a click does not move it.
      const waypoints =
        entry !== undefined && sameWaypoints(entry.waypoints, bends) ? entry.waypoints : bends;
      const moving =
        waypoints !== undefined && (dragged.has(edge.from.node) || dragged.has(edge.to.node));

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
        entry.moving === moving &&
        sameWaypoints(entry.waypoints, waypoints)
      ) {
        next.set(edge.id, entry);

        return entry.flow;
      }

      const flow = buildFlowEdge(
        edge,
        source,
        target,
        selected,
        endNames,
        spoken,
        waypoints,
        moving,
      );

      next.set(edge.id, {
        type: edge.type,
        name: edge.name,
        from: edge.from.node,
        to: edge.to.node,
        endNames,
        selected,
        ends: [source.x, source.y, target.x, target.y],
        waypoints,
        moving,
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
function bendsOf(schema: SchemaFile, edge: SchemaEdge): readonly Point[] | undefined {
  if (edge.from.node === edge.to.node) {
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

function buildFlowEdge(
  edge: SchemaEdge,
  source: Point,
  target: Point,
  selected: boolean,
  [sourceName, targetName]: readonly [string, string],
  spoken: SpokenNames,
  waypoints: readonly Point[] | undefined,
  moving: boolean,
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
        : { typeKey: edge.type, label, waypoints, ...(moving ? { moving: true as const } : {}) },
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
