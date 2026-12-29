import type { RawRecord } from '../../shared/raw-record';
import type { SchemaEdge } from '../schema/schema';
import type { EdgeContractRef, EdgeEndKey } from './contract';
import type { ValueOf } from '../../shared/value-of';
import type { QUEUE_ROLE } from '../../../constants/model/queue-role';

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
  /** Копия-представитель: общее содержимое берётся из неё. */
  sample: EdgeContractRef;
  /** Есть группа с тем же ключом и другим содержимым (FR-71). */
  conflict: boolean;
}

export interface QueueMember {
  edge: SchemaEdge;
  queueEnd: EdgeEndKey;
  raw: RawRecord;
  copy: QueueCopy;
  channel: string;
  name: string;
}

/** The members that fall under one key; there is no empty bucket. */
export type QueueBucket = [QueueMember, ...QueueMember[]];
