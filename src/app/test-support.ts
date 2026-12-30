import type { UnsavedWork } from '@/common/types/features/app-context/app-context';

export function makeUnsavedWork(overrides: Partial<UnsavedWork> = {}): UnsavedWork {
  return {
    hasUnsavedChanges: () => false,
    lastError: () => null,
    flush: async () => {},
    save: async () => {},
    freeze: () => {},
    unfreeze: () => {},
    ...overrides,
  };
}

export function createGate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });

  return { opened, open };
}
