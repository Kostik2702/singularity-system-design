import { edgeWaypoints, samePoints, type SchemaFile } from '../../model';
import type {
  Contract,
  ContractPath,
  ContractsFile,
  QueueRole,
  SchemaGraph,
} from '../../model/contracts/light';
import {
  addEdge,
  addNode,
  moveNodes,
  removeEdges,
  removeNodes,
  renameSchema,
  reverseEdge,
  setEdgeWaypoints,
  updateEdge,
  updateNode,
  ModelError,
  type AddEdgeArgs,
  type AddNodeArgs,
  type EdgePatch,
  type NodeMove,
  type NodePatch,
} from '../../model/ops';
import type { MergePolicy } from './history';

/** One command per model operation; the fields repeat the operation's arguments after `draft`. */
export type SchemaCommand =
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

/**
 * One command per operation of the contracts model; the fields repeat the operation's arguments after
 * `draft` and `graph`. It changes the contracts document and, through `syncContractCounts`, the index of
 * the edges it touched; it is refused (`contracts_unavailable`) while the document is not `ready`.
 */
export type ContractCommand =
  | { type: 'addContract'; edgeId: string; contract: Contract; after?: string }
  | {
      type: 'setContractValue';
      edgeId: string;
      contractId: string;
      path: ContractPath;
      /** Of the type of the key at `path`; any other is refused (`invalid_path`). */
      value: unknown;
    }
  | { type: 'removeContract'; edgeId: string; contractId: string }
  | {
      type: 'duplicateContract';
      edgeId: string;
      contractId: string;
      newId: string;
      titleSuffix: string;
      queueNameSuffix: string;
    }
  | { type: 'moveContract'; edgeId: string; contractId: string; to: number }
  | {
      type: 'addContractPart';
      edgeId: string;
      contractId: string;
      path: ContractPath;
      part: { id: string };
    }
  | {
      type: 'removeContractPart';
      edgeId: string;
      contractId: string;
      path: ContractPath;
      /** The id of the part, or its place in the list for a repeat of an id. */
      partId: string | number;
    }
  | {
      type: 'moveContractPart';
      edgeId: string;
      contractId: string;
      path: ContractPath;
      partId: string | number;
      to: number;
    }
  | {
      type: 'joinQueueMessage';
      edgeId: string;
      contractId: string;
      /** The name or the channel, renamed in the same step; without it the message stays as it is named. */
      path?: ContractPath;
      value?: unknown;
    }
  | {
      type: 'attachQueueMessage';
      edgeId: string;
      newId: string;
      source: { edgeId: string; contractId: string };
      role: QueueRole;
    };

/**
 * One command that changes the schema and the contracts in one step (the reversal of an edge, FR-138). Not a
 * `SchemaCommand`: those never touch the contracts document (CT-07). It never merges (`mergePolicy` is null).
 * It is refused (`contracts_unavailable`) while the document is not `ready`, whatever the index of the edge says;
 * an edge with no records in the document makes a step of the schema alone.
 */
export type LinkedCommand = { type: 'reverseEdge'; id: string };

export type EditorCommand = SchemaCommand | ContractCommand | LinkedCommand;

// A record over the union: a new contract command that is not listed here does not compile (Р-04).
const CONTRACT_COMMAND_TYPES: Record<ContractCommand['type'], true> = {
  addContract: true,
  setContractValue: true,
  removeContract: true,
  duplicateContract: true,
  moveContract: true,
  addContractPart: true,
  removeContractPart: true,
  moveContractPart: true,
  joinQueueMessage: true,
  attachQueueMessage: true,
};

export function isContractCommand(command: EditorCommand): command is ContractCommand {
  return Object.hasOwn(CONTRACT_COMMAND_TYPES, command.type);
}

export function isLinkedCommand(command: EditorCommand): command is LinkedCommand {
  return command.type === 'reverseEdge';
}

function unreachable(command: never): never {
  throw new Error(`Unhandled command ${JSON.stringify(command)}`);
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

/** Immer recipe body: runs the model operation on the draft. A ModelError leaves the draft untouched. */
export function applyCommand(draft: SchemaFile, command: SchemaCommand): void {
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
    default:
      return unreachable(command);
  }
}

/** The body of the contract commands: the chunk of the contracts registers it (`./contract-commands`). */
type ContractApplier = (draft: ContractsFile, graph: SchemaGraph, command: ContractCommand) => void;
let contractApplier: ContractApplier | null = null;

/**
 * The operations of the contracts model are not in the first load (NFR-07): the lazy chunk that makes the
 * document `ready` registers them when it is evaluated, so no command reaches an empty registry.
 */
export function registerContractCommands(applier: ContractApplier): void {
  contractApplier = applier;
}

/**
 * Immer recipe body over the draft of the contracts document; the schema is read only. A ModelError
 * leaves the draft untouched (the operations check before the first write); an empty registry is one too.
 */
export function applyContractCommand(
  draft: ContractsFile,
  graph: SchemaGraph,
  command: ContractCommand,
): void {
  if (contractApplier === null) {
    throw new ModelError('contracts_unavailable', 'The contract commands are not loaded');
  }
  contractApplier(draft, graph, command);
}

/** The body of the contracts half of a linked step: the chunk of the contracts registers it too. */
type ContractReversalApplier = (draft: ContractsFile, graph: SchemaGraph, edgeId: string) => void;
let contractReversal: ContractReversalApplier | null = null;

export function registerContractReversal(applier: ContractReversalApplier): void {
  contractReversal = applier;
}

/** The schema half of a linked step. A ModelError leaves the draft untouched. */
export function applyLinkedSchema(draft: SchemaFile, command: LinkedCommand): void {
  reverseEdge(draft, command.id);
}

/**
 * The contracts half of a linked step, over the draft of the document and the schema AFTER the schema half. A
 * ModelError leaves the draft untouched (the operation checks every contract before the first write); an empty
 * registry is one too.
 */
export function applyContractReversal(
  draft: ContractsFile,
  graph: SchemaGraph,
  command: LinkedCommand,
): void {
  if (contractReversal === null) {
    throw new ModelError('contracts_unavailable', 'The contract commands are not loaded');
  }
  contractReversal(draft, graph, command.id);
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
    // typing into one field of one contract; another field or contract is a new entry
    case 'setContractValue':
      return merging(['contract', command.edgeId, command.contractId, command.path]);
    case 'moveNodes':
      return options.keyboard === true
        ? merging(['nodes', 'keyboard-move', [...new Set(command.moves.map((m) => m.id))].sort()])
        : null;
    case 'setEdgeWaypoints':
      if (options.gesture !== undefined) {
        return merging(['edge', command.id, 'waypoints-drag', options.gesture], true);
      }
      return options.arrowBend === undefined
        ? null
        : merging(['edge', command.id, 'waypoints-keyboard', options.arrowBend]);
    default:
      return null;
  }
}

function merging(key: readonly unknown[], gesture = false): MergePolicy {
  return { key: JSON.stringify(key), gesture };
}

/** The ids of the selected nodes and edges. */
export interface EditorSelection {
  nodes: string[];
  edges: string[];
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
