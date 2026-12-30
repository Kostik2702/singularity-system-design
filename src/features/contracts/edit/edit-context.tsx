import { createContext, useContext, useRef, useSyncExternalStore } from 'react';
import type {
  ContractEditData,
  ContractEditDataSource,
  ContractEditCommandsContext,
  ContractEditDataStore,
  ContractEditContext,
  ContractEditSliceCache,
} from '@/common/types/features/contracts/edit/edit-context';
import { isSameValue } from '@/features/contracts/same-value';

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
  const context = useContext(EditCommandsContext);

  if (context === null) {
    throw new Error('the edit fields live inside EditCommandsContext');
  }

  return context;
}

function useDataStore(): ContractEditDataStore {
  const store = useContext(EditDataContext);

  if (store === null) {
    throw new Error('the edit fields live inside EditDataContext');
  }

  return store;
}

/** Re-renders on every edit: for fields with shared state (queue). Others use `useEditSelect`. */
export function useEditData(): ContractEditData {
  const store = useDataStore();

  return useSyncExternalStore(store.subscribe, store.get);
}

/**
 * Re-renders only when the selected slice changes by `isSameValue`.
 * The value arrives in the same pass as the edit, so an input keeps its caret position.
 */
export function useEditSelect<Selected>(select: (data: ContractEditData) => Selected): Selected {
  const store = useDataStore();
  const last = useRef<ContractEditSliceCache<Selected> | null>(null);
  const snapshot = (): Selected => {
    const data = store.get();
    const previous = last.current;

    if (previous !== null && previous.data === data && previous.select === select) {
      return previous.value;
    }

    const next = select(data);
    const value = previous !== null && isSameValue(previous.value, next) ? previous.value : next;

    last.current = { data, select, value };

    return value;
  };

  return useSyncExternalStore(store.subscribe, snapshot);
}

/** No subscription, so no re-render: for event handlers. */
export function useEditGet(): () => ContractEditData {
  return useDataStore().get;
}

export function useEdit(): ContractEditContext {
  return { ...useEditCommands(), ...useEditData() };
}
