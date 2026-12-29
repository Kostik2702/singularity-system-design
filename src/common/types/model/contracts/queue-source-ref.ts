import type { EdgeContractRef } from './contract';

/** A message that another one is to take its content from, and the queue that it has to belong to. */
export interface QueueSourceRef extends EdgeContractRef {
  queueId: string;
}
