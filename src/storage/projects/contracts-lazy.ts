import type { ContractsModule } from '@/common/types/storage/contracts-lazy';
import type {
  loadContracts as load,
  saveContracts as save,
  setAsideContracts as setAside,
} from './contracts';

/**
 * Reading and writing a contracts file, behind `import()` (NFR-07): the barrel of the storage must not import
 * `./contracts` statically, or its code would be part of the first load. All callers of the barrel come here,
 * the editor session included. Only the calls made before the code is loaded wait for it.
 */

let loaded: ContractsModule | null = null;
let loading: Promise<ContractsModule> | null = null;

/** The calls that wait share one promise, so they run in the order they were made. A failure is not kept. */
function loadCode(): Promise<ContractsModule> {
  loading ??= import('./contracts').then(
    (module) => {
      loaded = module;

      return module;
    },
    (error: unknown) => {
      loading = null;

      throw error;
    },
  );

  return loading;
}

/**
 * Once the code is loaded this is a plain call. An `import()` of a loaded module is still a task of its own in
 * the browser, and a frame fits between the click that asks for an export and its result (SSD-915).
 */
function withContracts<T>(run: (module: ContractsModule) => Promise<T>): Promise<T> {
  return loaded ? run(loaded) : loadCode().then(run);
}

export function loadContracts(...args: Parameters<typeof load>): ReturnType<typeof load> {
  return withContracts((module) => module.loadContracts(...args));
}

export function saveContracts(...args: Parameters<typeof save>): ReturnType<typeof save> {
  return withContracts((module) => module.saveContracts(...args));
}

export function setAsideContracts(
  ...args: Parameters<typeof setAside>
): ReturnType<typeof setAside> {
  return withContracts((module) => module.setAsideContracts(...args));
}
