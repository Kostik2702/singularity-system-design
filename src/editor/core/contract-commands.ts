import {
  addContract,
  addContractPart,
  attachQueueMessage,
  duplicateContract,
  joinQueueMessage,
  moveContract,
  moveContractPart,
  removeContract,
  removeContractPart,
  REQUIRED_CONTRACT_KEYS,
  reverseEdgeContracts,
  setContractValue,
  type ContractPath,
  type ContractsFile,
  type SchemaGraph,
} from '../../model/contracts';
import { registerContractCommands, registerContractReversal } from './commands';
import type { ContractCommand } from '../../common/types/editor/contract-commands';
import {
  assertContract,
  assertContractPart,
  assertContractValue,
  assertContractValueType,
} from './contract-values';

function unreachable(command: never): never {
  throw new Error(`Unhandled command ${JSON.stringify(command)}`);
}

function applyContractCommandBody(
  draft: ContractsFile,
  graph: SchemaGraph,
  command: ContractCommand,
): void {
  switch (command.type) {
    case 'addContract':
      checkContract(graph, command);
      return addContract(draft, graph, command);
    case 'setContractValue':
      checkContractValue(draft, graph, command);
      return setContractValue(draft, graph, command);
    case 'removeContract':
      return removeContract(draft, graph, command);
    case 'duplicateContract':
      return duplicateContract(draft, graph, command);
    case 'moveContract':
      return moveContract(draft, graph, command);
    case 'addContractPart':
      checkContractPart(draft, graph, command);
      return addContractPart(draft, graph, command);
    case 'removeContractPart':
      return removeContractPart(draft, graph, command);
    case 'moveContractPart':
      return moveContractPart(draft, graph, command);
    case 'joinQueueMessage':
      if (command.path !== undefined) {
        checkContractValue(draft, graph, { ...command, path: command.path });
      }
      return joinQueueMessage(draft, graph, command);
    case 'attachQueueMessage':
      return attachQueueMessage(draft, graph, command);
    default:
      return unreachable(command);
  }
}

/** A contract is judged only for an edge of the schema: without one the model refuses with `not_found`. */
function checkContract(
  graph: SchemaGraph,
  command: Extract<ContractCommand, { type: 'addContract' }>,
): void {
  if (graph.edges.some((e) => e.id === command.edgeId)) {
    assertContract(command.contract, REQUIRED_CONTRACT_KEYS);
  }
}

/**
 * The contract the command points into, or undefined when the schema has no such edge or the document no such
 * contract (a record stays in the document after its edge is removed). Own keys only: an edge named like a key
 * of `Object.prototype` is not found.
 */
function commandContract(
  draft: ContractsFile,
  graph: SchemaGraph,
  { edgeId, contractId }: { edgeId: string; contractId: string },
): { form?: string } | undefined {
  if (!graph.edges.some((e) => e.id === edgeId)) return undefined;
  const list = Object.hasOwn(draft.edges, edgeId)
    ? (draft.edges[edgeId] as { id?: unknown; form?: string }[])
    : undefined;
  return list?.find((c) => typeof c === 'object' && c !== null && c.id === contractId);
}

/**
 * The contents of a list or an object are judged by the form of the contract the path points into; a contract
 * that is not found keeps the check of the type alone, and the operation refuses with its own code.
 */
function checkContractValue(
  draft: ContractsFile,
  graph: SchemaGraph,
  command: { edgeId: string; contractId: string; path: ContractPath; value?: unknown },
): void {
  const contract = commandContract(draft, graph, command);
  if (contract === undefined) assertContractValueType(command.path, command.value);
  else assertContractValue(command.path, command.value, contract.form);
}

/** A new part and its path are judged only in a contract that is found, as the contents of a value are. */
function checkContractPart(
  draft: ContractsFile,
  graph: SchemaGraph,
  command: Extract<ContractCommand, { type: 'addContractPart' }>,
): void {
  const contract = commandContract(draft, graph, command);
  if (contract !== undefined) assertContractPart(command.path, command.part, contract.form);
}

// Registration is the effect of loading this module: the contracts chunk of the session imports it first.
registerContractCommands(applyContractCommandBody);
registerContractReversal((draft, graph, edgeId) => reverseEdgeContracts(draft, graph, { edgeId }));
