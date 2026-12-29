import type { Position } from '../../../model';
import type { AddEdgeArgs, AddNodeArgs, EdgePatch, NodeMove, NodePatch } from '../../../model/ops';

/** One command per model operation; the fields repeat the operation's arguments after `draft`. */
export type SchemaCommand =
  | AddNodeCommand
  | UpdateNodeCommand
  | MoveNodesCommand
  | RemoveNodesCommand
  | AddEdgeCommand
  | UpdateEdgeCommand
  | RemoveEdgesCommand
  | RemoveSelectionCommand
  | RenameSchemaCommand
  | SetEdgeWaypointsCommand;

export interface AddNodeCommand {
  type: 'addNode';
  args: AddNodeArgs;
}

export interface UpdateNodeCommand {
  type: 'updateNode';
  id: string;
  patch: NodePatch;
}

export interface MoveNodesCommand {
  type: 'moveNodes';
  moves: readonly NodeMove[];
}

export interface RemoveNodesCommand {
  type: 'removeNodes';
  ids: readonly string[];
}

export interface AddEdgeCommand {
  type: 'addEdge';
  args: AddEdgeArgs;
}

export interface UpdateEdgeCommand {
  type: 'updateEdge';
  id: string;
  patch: EdgePatch;
}

export interface RemoveEdgesCommand {
  type: 'removeEdges';
  ids: readonly string[];
}

export interface RemoveSelectionCommand {
  type: 'removeSelection';
  nodes: readonly string[];
  edges: readonly string[];
}

export interface RenameSchemaCommand {
  type: 'renameSchema';
  name: string;
}

/** The whole new list of bend points of one edge; `[]` removes all of them. */
export interface SetEdgeWaypointsCommand {
  type: 'setEdgeWaypoints';
  id: string;
  waypoints: readonly Position[];
}
