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
  reverseEdgeContracts,
  setContractValue,
  type ContractsFile,
  type SchemaGraph,
} from '../../model/contracts';
import {
  registerContractCommands,
  registerContractReversal,
  type ContractCommand,
} from './commands';
import { assertContractValue, assertContractValueType } from './contract-values';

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
      return addContract(draft, graph, command);
    case 'setContractValue':
      checkContractValue(draft, command);
      return setContractValue(draft, graph, command);
    case 'removeContract':
      return removeContract(draft, graph, command);
    case 'duplicateContract':
      return duplicateContract(draft, graph, command);
    case 'moveContract':
      return moveContract(draft, graph, command);
    case 'addContractPart':
      return addContractPart(draft, graph, command);
    case 'removeContractPart':
      return removeContractPart(draft, graph, command);
    case 'moveContractPart':
      return moveContractPart(draft, graph, command);
    case 'joinQueueMessage':
      return joinQueueMessage(draft, graph, command);
    case 'attachQueueMessage':
      return attachQueueMessage(draft, graph, command);
    default:
      return unreachable(command);
  }
}

/**
 * The contents of a list or an object are judged by the form of the contract the path points into; a contract
 * that is not found (or an edge that is no own key of the document) keeps the check of the type alone, and the
 * operation refuses with its own code. Own keys only: an edge named like a key of `Object.prototype` is not found.
 */
function checkContractValue(
  draft: ContractsFile,
  command: Extract<ContractCommand, { type: 'setContractValue' }>,
): void {
  const list = Object.hasOwn(draft.edges, command.edgeId)
    ? (draft.edges[command.edgeId] as { id?: unknown; form?: string }[])
    : undefined;
  const contract = list?.find(
    (c) => typeof c === 'object' && c !== null && c.id === command.contractId,
  );
  if (contract === undefined) assertContractValueType(command.path, command.value);
  else assertContractValue(command.path, command.value, contract.form);
}

// Registration is the effect of loading this module: the contracts chunk of the session imports it first.
registerContractCommands(applyContractCommandBody);
registerContractReversal((draft, graph, edgeId) => reverseEdgeContracts(draft, graph, { edgeId }));
