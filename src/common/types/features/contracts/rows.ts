import type { ContractFlowTag } from '@/common/types/model/contracts/contract-form';
import type { ContractRead } from '@/common/types/model/contracts/contract-read';
import type { ContractDescription } from '@/common/types/model/contracts/description';
import type { QueueCopy, QueueRole } from '@/common/types/model/contracts/queue';
import type { QUEUE_GROUP } from '@/common/constants/features/queue-group';
import type { QUEUE_ROLE } from '@/common/constants/model/queue-role';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { CONTRACT_LIST_KIND } from '@/common/constants/features/contract-list-kind';
import type { EdgeEndInfo } from './slice';

export interface ContractRowStep {
  key: string;
  /** Индексы дорожек строки. */
  from: number;
  to: number;
  /** Подпись над стрелкой (запрос); у стрелки исходов пусто. */
  label: string;
  dashed: boolean;
  stream: boolean;
  /** Роль очереди на стрелке цепочки: к подписи добавляется «публикует» / «читает». */
  role: QueueRole | null;
  tags: readonly ContractFlowTag[];
}

/** What differs between the two arrows of a chain message; both are dashed and have no tags. */
export type ChainArrow = Pick<ContractRowStep, 'key' | 'from' | 'to' | 'label' | 'role'>;

export interface ContractListRow {
  /** Уникален в списке (в цепочке - по связи и контракту публикатора). */
  key: string;
  contractId: string;
  /** Позиция записи в массиве контрактов связи (у цепочки - публикатора). */
  index: number;
  edgeId: string;
  read: ContractRead;
  description: ContractDescription;
  duplicateId: boolean;
  /** FR-61: у связи есть другое сообщение с тем же именем, каналом и направлением. */
  duplicateMessage: boolean;
  /** Имена дорожек строки: две стороны или участник - очередь - участник. */
  lanes: readonly EdgeEndInfo[];
  steps: readonly ContractRowStep[];
  /** Для сообщения очереди: роль на этой связи. */
  role: QueueRole | null;
  /** Цепочка: копия-читатель на другой связи (переход «Открыть на связи», FR-79). `index` - только у повтора id. */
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
  /** Строки в порядке показа. */
  rows: readonly ContractListRow[];
  /** Для цепочки: сообщения с тем же ключом и разным содержимым (FR-81). */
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
  /** Ключи всех строк выборки в порядке показа: положение открытой строки и соседи. */
  keys: readonly string[];
  /** Открытая строка; `undefined`, если её уже нет. */
  row: ContractListRow | undefined;
}

/** Копия-читатель сообщения на другой связи цепочки. */
export type ContractPeerCopy = Pick<QueueCopy, 'edgeId' | 'contractId' | 'index'>;

/** Запись контракта до разбора: id в ней может не быть или быть не строкой. */
export interface UnreadContractRecord {
  id?: unknown;
}

/** Метки исходов после обрезки: показанные и число скрытых. */
export interface TrimmedTags {
  shown: readonly ContractFlowTag[];
  hidden: number;
}

/** Описание записи-публикатора сообщения цепочки и подпись первой стрелки. */
export interface PublisherText {
  description: ContractDescription;
  label: string;
}
