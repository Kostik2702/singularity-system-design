import type { SCHEMA_COMMAND } from '@/common/constants/editor/schema-command';
import type {
  AddEdgeArgs,
  AddNodeArgs,
  EdgePatch,
  NodeMove,
  NodePatch,
} from '@/common/types/model/operation-args';
import type { Position, SchemaFile } from '@/common/types/model/schema/schema';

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

export type SchemaCommandByType = {
  [Command in SchemaCommand as Command['type']]: Command;
};

/** What each schema command does to the draft: a command that is not listed does not compile. */
export type SchemaApplierTable = {
  [Type in keyof SchemaCommandByType]: (
    draft: SchemaFile,
    command: SchemaCommandByType[Type],
  ) => void;
};

export interface AddNodeCommand {
  type: typeof SCHEMA_COMMAND.addNode;
  args: AddNodeArgs;
}

export interface UpdateNodeCommand {
  type: typeof SCHEMA_COMMAND.updateNode;
  id: string;
  patch: NodePatch;
}

export interface MoveNodesCommand {
  type: typeof SCHEMA_COMMAND.moveNodes;
  moves: readonly NodeMove[];
}

export interface RemoveNodesCommand {
  type: typeof SCHEMA_COMMAND.removeNodes;
  ids: readonly string[];
}

export interface AddEdgeCommand {
  type: typeof SCHEMA_COMMAND.addEdge;
  args: AddEdgeArgs;
}

export interface UpdateEdgeCommand {
  type: typeof SCHEMA_COMMAND.updateEdge;
  id: string;
  patch: EdgePatch;
}

export interface RemoveEdgesCommand {
  type: typeof SCHEMA_COMMAND.removeEdges;
  ids: readonly string[];
}

export interface RemoveSelectionCommand {
  type: typeof SCHEMA_COMMAND.removeSelection;
  nodes: readonly string[];
  edges: readonly string[];
}

export interface RenameSchemaCommand {
  type: typeof SCHEMA_COMMAND.renameSchema;
  name: string;
}

/** The whole new list of bend points of one edge; `[]` removes all of them. */
export interface SetEdgeWaypointsCommand {
  type: typeof SCHEMA_COMMAND.setEdgeWaypoints;
  id: string;
  waypoints: readonly Position[];
}
