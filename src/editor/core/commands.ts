import { SCHEMA_COMMAND } from '../../common/constants/editor/schema-command';
import { CONTRACT_COMMAND } from '../../common/constants/editor/contract-command';
import { LINKED_COMMAND } from '../../common/constants/editor/linked-command';
import type {
  ContractApplier,
  ContractCommand,
  ContractReversalApplier,
} from '../../common/types/editor/contract-commands';
import type {
  DispatchOptions,
  EditorCommand,
  LinkedCommand,
} from '../../common/types/editor/editor-command';
import type { DeleteTarget } from '../../common/types/editor/editor-selection';
import type { MergePolicy } from '../../common/types/editor/history';
import type { SchemaCommand } from '../../common/types/editor/schema-commands';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '../../common/types/model/contracts/selection';
import type { SchemaFile } from '../../common/types/model/schema/schema';
import { MODEL_OP_ERROR } from '../../common/constants/model/model-op-error';
import { edgeWaypoints, samePoints } from '../../model';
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
} from '../../model/ops';

// A record over the union: a new contract command that is not listed here does not compile (Р-04).
const CONTRACT_COMMAND_TYPES: Record<ContractCommand['type'], true> = {
  [CONTRACT_COMMAND.addContract]: true,
  [CONTRACT_COMMAND.setContractValue]: true,
  [CONTRACT_COMMAND.removeContract]: true,
  [CONTRACT_COMMAND.duplicateContract]: true,
  [CONTRACT_COMMAND.moveContract]: true,
  [CONTRACT_COMMAND.addContractPart]: true,
  [CONTRACT_COMMAND.removeContractPart]: true,
  [CONTRACT_COMMAND.moveContractPart]: true,
  [CONTRACT_COMMAND.joinQueueMessage]: true,
  [CONTRACT_COMMAND.attachQueueMessage]: true,
};

export function isContractCommand(command: EditorCommand): command is ContractCommand {
  return Object.hasOwn(CONTRACT_COMMAND_TYPES, command.type);
}

export function isLinkedCommand(command: EditorCommand): command is LinkedCommand {
  return command.type === LINKED_COMMAND.reverseEdge;
}

function unreachable(command: never): never {
  throw new Error(`Unhandled command ${JSON.stringify(command)}`);
}

/** Immer recipe body: runs the model operation on the draft. A ModelError leaves the draft untouched. */
export function applyCommand(draft: SchemaFile, command: SchemaCommand): void {
  switch (command.type) {
    case SCHEMA_COMMAND.addNode:
      return addNode(draft, command.args);
    case SCHEMA_COMMAND.updateNode:
      return updateNode(draft, command.id, command.patch);
    case SCHEMA_COMMAND.moveNodes:
      return moveNodes(draft, command.moves);
    case SCHEMA_COMMAND.removeNodes:
      // `removeNodes` assigns a fresh (equal) array even for no ids, which Immer records as a patch
      if (command.ids.length === 0) {
        return;
      }

      return removeNodes(draft, command.ids);
    case SCHEMA_COMMAND.addEdge:
      return addEdge(draft, command.args);
    case SCHEMA_COMMAND.updateEdge:
      return updateEdge(draft, command.id, command.patch);
    case SCHEMA_COMMAND.removeEdges:
      if (command.ids.length === 0) {
        return;
      }

      return removeEdges(draft, command.ids);
    case SCHEMA_COMMAND.removeSelection:
      // Edges first: they are all checked while still in the schema, including the ones that go
      // with a removed node anyway. Any failure throws out of the one recipe, so nothing is applied.
      if (command.nodes.length === 0 && command.edges.length === 0) {
        return;
      }

      removeEdges(draft, command.edges);

      return removeNodes(draft, command.nodes);
    case SCHEMA_COMMAND.renameSchema:
      return renameSchema(draft, command.name);
    case SCHEMA_COMMAND.setEdgeWaypoints: {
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
    throw new ModelError(
      MODEL_OP_ERROR.contractsUnavailable,
      'The contract commands are not loaded',
    );
  }

  contractApplier(draft, graph, command);
}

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
    throw new ModelError(
      MODEL_OP_ERROR.contractsUnavailable,
      'The contract commands are not loaded',
    );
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
    case SCHEMA_COMMAND.updateNode: {
      const field = singleField(command.patch);

      return field === null ? null : merging(['node', command.id, field]);
    }

    case SCHEMA_COMMAND.updateEdge: {
      const field = singleField(command.patch);

      return field === null ? null : merging(['edge', command.id, field]);
    }

    case SCHEMA_COMMAND.renameSchema:
      return merging(['schema', 'name']);
    // typing into one field of one contract; another field or contract is a new entry
    case CONTRACT_COMMAND.setContractValue:
      return merging(['contract', command.edgeId, command.contractId, command.path]);
    case SCHEMA_COMMAND.moveNodes:
      return options.keyboard === true
        ? merging(['nodes', 'keyboard-move', [...new Set(command.moves.map((m) => m.id))].sort()])
        : null;
    case SCHEMA_COMMAND.setEdgeWaypoints:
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

  if (nodes.length > 0 && edges.length > 0) {
    send({ type: SCHEMA_COMMAND.removeSelection, nodes, edges });
  } else if (edges.length > 0) {
    send({ type: SCHEMA_COMMAND.removeEdges, ids: edges });
  } else if (nodes.length > 0) {
    send({ type: SCHEMA_COMMAND.removeNodes, ids: nodes });
  }
}
