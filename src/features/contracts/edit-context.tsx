import { createContext, useContext, useRef, useSyncExternalStore } from 'react';
import type {
  ContractEditData,
  ContractEditDataSource,
  ContractEditCommandsContext,
  ContractEditDataStore,
  ContractEditContext,
} from '../../common/types/features/contracts/edit-context';
import { sameValue } from './same-value';

export function createEditDataSource(initial: ContractEditData): ContractEditDataSource {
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

export const EditCommandsContext = createContext<ContractEditCommandsContext | null>(null);
export const EditDataContext = createContext<ContractEditDataStore | null>(null);

export function useEditCommands(): ContractEditCommandsContext {
  const ctx = useContext(EditCommandsContext);

  if (ctx === null) {
    throw new Error('Поля правки живут внутри EditCommandsContext');
  }

  return ctx;
}

function useDataStore(): ContractEditDataStore {
  const store = useContext(EditDataContext);

  if (store === null) {
    throw new Error('Поля правки живут внутри EditDataContext');
  }

  return store;
}

/** Все данные правки: перерисовка на каждую правку. Для полей с общим состоянием (очередь); остальным - `useEditSelect`. */
export function useEditData(): ContractEditData {
  const store = useDataStore();

  return useSyncExternalStore(store.subscribe, store.get);
}

/**
 * Срез данных правки: компонент перерисовывается, только когда срез изменился по содержимому (`sameValue`).
 * Значение приходит в том же проходе, что и правка (поле ввода не теряет положение курсора).
 */
export function useEditSelect<S>(select: (data: ContractEditData) => S): S {
  const store = useDataStore();
  const last = useRef<{ data: ContractEditData; select: typeof select; value: S } | null>(null);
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
export function useEditGet(): () => ContractEditData {
  return useDataStore().get;
}

/** Обе части сразу: для полей, которым нужны и данные, и команды (очередь). */
export function useEdit(): ContractEditContext {
  return { ...useEditCommands(), ...useEditData() };
}
