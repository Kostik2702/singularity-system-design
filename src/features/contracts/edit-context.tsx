import { createContext, useContext, useRef, useSyncExternalStore } from 'react';
import type { ContractPath, EdgeEndKey } from '../../model';
import type { PartAddress } from '../../model/contracts';
import type { ContractWarning } from '../../model/contracts/forms';
import type { Raw } from './edit-support';
import { sameValue } from './same-value';
import type { SliceEdge } from './slice';
import type { T } from './use-t';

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
export interface EditCommands {
  set(path: ContractPath, value: unknown): void;
  addPart(path: ContractPath, part: { id: string } & Raw): void;
  removePart(path: ContractPath, partId: PartAddress): void;
  movePart(path: ContractPath, partId: PartAddress, to: number): void;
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

/** Данные правки контракта: меняются с каждой правкой; поле берёт из них только свой срез (`useEditSelect`). */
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

/** Читающая сторона хранилища данных правки: поля подписываются на свой срез, а не на весь объект (NFR-06). */
export interface EditDataStore {
  get(): EditData;
  subscribe(listener: () => void): () => void;
}

/** Пишущая сторона у хозяина формы: `put` - при отрисовке (читающие в том же проходе видят новое), `notify` - после коммита. */
export interface EditDataSource extends EditDataStore {
  put(data: EditData): void;
  notify(): void;
}

export function createEditDataSource(initial: EditData): EditDataSource {
  let data = initial;
  const listeners = new Set<() => void>();

  return {
    get: () => data,
    put: (next) => {
      data = next;
    },
    notify: () => {
      for (const listener of [...listeners]) {
        listener();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type EditCtx = EditCommandsCtx & EditData;

export const EditCommandsContext = createContext<EditCommandsCtx | null>(null);
export const EditDataContext = createContext<EditDataStore | null>(null);

export function useEditCommands(): EditCommandsCtx {
  const ctx = useContext(EditCommandsContext);

  if (ctx === null) {
    throw new Error('Поля правки живут внутри EditCommandsContext');
  }

  return ctx;
}

function useDataStore(): EditDataStore {
  const store = useContext(EditDataContext);

  if (store === null) {
    throw new Error('Поля правки живут внутри EditDataContext');
  }

  return store;
}

/** Все данные правки: перерисовка на каждую правку. Для полей с общим состоянием (очередь); остальным - `useEditSelect`. */
export function useEditData(): EditData {
  const store = useDataStore();

  return useSyncExternalStore(store.subscribe, store.get);
}

/**
 * Срез данных правки: компонент перерисовывается, только когда срез изменился по содержимому (`sameValue`).
 * Значение приходит в том же проходе, что и правка (поле ввода не теряет положение курсора).
 */
export function useEditSelect<S>(select: (data: EditData) => S): S {
  const store = useDataStore();
  const last = useRef<{ data: EditData; select: typeof select; value: S } | null>(null);
  const snapshot = (): S => {
    const data = store.get();
    const prev = last.current;

    if (prev !== null && prev.data === data && prev.select === select) {
      return prev.value;
    }

    const next = select(data);
    const value = prev !== null && sameValue(prev.value, next) ? prev.value : next;

    last.current = { data, select, value };

    return value;
  };

  return useSyncExternalStore(store.subscribe, snapshot);
}

/** Текущие данные для обработчиков событий: без подписки, перерисовки не вызывает. */
export function useEditGet(): () => EditData {
  return useDataStore().get;
}

/** Обе части сразу: для полей, которым нужны и данные, и команды (очередь). */
export function useEdit(): EditCtx {
  return { ...useEditCommands(), ...useEditData() };
}
