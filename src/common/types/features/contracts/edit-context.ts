import type { NewContractPart } from '@/common/types/editor/contract-commands';
import type { EdgeEndKey } from '@/common/types/model/contracts/contract';
import type { ContractWarning } from '@/common/types/model/contracts/contract-form';
import type {
  ContractPath,
  ContractPartAddress,
} from '@/common/types/model/contracts/contract-path';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { SliceEdge } from './slice';
import type { Translate } from './translate';

export interface QueueInfo {
  end: EdgeEndKey;
  /** Число связей очереди, на которых лежит сообщение (FR-70); 1 - связь одна, копий на ней может быть несколько. */
  groupSize: number;
  /** Есть другая группа с тем же каналом и именем, но другим содержимым (FR-71). */
  conflict: boolean;
  /** Имя участника связи (не очереди): подпись роли. */
  participant: string;
  /** Только что присоединено к существующему сообщению (FR-71). */
  joined: boolean;
}

/** Команды правки одного контракта; команды уходят в стор через `run` экрана. */
export interface ContractEditCommands {
  set(path: ContractPath, value: unknown): void;
  addPart(path: ContractPath, part: NewContractPart & RawRecord): void;
  removePart(path: ContractPath, partId: ContractPartAddress): void;
  movePart(path: ContractPath, partId: ContractPartAddress, to: number): void;
  /** Имя или канал сообщения очереди: одна команда, затем проверка совпадения (FR-71, Н-2 B). */
  fixMessage(path: ContractPath, value: string): void;
}

/**
 * Стабильная часть контекста правки: перевод и команды. Ссылка не меняется от нажатия к нажатию - только со сменой
 * контракта, связи или языка, - поэтому ячейки под `memo` не перерисовываются от набора в соседнем поле.
 */
export interface ContractEditCommandsContext extends ContractEditCommands {
  t: Translate;
}

/** Данные правки контракта: меняются с каждой правкой; поле берёт из них только свой срез (`useEditSelect`). */
export interface ContractEditData {
  edge: SliceEdge;
  contractId: string;
  raw: RawRecord;
  warnings: readonly ContractWarning[];
  /** Ключ пути первого обязательного пустого поля: оно получает фокус при создании. */
  firstKey: string;
  queue: QueueInfo | null;
  /** Сообщение с тем же именем, каналом и направлением уже есть на связи (FR-61). */
  duplicateMessage: boolean;
}

/** Читающая сторона хранилища данных правки: поля подписываются на свой срез, а не на весь объект (NFR-06). */
export interface ContractEditDataStore {
  get(): ContractEditData;
  subscribe(listener: () => void): () => void;
}

/** Пишущая сторона у хозяина формы: `put` - при отрисовке (читающие в том же проходе видят новое), `notify` - после коммита. */
export interface ContractEditDataSource extends ContractEditDataStore {
  put(data: ContractEditData): void;
  notify(): void;
}

export type ContractEditContext = ContractEditCommandsContext & ContractEditData;

/** Последний взятый полем срез данных правки. */
export interface ContractEditSliceCache<S> {
  data: ContractEditData;
  select: (data: ContractEditData) => S;
  value: S;
}
