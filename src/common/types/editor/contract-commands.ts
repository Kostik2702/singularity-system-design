import type {
  Contract,
  ContractPath,
  ContractsFile,
  QueueRole,
  SchemaGraph,
} from '../../../model/contracts/light';

/**
 * One command per operation of the contracts model; the fields repeat the operation's arguments after
 * `draft` and `graph`. It changes the contracts document and, through `syncContractCounts`, the index of
 * the edges it touched; it is refused (`contracts_unavailable`) while the document is not `ready`.
 */
export type ContractCommand =
  | AddContractCommand
  | SetContractValueCommand
  | RemoveContractCommand
  | DuplicateContractCommand
  | MoveContractCommand
  | AddContractPartCommand
  | RemoveContractPartCommand
  | MoveContractPartCommand
  | JoinQueueMessageCommand
  | AttachQueueMessageCommand;

export interface AddContractCommand {
  type: 'addContract';
  edgeId: string;
  contract: Contract;
  after?: string;
}

export interface SetContractValueCommand {
  type: 'setContractValue';
  edgeId: string;
  contractId: string;
  path: ContractPath;
  /** Of the type of the key at `path`; any other is refused (`invalid_path`). */
  value: unknown;
}

export interface RemoveContractCommand {
  type: 'removeContract';
  edgeId: string;
  contractId: string;
}

export interface DuplicateContractCommand {
  type: 'duplicateContract';
  edgeId: string;
  contractId: string;
  newId: string;
  titleSuffix: string;
  queueNameSuffix: string;
}

export interface MoveContractCommand {
  type: 'moveContract';
  edgeId: string;
  contractId: string;
  to: number;
}

export interface AddContractPartCommand {
  type: 'addContractPart';
  edgeId: string;
  contractId: string;
  path: ContractPath;
  part: NewContractPart;
}

export interface RemoveContractPartCommand {
  type: 'removeContractPart';
  edgeId: string;
  contractId: string;
  path: ContractPath;
  /** The id of the part, or its place in the list for a repeat of an id. */
  partId: string | number;
}

export interface MoveContractPartCommand {
  type: 'moveContractPart';
  edgeId: string;
  contractId: string;
  path: ContractPath;
  partId: string | number;
  to: number;
}

export interface JoinQueueMessageCommand {
  type: 'joinQueueMessage';
  edgeId: string;
  contractId: string;
  /** The name or the channel, renamed in the same step; without it the message stays as it is named. */
  path?: ContractPath;
  value?: unknown;
}

export interface AttachQueueMessageCommand {
  type: 'attachQueueMessage';
  edgeId: string;
  newId: string;
  source: ContractAddress;
  role: QueueRole;
}

/** One contract of one edge. */
export interface ContractAddress {
  edgeId: string;
  contractId: string;
}

/** A part to be added to a list of a contract; its other keys depend on the list. */
export interface NewContractPart {
  id: string;
}

/** The body of the contract commands: the chunk of the contracts registers it (`src/editor/core/contract-commands.ts`). */
export type ContractApplier = (
  draft: ContractsFile,
  graph: SchemaGraph,
  command: ContractCommand,
) => void;

/** The body of the contracts half of a linked step: the chunk of the contracts registers it too. */
export type ContractReversalApplier = (
  draft: ContractsFile,
  graph: SchemaGraph,
  edgeId: string,
) => void;
