import { createContext, useContext } from 'react';
import type { ContractPath, EdgeEndKey } from '../../model';
import type { ContractWarning } from '../../model/contracts/forms';
import type { Raw } from './edit-support';
import type { SliceEdge } from './slice';
import type { T } from './use-t';

export interface QueueInfo {
  end: EdgeEndKey;
  /** Размер группы сообщения (копии на связях очереди); 1 - сообщение одно. */
  groupSize: number;
  /** Есть другая группа с тем же каналом и именем, но другим содержимым (FR-71). */
  conflict: boolean;
  /** Имя участника связи (не очереди): подпись роли. */
  participant: string;
  /** Только что присоединено к существующему сообщению (FR-71). */
  joined: boolean;
}

/** Команды правки одного контракта; команды уходят в стор через `run` экрана. */
export interface EditCommands {
  set(path: ContractPath, value: unknown): void;
  addPart(path: ContractPath, part: { id: string } & Raw): void;
  removePart(path: ContractPath, partId: string): void;
  movePart(path: ContractPath, partId: string, to: number): void;
  /** Имя или канал сообщения очереди: одна команда, затем проверка совпадения (FR-71, Н-2 B). */
  fixMessage(path: ContractPath, value: string): void;
}

/**
 * Стабильная часть контекста правки: перевод и команды. Ссылка не меняется от нажатия к нажатию - только со сменой
 * контракта, связи или языка, - поэтому ячейки под `memo` не перерисовываются от набора в соседнем поле.
 */
export interface EditCommandsCtx extends EditCommands {
  t: T;
}

/** Данные правки контракта: меняются с каждой правкой, читают их только оболочки полей. */
export interface EditData {
  edge: SliceEdge;
  contractId: string;
  raw: Raw;
  warnings: readonly ContractWarning[];
  /** Ключ пути первого обязательного пустого поля: оно получает фокус при создании. */
  firstKey: string;
  queue: QueueInfo | null;
  /** Сообщение с тем же именем, каналом и направлением уже есть на связи (FR-61). */
  duplicateMessage: boolean;
}

export type EditCtx = EditCommandsCtx & EditData;

export const EditCommandsContext = createContext<EditCommandsCtx | null>(null);
export const EditDataContext = createContext<EditData | null>(null);

export function useEditCommands(): EditCommandsCtx {
  const ctx = useContext(EditCommandsContext);
  if (ctx === null) throw new Error('Поля правки живут внутри EditCommandsContext');
  return ctx;
}

export function useEditData(): EditData {
  const data = useContext(EditDataContext);
  if (data === null) throw new Error('Поля правки живут внутри EditDataContext');
  return data;
}

/** Обе части сразу: для полей, которым нужны и данные, и команды (очередь). */
export function useEdit(): EditCtx {
  return { ...useEditCommands(), ...useEditData() };
}
