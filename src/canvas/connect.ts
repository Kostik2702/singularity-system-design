import { SCHEMA_COMMAND } from '@/common/constants/editor/schema-command';
import type {
  ConnectionLike,
  DuplicateEdge,
  ConnectDeps,
  ConnectionEnd,
  ConnectTargetNode,
  ConnectDrag,
} from '@/common/types/canvas/connect';
import type { Point } from '@/common/types/canvas/point';
import type { SchemaEdge, SchemaFile } from '@/common/types/model/schema/schema';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { MODEL_OP_ERROR } from '@/common/constants/model/model-op-error';
import { createCommandRunner } from '@/editor';
import { ModelError } from '@/model/ops';
import { getEdgeType } from '@/model/registry';
import { NODE_WIDTH } from './metrics';
import { nodeHeight, takesEdges } from './node-look';

/** Type of an edge the sheet creates; the type is changed later, in the properties panel. */
const NEW_EDGE_TYPE = EDGE_TYPE.generic;

/** An edge needs two nodes of the schema (the same one twice is fine), and neither of them may be a note. */
export function canConnect(schema: SchemaFile, connection: ConnectionLike): boolean {
  return [connection.source, connection.target].every((id) => {
    const node = schema.nodes.find((n) => n.id === id);

    return node !== undefined && takesEdges(node.type);
  });
}

/**
 * A connection that would be the exact copy of an edge the sheet has (same nodes in the same
 * direction, same type) is not made; the notice carries what the user is told. It is a `ModelError` so
 * that it travels the way every other refusal does (`onRejected`); the notice is made from the class, not the code.
 */
export class DuplicateEdgeError extends ModelError {
  readonly duplicate: DuplicateEdge;

  constructor(duplicate: DuplicateEdge) {
    super(
      MODEL_OP_ERROR.duplicateEdge,
      `the edge ${duplicate.from} -> ${duplicate.to} (${duplicate.type}) exists`,
    );
    this.name = 'DuplicateEdgeError';
    this.duplicate = duplicate;
  }
}

function nameOf(schema: SchemaFile, id: string) {
  return schema.nodes.find((n) => n.id === id)?.name ?? id;
}

function describeDuplicate(schema: SchemaFile, edge: Pick<SchemaEdge, 'from' | 'to' | 'type'>) {
  return {
    from: nameOf(schema, edge.from.node),
    to: nameOf(schema, edge.to.node),
    type: getEdgeType(edge.type).label,
  };
}

function sameEdge(a: Pick<SchemaEdge, 'from' | 'to' | 'type'>, b: typeof a) {
  return a.from.node === b.from.node && a.to.node === b.to.node && a.type === b.type;
}

/** The text of the warning for the edge `id` when another edge of the schema is its exact copy; null when it has no twin. */
export function duplicateOfEdge(schema: SchemaFile, id: string): DuplicateEdge | null {
  const edge = schema.edges.find((e) => e.id === id);

  if (edge === undefined) {
    return null;
  }

  return schema.edges.some((e) => e.id !== id && sameEdge(e, edge))
    ? describeDuplicate(schema, edge)
    : null;
}

/** True while a connection drag is over `node`, and it is an end the drag may finish at. */
export function isConnectTarget(node: ConnectTargetNode, drag: ConnectDrag): boolean {
  if (!takesEdges(node.typeKey)) {
    return false;
  }

  // a point of the node itself (a loop) is the one case the node that began the drag is a target
  if (drag.toId === node.id) {
    return true;
  }

  if (node.id === drag.fromId) {
    return false;
  }

  return isOverBody(node, drag.to);
}

function isOverBody({ position, typeKey }: ConnectTargetNode, point: Point): boolean {
  const isInColumn = point.x >= position.x && point.x <= position.x + NODE_WIDTH;

  return isInColumn && point.y >= position.y && point.y <= position.y + nodeHeight(typeKey);
}

/** A connection dragged between two points of the nodes (of one node too) is one `addEdge` of the generic type; one that cannot be an edge sends nothing, and the exact copy of an existing edge is refused with a `DuplicateEdgeError`. */
export function handleConnect(connection: ConnectionLike, deps: ConnectDeps): void {
  const schema = deps.getSchema();

  if (!canConnect(schema, connection)) {
    return;
  }

  const wanted = {
    type: NEW_EDGE_TYPE,
    from: { node: connection.source },
    to: { node: connection.target },
  };

  if (schema.edges.some((edge) => sameEdge(edge, wanted))) {
    deps.onRejected(new DuplicateEdgeError(describeDuplicate(schema, wanted)));

    return;
  }

  createCommandRunner(
    deps.dispatch,
    deps.onRejected,
  )({
    type: SCHEMA_COMMAND.addEdge,
    args: {
      id: deps.newId(),
      type: NEW_EDGE_TYPE,
      from: connection.source,
      to: connection.target,
    },
  });
}

/**
 * A drag released over the body of a node, away from every connection point, joins the two nodes
 * like a drop on a point does. A drop on a point is left to `onConnect`, so one drag is never two
 * edges; the node itself does not take its own body, and what `canConnect` refuses stays refused.
 */
export function handleConnectionEnd(end: ConnectionEnd, deps: ConnectDeps): void {
  if (end.onHandle || end.from === null) {
    return;
  }

  // the empty sheet, or the body of the node the drag began at
  if (end.over === null || end.over === end.from) {
    return;
  }

  handleConnect({ source: end.from, target: end.over }, deps);
}
