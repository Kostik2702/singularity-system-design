import { SCHEMA_COMMAND } from '../../common/constants/editor/schema-command';
import { CONTRACT_COMMAND } from '../../common/constants/editor/contract-command';
import { LINKED_COMMAND } from '../../common/constants/editor/linked-command';
import type {
  ContractApplier,
  ContractCommand,
  ContractReversalApplier,
} from '../../common/types/editor/contract-commands';
import type { EditorCommand, LinkedCommand } from '../../common/types/editor/editor-command';
import type { DeleteTarget } from '../../common/types/editor/editor-selection';
import type {
  RemoveEdgesCommand,
  RemoveNodesCommand,
  RemoveSelectionCommand,
  SchemaApplierTable,
  SchemaCommand,
  SchemaCommandByType,
  SetEdgeWaypointsCommand,
} from '../../common/types/editor/schema-commands';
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

export { mergePolicy } from './merge-policy';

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

const SCHEMA_APPLIERS: SchemaApplierTable = {
  [SCHEMA_COMMAND.addNode]: (draft, command) => addNode(draft, command.args),
  [SCHEMA_COMMAND.updateNode]: (draft, command) => updateNode(draft, command.id, command.patch),
  [SCHEMA_COMMAND.moveNodes]: (draft, command) => moveNodes(draft, command.moves),
  [SCHEMA_COMMAND.removeNodes]: removeListedNodes,
  [SCHEMA_COMMAND.addEdge]: (draft, command) => addEdge(draft, command.args),
  [SCHEMA_COMMAND.updateEdge]: (draft, command) => updateEdge(draft, command.id, command.patch),
  [SCHEMA_COMMAND.removeEdges]: removeListedEdges,
  [SCHEMA_COMMAND.removeSelection]: removeSelected,
  [SCHEMA_COMMAND.renameSchema]: (draft, command) => renameSchema(draft, command.name),
  [SCHEMA_COMMAND.setEdgeWaypoints]: replaceWaypoints,
};

/** Immer recipe body: runs the model operation on the draft. A ModelError leaves the draft untouched. */
export function applyCommand(draft: SchemaFile, command: SchemaCommand): void {
  if (typeof command.type !== 'string' || !Object.hasOwn(SCHEMA_APPLIERS, command.type)) {
    throwUnhandled(command);
  }

  applyByType(draft, command.type, command);
}

/** The types rule this out, a command built past them does not: `{ type: 'toString' }` must not pass for one. */
export function throwUnhandled(command: object): never {
  throw new Error(`Unhandled command ${JSON.stringify(command)}`);
}

function applyByType<Type extends SchemaCommand['type']>(
  draft: SchemaFile,
  type: Type,
  command: SchemaCommandByType[Type],
): void {
  const apply: SchemaApplierTable[Type] = SCHEMA_APPLIERS[type];

  apply(draft, command);
}

function removeListedNodes(draft: SchemaFile, command: RemoveNodesCommand): void {
  // `removeNodes` assigns a fresh (equal) array even for no ids, which Immer records as a patch
  if (command.ids.length === 0) {
    return;
  }

  removeNodes(draft, command.ids);
}

function removeListedEdges(draft: SchemaFile, command: RemoveEdgesCommand): void {
  if (command.ids.length === 0) {
    return;
  }

  removeEdges(draft, command.ids);
}

function removeSelected(draft: SchemaFile, command: RemoveSelectionCommand): void {
  if (command.nodes.length === 0 && command.edges.length === 0) {
    return;
  }

  // Edges first: they are all checked while still in the schema, including the ones that go
  // with a removed node anyway. Any failure throws out of the one recipe, so nothing is applied.
  removeEdges(draft, command.edges);
  removeNodes(draft, command.nodes);
}

function replaceWaypoints(draft: SchemaFile, command: SetEdgeWaypointsCommand): void {
  // Equal points would still be recorded as a replaced array: no history entry, no dirty flag.
  // An unknown edge goes to the model, which reports it.
  if (hasSameWaypoints(draft, command)) {
    return;
  }

  setEdgeWaypoints(draft, command.id, command.waypoints);
}

function hasSameWaypoints(draft: SchemaFile, command: SetEdgeWaypointsCommand): boolean {
  return (
    draft.edges.some((edge) => edge.id === command.id) &&
    samePoints(edgeWaypoints(draft, command.id), command.waypoints)
  );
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
