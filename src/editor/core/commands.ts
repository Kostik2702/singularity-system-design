import type { SchemaFile } from '../../model';
import {
  addEdge,
  addNode,
  moveNodes,
  removeEdges,
  removeNodes,
  renameSchema,
  updateEdge,
  updateNode,
  type AddEdgeArgs,
  type AddNodeArgs,
  type EdgePatch,
  type NodeMove,
  type NodePatch,
} from '../../model/ops';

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
  | { type: 'renameSchema'; name: string };

/** How a command was issued; it is not part of the command and never reaches the saved schema. */
export interface DispatchOptions {
  /**
   * A `moveNodes` that came from arrow keys: presses in a row on the same nodes share one history
   * entry. A mouse drag leaves it out and stays one entry per gesture. Ignored by other commands.
   */
  keyboard?: boolean;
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
 * same field of the same element, or the same set of nodes moved from the keyboard. null = never
 * merges (a mouse move, add/remove, multi-field patches).
 */
export function mergeKey(command: EditorCommand, options: DispatchOptions = {}): string | null {
  switch (command.type) {
    case 'updateNode': {
      const field = singleField(command.patch);
      return field === null ? null : JSON.stringify(['node', command.id, field]);
    }
    case 'updateEdge': {
      const field = singleField(command.patch);
      return field === null ? null : JSON.stringify(['edge', command.id, field]);
    }
    case 'renameSchema':
      return JSON.stringify(['schema', 'name']);
    case 'moveNodes':
      return options.keyboard === true
        ? JSON.stringify([
            'nodes',
            'keyboard-move',
            [...new Set(command.moves.map((m) => m.id))].sort(),
          ])
        : null;
    default:
      return null;
  }
}

/** What a delete acts on: the ids that are selected. */
export interface DeleteTarget {
  nodes: readonly string[];
  edges: readonly string[];
}

/**
 * Delete / Backspace and the inspector's delete button. Edges of the removed nodes go with the nodes
 * in the model, so only the other selected edges are sent on their own (ids the schema does not
 * have are skipped). Nodes only and edges only keep their own `removeNodes` / `removeEdges`; a mix
 * of both is one `removeSelection`, so it is one history entry and one undo brings back the nodes
 * (with their edges) and the edges that were selected on their own. `send` returns false when the
 * editor rejected the command.
 */
export function deleteSelection(
  schema: SchemaFile,
  target: DeleteTarget,
  send: (command: EditorCommand) => boolean,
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
