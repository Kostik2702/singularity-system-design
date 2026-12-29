import { CONTRACT_COMMAND } from '../../common/constants/editor/contract-command';
import { SCHEMA_COMMAND } from '../../common/constants/editor/schema-command';
import type { DispatchOptions, EditorCommand } from '../../common/types/editor/editor-command';
import type { MergePolicy } from '../../common/types/editor/history';
import type {
  MoveNodesCommand,
  SetEdgeWaypointsCommand,
} from '../../common/types/editor/schema-commands';

/**
 * Two consecutive commands may share one history entry only if their keys are equal:
 * same field of the same element, the same set of nodes moved from the keyboard, the waypoints
 * of the same edge within one drag gesture, or the same bend of an edge moved by the arrow keys.
 * `gesture` marks the events of one drag: its entry stays open however long the pause between two
 * events is, so the merge window of the history does not apply to it. null = never merges (a mouse
 * move, add/remove, multi-field patches, waypoints with neither a gesture nor an arrow bend).
 */
export function mergePolicy(
  command: EditorCommand,
  options: DispatchOptions = {},
): MergePolicy | null {
  switch (command.type) {
    case SCHEMA_COMMAND.updateNode:
      return mergingField('node', command.id, command.patch);
    case SCHEMA_COMMAND.updateEdge:
      return mergingField('edge', command.id, command.patch);
    case SCHEMA_COMMAND.renameSchema:
      return merging(['schema', 'name']);
    // typing into one field of one contract; another field or contract is a new entry
    case CONTRACT_COMMAND.setContractValue:
      return merging(['contract', command.edgeId, command.contractId, command.path]);
    case SCHEMA_COMMAND.moveNodes:
      return mergingKeyboardMove(command, options);
    case SCHEMA_COMMAND.setEdgeWaypoints:
      return mergingWaypoints(command, options);
    default:
      return null;
  }
}

/** The only patch key that carries a value, or null when there are none or several. */
function singleField(patch: object): string | null {
  const keys = Object.entries(patch)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key);

  return keys.length === 1 ? (keys[0] ?? null) : null;
}

function mergingField(element: 'node' | 'edge', id: string, patch: object): MergePolicy | null {
  const field = singleField(patch);

  return field === null ? null : merging([element, id, field]);
}

function mergingKeyboardMove(
  command: MoveNodesCommand,
  options: DispatchOptions,
): MergePolicy | null {
  if (options.keyboard !== true) {
    return null;
  }

  const moved = [...new Set(command.moves.map((move) => move.id))].sort();

  return merging(['nodes', 'keyboard-move', moved]);
}

function mergingWaypoints(
  command: SetEdgeWaypointsCommand,
  options: DispatchOptions,
): MergePolicy | null {
  if (options.gesture !== undefined) {
    return merging(['edge', command.id, 'waypoints-drag', options.gesture], true);
  }

  return options.arrowBend === undefined
    ? null
    : merging(['edge', command.id, 'waypoints-keyboard', options.arrowBend]);
}

function merging(key: readonly unknown[], gesture = false): MergePolicy {
  return { key: JSON.stringify(key), gesture };
}
