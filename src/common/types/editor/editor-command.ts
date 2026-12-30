import type { LINKED_COMMAND } from '@/common/constants/editor/linked-command';
import type { ContractCommand } from './contract-commands';
import type { MergePolicy } from './history';
import type { SchemaCommand } from './schema-commands';

export type EditorCommand = SchemaCommand | ContractCommand | LinkedCommand;

export type EditorCommandByType = {
  [Command in EditorCommand as Command['type']]: Command;
};

export type MergePolicyTable = {
  [Type in keyof EditorCommandByType]: (
    command: EditorCommandByType[Type],
    options: DispatchOptions,
  ) => MergePolicy | null;
};

/**
 * Changes the schema and the contracts in one step, so it is not a `SchemaCommand`. It never merges,
 * and is refused (`contracts_unavailable`) while the document is not `ready`, whatever the index
 * of the edge says. An edge without records makes a step of the schema alone.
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
  isFromKeyboard?: boolean;
  /**
   * Index of the bend (0 is the first) that an arrow key moved. Presses in a row on that bend share one
   * history entry, within the merge window and until `markSaved`. Ignored with a `gesture` and by
   * commands other than `setEdgeWaypoints`.
   */
  arrowBend?: number;
  /**
   * One id for every `setEdgeWaypoints` of one handle drag, so that the drag is one history entry even
   * across a pause or an autosave. A new drag takes a new id.
   * See docs/code/core-types.md.
   */
  gesture?: string;
}
