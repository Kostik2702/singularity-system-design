import { CONTRACT_COMMAND } from '../../common/constants/editor/contract-command';
import { LINKED_COMMAND } from '../../common/constants/editor/linked-command';
import { SCHEMA_COMMAND } from '../../common/constants/editor/schema-command';
import type {
  DispatchOptions,
  EditorCommand,
  EditorCommandByType,
  MergePolicyTable,
} from '../../common/types/editor/editor-command';
import type { MergePolicy } from '../../common/types/editor/history';
import type {
  MoveNodesCommand,
  SetEdgeWaypointsCommand,
} from '../../common/types/editor/schema-commands';

// What each command type merges by: a command that is not listed does not compile.
const MERGE_BY_TYPE: MergePolicyTable = {
  [SCHEMA_COMMAND.updateNode]: (command) => mergingField('node', command.id, command.patch),
  [SCHEMA_COMMAND.updateEdge]: (command) => mergingField('edge', command.id, command.patch),
  [SCHEMA_COMMAND.renameSchema]: () => merging(['schema', 'name']),
  // typing into one field of one contract; another field or contract is a new entry
  [CONTRACT_COMMAND.setContractValue]: (command) =>
    merging(['contract', command.edgeId, command.contractId, command.path]),
  [SCHEMA_COMMAND.moveNodes]: mergingKeyboardMove,
  [SCHEMA_COMMAND.setEdgeWaypoints]: mergingWaypoints,
  [SCHEMA_COMMAND.addNode]: neverMerging,
  [SCHEMA_COMMAND.removeNodes]: neverMerging,
  [SCHEMA_COMMAND.addEdge]: neverMerging,
  [SCHEMA_COMMAND.removeEdges]: neverMerging,
  [SCHEMA_COMMAND.removeSelection]: neverMerging,
  [CONTRACT_COMMAND.addContract]: neverMerging,
  [CONTRACT_COMMAND.removeContract]: neverMerging,
  [CONTRACT_COMMAND.duplicateContract]: neverMerging,
  [CONTRACT_COMMAND.moveContract]: neverMerging,
  [CONTRACT_COMMAND.addContractPart]: neverMerging,
  [CONTRACT_COMMAND.removeContractPart]: neverMerging,
  [CONTRACT_COMMAND.moveContractPart]: neverMerging,
  [CONTRACT_COMMAND.joinQueueMessage]: neverMerging,
  [CONTRACT_COMMAND.attachQueueMessage]: neverMerging,
  [LINKED_COMMAND.reverseEdge]: neverMerging,
};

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
  if (!Object.hasOwn(MERGE_BY_TYPE, command.type)) {
    return null;
  }

  return mergeByType(command.type, command, options);
}

function mergeByType<Type extends EditorCommand['type']>(
  type: Type,
  command: EditorCommandByType[Type],
  options: DispatchOptions,
): MergePolicy | null {
  const merge: MergePolicyTable[Type] = MERGE_BY_TYPE[type];

  return merge(command, options);
}

function neverMerging(): null {
  return null;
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
    return mergingGesture(['edge', command.id, 'waypoints-drag', options.gesture]);
  }

  return options.arrowBend === undefined
    ? null
    : merging(['edge', command.id, 'waypoints-keyboard', options.arrowBend]);
}

function merging(key: readonly unknown[]): MergePolicy {
  return { key: JSON.stringify(key), gesture: false };
}

/** The key of the events of one drag: its entry stays open however long the pause between them. */
function mergingGesture(key: readonly unknown[]): MergePolicy {
  return { key: JSON.stringify(key), gesture: true };
}
