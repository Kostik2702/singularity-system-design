import type { Draft } from 'immer';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { Contract, EdgeContractRef } from './contract';
import type { ContractPartAddress, ContractPath } from './contract-path';
import type { ContractsFile } from './contracts-file';
import type { QueueRole } from './queue';

export type ContractsDraft = Draft<ContractsFile>;

export type RawContainer = RawRecord | unknown[];

export interface ParentLink {
  container: RawContainer;
  key: string | number;
}

export interface FoundPart {
  list: unknown[];
  index: number;
  raw: RawRecord;
  link: ParentLink;
}

export type PathWalk = FoundPathWalk | MissingPathWalk;

export interface FoundPathWalk {
  found: true;
  node: unknown;
  link: ParentLink;
}

export interface MissingPathWalk {
  found: false;
  holder: RawRecord;
  creates: [string, ...string[]];
}

/** Where a part operation writes: the list at the end of the path of one contract. */
export type PartListTarget = ExistingPartList | MissingPartList;

export type ExistingPartList = Pick<FoundPart, 'list'>;

export type MissingPartList = Pick<MissingPathWalk, 'holder' | 'creates'>;

/** The list of the copy that is edited and the lists of every copy of its group. */
export interface PartListTargets {
  own: PartListTarget;
  targets: PartListTarget[];
}

export interface AddContractArgs {
  edgeId: string;
  contract: Contract;
  after?: string;
}

export interface SetContractValueArgs extends EdgeContractRef {
  path: ContractPath;
  value: unknown;
}

export interface DuplicateContractArgs extends EdgeContractRef {
  newId: string;
  titleSuffix: string;
  queueNameSuffix: string;
}

export interface MoveContractArgs extends EdgeContractRef {
  to: number;
}

/** A list of parts of one contract. */
export interface ContractPartListArgs extends EdgeContractRef {
  path: ContractPath;
}

export interface AddContractPartArgs extends ContractPartListArgs {
  part: AddedContractPart;
}

/** A part to be added to a list of a contract; its other keys depend on the list. */
export interface AddedContractPart {
  id: string;
}

export interface RemoveContractPartArgs extends ContractPartListArgs {
  partId: ContractPartAddress;
}

export interface MoveContractPartArgs extends RemoveContractPartArgs {
  to: number;
}

export interface JoinQueueMessageArgs extends EdgeContractRef {
  path?: ContractPath;
  value?: unknown;
}

export interface AttachQueueMessageArgs {
  edgeId: string;
  newId: string;
  source: EdgeContractRef;
  role: QueueRole;
}

export type ReverseEdgeContractsArgs = Pick<EdgeContractRef, 'edgeId'>;
