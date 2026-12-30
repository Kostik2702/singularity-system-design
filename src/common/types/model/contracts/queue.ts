import type { RawRecord } from '@/common/types/shared/raw-record';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { QUEUE_ROLE } from '@/common/constants/model/contracts/queue-role';
import type { EdgeContractRef, EdgeEndKey } from './contract';

export type QueueRole = ValueOf<typeof QUEUE_ROLE>;

export interface QueueKey {
  queueId: string;
  channel: string;
  name: string;
}

export interface QueueCopy {
  edgeId: string;
  contractId: string;
  participantId: string;
  role: QueueRole;
  /**
   * The place of the record in the list of its edge, only for a repeat: a record whose id an earlier record of the
   * edge already has. Its id names the earlier one, so this copy is found by the place.
   */
  index?: number;
}

export interface QueueMessageGroup {
  key: QueueKey;
  copies: readonly QueueCopy[];
  /** The copy that the shared content is taken from. */
  sample: EdgeContractRef;
  /** Another group has the same key and other content. */
  hasConflict: boolean;
}

export interface QueueMember {
  edge: SchemaEdge;
  queueEnd: EdgeEndKey;
  raw: RawRecord;
  copy: QueueCopy;
  channel: string;
  name: string;
}

export type QueueBucket = [QueueMember, ...QueueMember[]];
