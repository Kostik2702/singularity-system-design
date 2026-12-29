import type { EdgeEndKey } from '@/common/types/model/contracts/contract';
import type { QueueMessageGroup } from '@/common/types/model/contracts/queue';
import type { ContractSelection, SchemaGraph } from '@/common/types/model/contracts/selection';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';

export interface EdgeEndInfo {
  id: string;
  name: string;
  type: string;
}

export interface SliceEdge {
  id: string;
  type: string;
  name: string;
  from: EdgeEndInfo;
  to: EdgeEndInfo;
  queueEnd: EdgeEndKey | null;
  /** `null` until the document is `ready`. */
  contracts: readonly unknown[] | null;
}

export interface SliceQueue {
  id: string;
  name: string;
  groups: readonly QueueMessageGroup[] | null;
}

/**
 * Ends and type are there in any phase, contracts and queue groups only when `ready`, else null.
 * `graph` (store arrays, not copies) is where the queue and a chain's participants are found.
 */
export interface ContractsSlice {
  selection: ContractSelection;
  edges: readonly SliceEdge[];
  queue: SliceQueue | null;
  graph: SchemaGraph;
}

export type ContractsPhaseKind = ValueOf<typeof CONTRACTS_PHASE>;

export interface ContractsSliceCache {
  nodes: SchemaGraph['nodes'];
  edges: SchemaGraph['edges'];
  phase: unknown;
  slice: ContractsSlice;
}
