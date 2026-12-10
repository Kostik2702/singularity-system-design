import { createCommandRunner } from '../editor';
import type { SchemaFile } from '../model';
import type { CommandDeps } from './command-deps';
import { takesEdges } from './node-look';

/** Type of an edge the sheet creates; the type is changed later, in the properties panel. */
const NEW_EDGE_TYPE = 'generic';

/** What React Flow gives of a finished connection; the sides it was dragged between are not stored. */
export interface ConnectionLike {
  source: string;
  target: string;
}

/** An edge needs two nodes of the schema (the same one twice is fine), and neither of them may be a note. */
export function canConnect(schema: SchemaFile, connection: ConnectionLike): boolean {
  return [connection.source, connection.target].every((id) => {
    const node = schema.nodes.find((n) => n.id === id);
    return node !== undefined && takesEdges(node.type);
  });
}

export interface ConnectDeps extends CommandDeps {
  getSchema: () => SchemaFile;
  newId: () => string;
}

/** A connection dragged between two points of the nodes (of one node too) is one `addEdge` of the generic type; one that cannot be an edge sends nothing. */
export function handleConnect(connection: ConnectionLike, deps: ConnectDeps): void {
  if (!canConnect(deps.getSchema(), connection)) return;
  createCommandRunner(
    deps.dispatch,
    deps.onRejected,
  )({
    type: 'addEdge',
    args: {
      id: deps.newId(),
      type: NEW_EDGE_TYPE,
      from: connection.source,
      to: connection.target,
    },
  });
}

/** Where a connection drag ended, as far as the sheet needs it. */
export interface ConnectionEnd {
  /** The node the drag started at; null when React Flow reports no connection. */
  from: string | null;
  /** The drag ended on a connection point or inside its pull radius: `onConnect` has handled it (or refused it). */
  onHandle: boolean;
  /** The node under the pointer, null over the empty sheet. */
  over: string | null;
}

/**
 * A drag released over the body of a node, away from every connection point, joins the two nodes
 * like a drop on a point does. A drop on a point is left to `onConnect`, so one drag is never two
 * edges; the node itself does not take its own body, and what `canConnect` refuses stays refused.
 */
export function handleConnectionEnd(end: ConnectionEnd, deps: ConnectDeps): void {
  if (end.onHandle || end.from === null || end.over === null || end.over === end.from) return;
  handleConnect({ source: end.from, target: end.over }, deps);
}
