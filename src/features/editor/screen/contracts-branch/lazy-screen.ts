import { lazy } from 'react';

// The one place where the editor takes the contracts feature: by `import()` only (FR-125, NFR-07).
export const ContractsScreen = lazy(() =>
  import('@/features/contracts').then((module) => ({ default: module.ContractsScreen })),
);
