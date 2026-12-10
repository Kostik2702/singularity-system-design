import { edgeWaypoints, samePoints, type SchemaFile } from '../../model';
import {
  addEdge,
  addNode,
  moveNodes,
  removeEdges,
  removeNodes,
  renameSchema,
  setEdgeWaypoints,
  updateEdge,
  updateNode,
  type AddEdgeArgs,
  type AddNodeArgs,
  type EdgePatch,
  type NodeMove,
  type NodePatch,
} from '../../model/ops';
import type { MergePolicy } from './history';

/** One command per model operation; the fields repeat the operation's arguments after `draft`. */
export type EditorCommand =
  | { type: 'addNode'; args: AddNodeArgs }
  | { type: 'updateNode'; id: string; patch: NodePatch }
  | { type: 'moveNodes'; moves: readonly NodeMove[] }
  | { type: 'removeNodes'; ids: readonly string[] }
  | { type: 'addEdge'; args: AddEdgeArgs }
  | { type: 'updateEdge'; id: string; patch: EdgePatch }
  | { type: 'removeEdges'; ids: readonly string[] }
  | { type: 'removeSelection'; nodes: readonly string[]; edges: readonly string[] }
  | { type: 'renameSchema'; name: string }
  /** The whole new list of bend points of one edge; `[]` removes all of them. */
  | { type: 'setEdgeWaypoints'; id: string; waypoints: ReturnType<typeof edgeWaypoints> };

/** How a command was issued; it is not part of the command and never reaches the saved schema. */
export interface DispatchOptions {
  /**
   * A `moveNodes` that came from arrow keys: presses in a row on the same nodes share one history
   * entry. A mouse drag leaves it out and stays one entry per gesture. Ignored by other commands.
   */
  keyboard?: boolean;
  /**
   * A `setEdgeWaypoints` that belongs to one handle drag. The canvas makes up a fresh id when the
   * pointer goes down on a handle (any string, never reused by the next drag: a counter or a
   * nanoid) and passes the same id with every `setEdgeWaypoints` until the pointer is released.
   * Commands with the same gesture id on the same edge share one history entry, so one undo goes
   * back to the waypoints from before the drag and one redo to where it ended. A new drag takes a
   * new id and stays a separate entry, also on the same edge. Without it every command is its own
   * entry (adding or deleting a bend point by a click is one command and needs no gesture). The
   * entry is closed by a new gesture id, another edge, any other command, undo and replaceSchema; a
   * pause inside the drag does not close it (MERGE_WINDOW_MS does not apply to gestures), nor does
   * markSaved, so an autosave in the middle of a drag leaves it one entry. Ignored by other
   * commands.
   */
  gesture?: string;
}

/** Immer recipe body: runs the model operation on the draft. A ModelError leaves the draft untouched. */
export function applyCommand(draft: SchemaFile, command: EditorCommand): void {
  switch (command.type) {
    case 'addNode':
      return addNode(draft, command.args);
    case 'updateNode':
      return updateNode(draft, command.id, command.patch);
    case 'moveNodes':
      return moveNodes(draft, command.moves);
    case 'removeNodes':
      // `removeNodes` assigns a fresh (equal) array even for no ids, which Immer records as a patch
      if (command.ids.length === 0) return;
      return removeNodes(draft, command.ids);
    case 'addEdge':
      return addEdge(draft, command.args);
    case 'updateEdge':
      return updateEdge(draft, command.id, command.patch);
    case 'removeEdges':
      if (command.ids.length === 0) return;
      return removeEdges(draft, command.ids);
    case 'removeSelection':
      // Edges first: they are all checked while still in the schema, including the ones that go
      // with a removed node anyway. Any failure throws out of the one recipe, so nothing is applied.
      if (command.nodes.length === 0 && command.edges.length === 0) return;
      removeEdges(draft, command.edges);
      return removeNodes(draft, command.nodes);
    case 'renameSchema':
      return renameSchema(draft, command.name);
    case 'setEdgeWaypoints': {
      // Equal points would still be recorded as a replaced array: no history entry, no dirty flag.
      // An unknown edge goes to the model, which reports it.
      if (
        draft.edges.some((e) => e.id === command.id) &&
        samePoints(edgeWaypoints(draft, command.id), command.waypoints)
      ) {
        return;
      }
      return setEdgeWaypoints(draft, command.id, command.waypoints);
    }
  }
}

/** The only patch key that carries a value, or null when there are none or several. */
function singleField(patch: object): string | null {
  const keys = Object.entries(patch)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key);
  return keys.length === 1 ? (keys[0] ?? null) : null;
}

/**
 * Two consecutive commands may share one history entry only if their keys are equal:
 * same field of the same element, the same set of nodes moved from the keyboard, or the waypoints
 * of the same edge within one drag gesture. `gesture` marks the events of one drag: its entry stays
 * open however long the pause between two events is, so the merge window of the history does not
 * apply to it. null = never merges (a mouse move, add/remove, multi-field patches, waypoints
 * outside a gesture).
 */
export function mergePolicy(
  command: EditorCommand,
  options: DispatchOptions = {},
): MergePolicy | null {
  switch (command.type) {
    case 'updateNode': {
      const field = singleField(command.patch);
      return field === null ? null : merging(['node', command.id, field]);
    }
    case 'updateEdge': {
      const field = singleField(command.patch);
      return field === null ? null : merging(['edge', command.id, field]);
    }
    case 'renameSchema':
      return merging(['schema', 'name']);
    case 'moveNodes':
      return options.keyboard === true
        ? merging(['nodes', 'keyboard-move', [...new Set(command.moves.map((m) => m.id))].sort()])
        : null;
    case 'setEdgeWaypoints':
      return options.gesture === undefined
        ? null
        : merging(['edge', command.id, 'waypoints-drag', options.gesture], true);
    default:
      return null;
  }
}

function merging(key: readonly unknown[], gesture = false): MergePolicy {
  return { key: JSON.stringify(key), gesture };
}

/** The merge key of `mergePolicy`, or null when the command never merges. */
export function mergeKey(command: EditorCommand, options: DispatchOptions = {}): string | null {
  return mergePolicy(command, options)?.key ?? null;
}

/** True for a command of a drag gesture. */
export function isGestureCommand(command: EditorCommand, options: DispatchOptions = {}): boolean {
  return mergePolicy(command, options)?.gesture ?? false;
}

/** The ids of the selected nodes and edges. */
export interface EditorSelection {
  nodes: string[];
  edges: string[];
}

/** What a delete acts on: the ids that are selected. */
export type DeleteTarget = Readonly<EditorSelection>;

/**
 * Delete / Backspace and the inspector's delete button. Edges of the removed nodes go with the nodes
 * in the model, so only the other selected edges are sent on their own (ids the schema does not
 * have are skipped). Nodes only and edges only keep their own `removeNodes` / `removeEdges`; a mix
 * of both is one `removeSelection`, so it is one history entry and one undo brings back the nodes
 * (with their edges) and the edges that were selected on their own.
 */
export function deleteSelection(
  schema: SchemaFile,
  target: DeleteTarget,
  send: (command: EditorCommand) => void,
): void {
  const doomed = new Set(target.nodes);
  const own = new Set(
    schema.edges
      .filter((edge) => !doomed.has(edge.from.node) && !doomed.has(edge.to.node))
      .map((edge) => edge.id),
  );
  const edges = target.edges.filter((id) => own.has(id));
  const nodes = [...target.nodes];
  if (nodes.length > 0 && edges.length > 0) send({ type: 'removeSelection', nodes, edges });
  else if (edges.length > 0) send({ type: 'removeEdges', ids: edges });
  else if (nodes.length > 0) send({ type: 'removeNodes', ids: nodes });
}
