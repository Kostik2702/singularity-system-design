import { CONTRACT_COMMAND } from '../../common/constants/editor/contract-command';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '../../common/types/model/contracts/selection';
import type {
  AddContractCommand,
  AddContractPartCommand,
  ContractApplierTable,
  ContractCommand,
  ContractCommandByType,
  ContractAddress,
  ContractDraftTarget,
  ContractValueTarget,
  JoinQueueMessageCommand,
  SetContractValueCommand,
  UncheckedContractHead,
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
import { registerContractCommands, registerContractReversal, throwUnhandled } from './commands';
import {
  assertContract,
  assertContractPart,
  assertContractValue,
  assertContractValueType,
} from './contract-values';

const CONTRACT_APPLIERS: ContractApplierTable = {
  [CONTRACT_COMMAND.addContract]: addCheckedContract,
  [CONTRACT_COMMAND.setContractValue]: setCheckedValue,
  [CONTRACT_COMMAND.removeContract]: removeContract,
  [CONTRACT_COMMAND.duplicateContract]: duplicateContract,
  [CONTRACT_COMMAND.moveContract]: moveContract,
  [CONTRACT_COMMAND.addContractPart]: addCheckedPart,
  [CONTRACT_COMMAND.removeContractPart]: removeContractPart,
  [CONTRACT_COMMAND.moveContractPart]: moveContractPart,
  [CONTRACT_COMMAND.joinQueueMessage]: joinCheckedMessage,
  [CONTRACT_COMMAND.attachQueueMessage]: attachQueueMessage,
};

function applyContractCommandBody(
  draft: ContractsFile,
  graph: SchemaGraph,
  command: ContractCommand,
): void {
  if (typeof command.type !== 'string' || !Object.hasOwn(CONTRACT_APPLIERS, command.type)) {
    throwUnhandled(command);
  }

  applyByType({ draft, graph }, command.type, command);
}

function applyByType<Type extends ContractCommand['type']>(
  { draft, graph }: ContractDraftTarget,
  type: Type,
  command: ContractCommandByType[Type],
): void {
  const apply: ContractApplierTable[Type] = CONTRACT_APPLIERS[type];

  apply(draft, graph, command);
}

function addCheckedContract(
  draft: ContractsFile,
  graph: SchemaGraph,
  command: AddContractCommand,
): void {
  checkContract(graph, command);
  addContract(draft, graph, command);
}

function setCheckedValue(
  draft: ContractsFile,
  graph: SchemaGraph,
  command: SetContractValueCommand,
): void {
  checkContractValue(draft, graph, command);
  setContractValue(draft, graph, command);
}

function addCheckedPart(
  draft: ContractsFile,
  graph: SchemaGraph,
  command: AddContractPartCommand,
): void {
  checkContractPart(draft, graph, command);
  addContractPart(draft, graph, command);
}

/** The name or the channel that comes with the message is judged as a value typed into it. */
function joinCheckedMessage(
  draft: ContractsFile,
  graph: SchemaGraph,
  command: JoinQueueMessageCommand,
): void {
  if (command.path !== undefined) {
    checkContractValue(draft, graph, { ...command, path: command.path });
  }

  joinQueueMessage(draft, graph, command);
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
  { edgeId, contractId }: ContractAddress,
): Pick<UncheckedContractHead, 'form'> | undefined {
  if (!graph.edges.some((e) => e.id === edgeId)) {
    return undefined;
  }

  const list = Object.hasOwn(draft.edges, edgeId)
    ? (draft.edges[edgeId] as UncheckedContractHead[])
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
  command: ContractValueTarget,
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
