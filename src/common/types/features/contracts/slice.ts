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
  /** Записи связи из документа контрактов; `null`, пока документ не в фазе ready. */
  contracts: readonly unknown[] | null;
}

export interface SliceQueue {
  id: string;
  name: string;
  groups: readonly QueueMessageGroup[] | null;
}

/**
 * Срез выборки, который вид читает из стора (архитектура 2.2, 7.6): концы и тип связи - в любой фазе,
 * контракты и группы очереди - только при ready, иначе null (4.3, К-10). `graph` - узлы и связи схемы
 * (ссылки на массивы стора, не копии): по ним модель находит очередь и участников цепочки.
 */
export interface ContractsSlice {
  selection: ContractSelection;
  edges: readonly SliceEdge[];
  queue: SliceQueue | null;
  graph: SchemaGraph;
}

export type ContractsPhaseKind = ValueOf<typeof CONTRACTS_PHASE>;

/** Последний построенный срез и части стора, из которых он построен. */
export interface ContractsSliceCache {
  nodes: SchemaGraph['nodes'];
  edges: SchemaGraph['edges'];
  phase: unknown;
  slice: ContractsSlice;
}
