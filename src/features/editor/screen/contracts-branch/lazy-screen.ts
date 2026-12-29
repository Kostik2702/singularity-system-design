import { lazy } from 'react';

// The one place where the editor takes the contracts feature: by `import()` only, to keep it out of
// the first load.
export const ContractsScreen = lazy(() =>
  import('@/features/contracts').then((module) => ({ default: module.ContractsScreen })),
);
