import type { ContractFlowTag } from '@/common/types/model/contracts/contract-form';
import type { ContractRead } from '@/common/types/model/contracts/contract-read';
import type { ContractDescription } from '@/common/types/model/contracts/description';
import type { QueueCopy, QueueRole } from '@/common/types/model/contracts/queue';
import type { QUEUE_GROUP } from '@/common/constants/features/contracts/queue-group';
import type { QUEUE_ROLE } from '@/common/constants/model/contracts/queue-role';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { CONTRACT_LIST_KIND } from '@/common/constants/features/contracts/contract-list-kind';
import type { EdgeEndInfo } from './slice';

export interface ContractRowStep {
  key: string;
  /** Lane indexes of the row. */
  from: number;
  to: number;
  /** Above the request arrow; empty on outcome arrows. */
  label: string;
  isDashed: boolean;
  isStream: boolean;
  /** On a chain arrow: "publishes" or "reads" is added to the label. */
  role: QueueRole | null;
  tags: readonly ContractFlowTag[];
}

/** What differs between the two arrows of a chain message; both are dashed and have no tags. */
export type ChainArrow = Pick<ContractRowStep, 'key' | 'from' | 'to' | 'label' | 'role'>;

export interface ContractListRow {
  /** Unique in the list; in a chain, by the connection and contract of the publisher. */
  key: string;
  contractId: string;
  /** Index in the contracts array of the connection; in a chain, of the publisher's. */
  index: number;
  edgeId: string;
  read: ContractRead;
  description: ContractDescription;
  hasDuplicateId: boolean;
  /** The connection has another message with the same name, channel and direction. */
  isDuplicateMessage: boolean;
  /** The two sides, or participant, queue, participant. */
  lanes: readonly EdgeEndInfo[];
  steps: readonly ContractRowStep[];
  /** The role on this connection, for a queue message. */
  role: QueueRole | null;
  /**
   * A chain: the reading copy on the other connection, for "Open on connection". `index` only for a
   * repeated id.
   */
  peer: ContractPeerCopy | null;
}

export type ContractGroupKey =
  | typeof QUEUE_GROUP.all
  | typeof QUEUE_ROLE.publishes
  | typeof QUEUE_ROLE.reads
  | typeof QUEUE_GROUP.other;

export interface ContractListGroup {
  key: ContractGroupKey;
  rows: readonly ContractListRow[];
}

export interface ContractListModel {
  kind: ValueOf<typeof CONTRACT_LIST_KIND>;
  lanes: readonly EdgeEndInfo[];
  groups: readonly ContractListGroup[];
  /** In display order. */
  rows: readonly ContractListRow[];
  /** For a chain: messages with the same key and different content. */
  conflicts: number;
}

export interface EdgeContractRecord {
  read: ContractRead;
  index: number;
  key: string;
  contractId: string;
  role: QueueRole | null;
}

export interface ContractDetailModel {
  kind: ContractListModel['kind'];
  /**
   * All rows of the selection in display order: they give the position of the open row and its
   * neighbours.
   */
  keys: readonly string[];
  /** The open row; `undefined` if it is gone. */
  row: ContractListRow | undefined;
}

export type ContractPeerCopy = Pick<QueueCopy, 'edgeId' | 'contractId' | 'index'>;

/** A record before parsing: its id may be missing or not a string. */
export interface UnreadContractRecord {
  id?: unknown;
}

export interface TrimmedTags {
  shown: readonly ContractFlowTag[];
  hidden: number;
}

export interface PublisherText {
  description: ContractDescription;
  label: string;
}
