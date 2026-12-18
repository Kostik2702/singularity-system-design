import type {
  loadContracts as load,
  saveContracts as save,
  setAsideContracts as setAside,
} from './contracts';

/**
 * Reading and writing a contracts file, behind `import()` (NFR-07): the barrel of the storage must not import
 * `./contracts` statically, or its code would be part of the first load. The editor session imports
 * `./contracts` itself, from the chunk of the contracts view; these are for the other callers of the barrel.
 */
export const loadContracts = (...args: Parameters<typeof load>): ReturnType<typeof load> =>
  import('./contracts').then((module) => module.loadContracts(...args));

export const saveContracts = (...args: Parameters<typeof save>): ReturnType<typeof save> =>
  import('./contracts').then((module) => module.saveContracts(...args));

export const setAsideContracts = (
  ...args: Parameters<typeof setAside>
): ReturnType<typeof setAside> =>
  import('./contracts').then((module) => module.setAsideContracts(...args));
