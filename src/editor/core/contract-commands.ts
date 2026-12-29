import { CONTRACT_COMMAND } from '../../common/constants/editor/contract-command';
import type { ContractPath } from '../../common/types/model/contracts/contract-path';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '../../common/types/model/contracts/selection';
import type {
  AddContractCommand,
  AddContractPartCommand,
  ContractCommand,
} from '../../common/types/editor/contract-commands';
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
} from '../../model/contracts';
import { registerContractCommands, registerContractReversal } from './commands';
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
    case CONTRACT_COMMAND.addContract:
      checkContract(graph, command);

      return addContract(draft, graph, command);
    case CONTRACT_COMMAND.setContractValue:
      checkContractValue(draft, graph, command);

      return setContractValue(draft, graph, command);
    case CONTRACT_COMMAND.removeContract:
      return removeContract(draft, graph, command);
    case CONTRACT_COMMAND.duplicateContract:
      return duplicateContract(draft, graph, command);
    case CONTRACT_COMMAND.moveContract:
      return moveContract(draft, graph, command);
    case CONTRACT_COMMAND.addContractPart:
      checkContractPart(draft, graph, command);

      return addContractPart(draft, graph, command);
    case CONTRACT_COMMAND.removeContractPart:
      return removeContractPart(draft, graph, command);
    case CONTRACT_COMMAND.moveContractPart:
      return moveContractPart(draft, graph, command);
    case CONTRACT_COMMAND.joinQueueMessage:
      if (command.path !== undefined) {
        checkContractValue(draft, graph, { ...command, path: command.path });
      }

      return joinQueueMessage(draft, graph, command);
    case CONTRACT_COMMAND.attachQueueMessage:
      return attachQueueMessage(draft, graph, command);
    default:
      return unreachable(command);
  }
}

/** A contract is judged only for an edge of the schema: without one the model refuses with `not_found`. */
function checkContract(graph: SchemaGraph, command: AddContractCommand): void {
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
  if (!graph.edges.some((e) => e.id === edgeId)) {
    return undefined;
  }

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

  if (contract === undefined) {
    assertContractValueType(command.path, command.value);
  } else {
    assertContractValue(command.path, command.value, contract.form);
  }
}

/** A new part and its path are judged only in a contract that is found, as the contents of a value are. */
function checkContractPart(
  draft: ContractsFile,
  graph: SchemaGraph,
  command: AddContractPartCommand,
): void {
  const contract = commandContract(draft, graph, command);

  if (contract !== undefined) {
    assertContractPart(command.path, command.part, contract.form);
  }
}

// Registration is the effect of loading this module: the contracts chunk of the session imports it first.
registerContractCommands(applyContractCommandBody);
registerContractReversal((draft, graph, edgeId) => reverseEdgeContracts(draft, graph, { edgeId }));
