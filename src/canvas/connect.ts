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
import { nodeHeight, canTakeEdges } from './node/node-look';

/** The type is changed later, in the properties panel. */
const NEW_EDGE_TYPE = EDGE_TYPE.generic;

/** A node may connect to itself; a note takes no edges. */
export function canConnect(schema: SchemaFile, connection: ConnectionLike): boolean {
  return [connection.source, connection.target].every((id) => {
    const node = schema.nodes.find((candidate) => candidate.id === id);

    return node !== undefined && canTakeEdges(node.type);
  });
}

/**
 * An exact copy of an edge the sheet has is not made. It is a `ModelError` so that it travels the way every
 * other refusal does (`onRejected`); the notice is made from the class, not from the code.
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
  return schema.nodes.find((node) => node.id === id)?.name ?? id;
}

function describeDuplicate(schema: SchemaFile, edge: Pick<SchemaEdge, 'from' | 'to' | 'type'>) {
  return {
    from: nameOf(schema, edge.from.node),
    to: nameOf(schema, edge.to.node),
    type: getEdgeType(edge.type).label,
  };
}

function isDuplicateEdge(left: Pick<SchemaEdge, 'from' | 'to' | 'type'>, right: typeof left) {
  return (
    left.from.node === right.from.node && left.to.node === right.to.node && left.type === right.type
  );
}

/** Null when the edge has no exact copy among the others. */
export function duplicateOfEdge(schema: SchemaFile, id: string): DuplicateEdge | null {
  const edge = schema.edges.find((candidate) => candidate.id === id);

  if (edge === undefined) {
    return null;
  }

  return schema.edges.some((other) => other.id !== id && isDuplicateEdge(other, edge))
    ? describeDuplicate(schema, edge)
    : null;
}

export function isConnectTarget(node: ConnectTargetNode, drag: ConnectDrag): boolean {
  if (!canTakeEdges(node.typeKey)) {
    return false;
  }

  // A point of the node itself (a loop) is the one case the node that began the drag is a target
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

  if (schema.edges.some((edge) => isDuplicateEdge(edge, wanted))) {
    deps.onRejected(new DuplicateEdgeError(describeDuplicate(schema, wanted)));

    return;
  }

  const runCommand = createCommandRunner(deps.dispatch, deps.onRejected);

  runCommand({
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
 * A drop on a point is left to `onConnect`, so one drag is never two edges. The node itself does not take
 * its own body.
 */
export function handleConnectionEnd(end: ConnectionEnd, deps: ConnectDeps): void {
  if (end.isOnHandle || end.from === null) {
    return;
  }

  // The empty sheet, or the body of the node the drag began at
  if (end.over === null || end.over === end.from) {
    return;
  }

  handleConnect({ source: end.from, target: end.over }, deps);
}
