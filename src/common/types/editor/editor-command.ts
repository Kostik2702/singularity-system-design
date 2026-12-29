import type { LINKED_COMMAND } from '@/common/constants/editor/linked-command';
import type { ContractCommand } from './contract-commands';
import type { MergePolicy } from './history';
import type { SchemaCommand } from './schema-commands';

export type EditorCommand = SchemaCommand | ContractCommand | LinkedCommand;

export type EditorCommandByType = {
  [Command in EditorCommand as Command['type']]: Command;
};

/** By what each command type merges with the one before it (`mergePolicy`). */
export type MergePolicyTable = {
  [Type in keyof EditorCommandByType]: (
    command: EditorCommandByType[Type],
    options: DispatchOptions,
  ) => MergePolicy | null;
};

/**
 * One command that changes the schema and the contracts in one step (the reversal of an edge, FR-138). Not a
 * `SchemaCommand`: those never touch the contracts document (CT-07). It never merges (`mergePolicy` is null).
 * It is refused (`contracts_unavailable`) while the document is not `ready`, whatever the index of the edge says;
 * an edge with no records in the document makes a step of the schema alone.
 */
export type LinkedCommand = ReverseEdgeCommand;

export interface ReverseEdgeCommand {
  type: typeof LINKED_COMMAND.reverseEdge;
  id: string;
}

/** How a command was issued; it is not part of the command and never reaches the saved schema. */
export interface DispatchOptions {
  /**
   * A `moveNodes` that came from arrow keys: presses in a row on the same nodes share one history
   * entry. A mouse drag leaves it out and stays one entry per gesture. Ignored by other commands,
   * also by `setEdgeWaypoints`: the arrow keys on a bend handle say `arrowBend`.
   */
  keyboard?: boolean;
  /**
   * A `setEdgeWaypoints` made by an arrow key on a bend handle: the index of that bend (0 is the
   * first one). Presses in a row on the same bend of the same edge share one history entry, within
   * the merge window and until `markSaved`, like the arrow presses on nodes. Ignored with a
   * `gesture`, and by other commands.
   */
  arrowBend?: number;
  /**
   * A `setEdgeWaypoints` that belongs to one handle drag. The canvas makes up a fresh id when the
   * pointer goes down on a handle (any string, never reused by the next drag: a counter or a
   * nanoid) and passes the same id with every `setEdgeWaypoints` until the pointer is released.
   * Commands with the same gesture id on the same edge share one history entry, so one undo goes
   * back to the waypoints from before the drag and one redo to where it ended. A new drag takes a
   * new id and stays a separate entry, also on the same edge. Without it and without `arrowBend`
   * every command is its own entry (adding or deleting a bend point by a click is one command and
   * needs neither). The
   * entry is closed by a new gesture id, another edge, any other command, undo and replaceSchema; a
   * pause inside the drag does not close it (MERGE_WINDOW_MS does not apply to gestures), nor does
   * markSaved, so an autosave in the middle of a drag leaves it one entry. Ignored by other
   * commands.
   */
  gesture?: string;
}
