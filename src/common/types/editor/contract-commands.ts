import type { CONTRACT_COMMAND } from '@/common/constants/editor/contract-command';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { QueueRole } from '@/common/types/model/contracts/queue';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';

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

export type ContractCommandByType = {
  [Command in ContractCommand as Command['type']]: Command;
};

/** What each contract command does to the draft: a command that is not listed does not compile. */
export type ContractApplierTable = {
  [Type in keyof ContractCommandByType]: (
    draft: ContractsFile,
    graph: SchemaGraph,
    command: ContractCommandByType[Type],
  ) => void;
};

/** What a contract command is applied to: the draft of the document and the graph of its schema. */
export interface ContractDraftTarget {
  draft: ContractsFile;
  graph: SchemaGraph;
}

export interface AddContractCommand {
  type: typeof CONTRACT_COMMAND.addContract;
  edgeId: string;
  contract: Contract;
  after?: string;
}

export interface SetContractValueCommand {
  type: typeof CONTRACT_COMMAND.setContractValue;
  edgeId: string;
  contractId: string;
  path: ContractPath;
  /** Of the type of the key at `path`; any other is refused (`invalid_path`). */
  value: unknown;
}

export interface RemoveContractCommand {
  type: typeof CONTRACT_COMMAND.removeContract;
  edgeId: string;
  contractId: string;
}

export interface DuplicateContractCommand {
  type: typeof CONTRACT_COMMAND.duplicateContract;
  edgeId: string;
  contractId: string;
  newId: string;
  titleSuffix: string;
  queueNameSuffix: string;
}

export interface MoveContractCommand {
  type: typeof CONTRACT_COMMAND.moveContract;
  edgeId: string;
  contractId: string;
  to: number;
}

export interface AddContractPartCommand {
  type: typeof CONTRACT_COMMAND.addContractPart;
  edgeId: string;
  contractId: string;
  path: ContractPath;
  part: NewContractPart;
}

export interface RemoveContractPartCommand {
  type: typeof CONTRACT_COMMAND.removeContractPart;
  edgeId: string;
  contractId: string;
  path: ContractPath;
  /** The id of the part, or its place in the list for a repeat of an id. */
  partId: string | number;
}

export interface MoveContractPartCommand {
  type: typeof CONTRACT_COMMAND.moveContractPart;
  edgeId: string;
  contractId: string;
  path: ContractPath;
  partId: string | number;
  to: number;
}

export interface JoinQueueMessageCommand {
  type: typeof CONTRACT_COMMAND.joinQueueMessage;
  edgeId: string;
  contractId: string;
  /** The name or the channel, renamed in the same step; without it the message stays as it is named. */
  path?: ContractPath;
  value?: unknown;
}

export interface AttachQueueMessageCommand {
  type: typeof CONTRACT_COMMAND.attachQueueMessage;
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

/** A value of a contract to be judged: the contract, the path in it and what goes there. */
export interface ContractValueTarget extends ContractAddress {
  path: ContractPath;
  value?: unknown;
}

/** A record of a list of contracts as the lookup reads it, before anything has judged it. */
export interface UncheckedContractHead {
  id?: unknown;
  form?: string;
}
