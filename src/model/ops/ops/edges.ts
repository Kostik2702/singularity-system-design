import type { AddEdgeArgs, EdgePatch } from '../../../common/types/model/operation-args';
import type { SchemaFile, Position } from '../../../common/types/model/schema/schema';
import { MODEL_OP_ERROR } from '../../../common/constants/model/model-op-error';
import { edgeLayout } from '../../layout';
import { getNodeType } from '../../registry';
import { ModelError } from '../errors';
import {
  assertFinitePosition,
  assertIdFree,
  assertIdValid,
  findEdge,
  setOptionalText,
} from './checks';

/**
 * All-or-nothing. Checks in order: not_found (edge), then invalid_position for the first bad point in list order
 * (x or y missing, not a number, NaN or infinite). Points are absolute canvas coordinates and are copied.
 * A non-empty list replaces `waypoints` and keeps unknown keys of the layout entry.
 */
export function setEdgeWaypoints(
  draft: SchemaFile,
  edgeId: string,
  waypoints: readonly Pick<Position, 'x' | 'y'>[],
): void {
  findEdge(draft, edgeId);

  for (const point of waypoints) {
    if (typeof point?.x !== 'number' || typeof point.y !== 'number') {
      throw new ModelError(
        MODEL_OP_ERROR.invalidPosition,
        `Waypoint (${point?.x}, ${point?.y}) must be finite numbers`,
      );
    }

    assertFinitePosition(point.x, point.y);
  }

  const entry = edgeLayout(draft, edgeId);

  // An empty list means automatic routing: an existing entry is kept (addEdge writes `{ waypoints: [] }`)
  // with its unknown keys and gets `waypoints: []`; with no entry nothing is created.
  if (waypoints.length === 0) {
    if (entry === undefined) {
      return;
    }

    entry.waypoints = [];

    return;
  }

  const copy = waypoints.map((point) => ({ x: point.x, y: point.y }));

  if (entry === undefined) {
    draft.layout.edges[edgeId] = { waypoints: copy };
  } else {
    entry.waypoints = copy;
  }
}

/**
 * Checks in order: invalid_id, duplicate_id, unknown_node (from, then to), note_edge (an end whose type takes
 * no edges: a note; after unknown_node, so a missing node is still reported as missing). Parallel edges are allowed,
 * and so is an edge from a node to itself (decision of 2026-12-06).
 */
export function addEdge(draft: SchemaFile, args: AddEdgeArgs): void {
  assertIdValid(args.id);
  assertIdFree(draft, args.id);
  const ends = [args.from, args.to].map((end) => {
    const found = draft.nodes.find((node) => node.id === end);

    if (found === undefined) {
      throw new ModelError(
        MODEL_OP_ERROR.unknownNode,
        `Edge "${args.id}" points to unknown node "${end}"`,
      );
    }

    return found;
  });

  for (const end of ends) {
    if (!getNodeType(end.type).takesEdges) {
      throw new ModelError(
        MODEL_OP_ERROR.noteEdge,
        `Edge "${args.id}" cannot end at "${end.id}": its type takes no edges`,
      );
    }
  }

  draft.edges.push({
    id: args.id,
    type: args.type,
    from: { node: args.from },
    to: { node: args.to },
  });
  draft.layout.edges[args.id] = { waypoints: [] };
}

/** Checks: not_found. Unknown keys of the edge are kept; the ends cannot be changed. */
export function updateEdge(draft: SchemaFile, id: string, patch: EdgePatch): void {
  const edge = findEdge(draft, id);

  if (patch.type !== undefined) {
    edge.type = patch.type;
  }

  if (patch.name !== undefined) {
    setOptionalText(edge, 'name', patch.name);
  }

  if (patch.description !== undefined) {
    setOptionalText(edge, 'description', patch.description);
  }

  if (patch.props !== undefined) {
    edge.props = patch.props;
  }
}

/**
 * Checks: not_found, then loop_edge (from.node === to.node). `from` and `to` swap whole, ports included; the bends of
 * `layout.edges[id]` go in the opposite order. Name, description, props, contractCount and unknown keys are not touched.
 */
export function reverseEdge(draft: SchemaFile, id: string): void {
  const edge = findEdge(draft, id);

  if (edge.from.node === edge.to.node) {
    throw new ModelError(
      MODEL_OP_ERROR.loopEdge,
      `Edge "${id}" starts and ends at "${edge.from.node}"`,
    );
  }

  const from = edge.from;

  edge.from = edge.to;
  edge.to = from;

  const waypoints = edgeLayout(draft, id)?.waypoints;

  if (waypoints !== undefined && waypoints.length > 1) {
    waypoints.reverse();
  }
}

/** All-or-nothing. Checks: not_found for any id. A repeated id is allowed and counts once. */
export function removeEdges(draft: SchemaFile, ids: readonly string[]): void {
  for (const id of ids) {
    findEdge(draft, id);
  }

  const doomed = new Set(ids);

  draft.edges = draft.edges.filter((edge) => !doomed.has(edge.id));

  for (const id of doomed) {
    if (Object.hasOwn(draft.layout.edges, id)) {
      delete draft.layout.edges[id];
    }
  }
}
