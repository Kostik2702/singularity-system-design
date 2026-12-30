import { lazy } from 'react';

// The code of the contracts view (frame, strings, view) is loaded at the first entry.
export const ContractsBranch = lazy(() =>
  import('@/features/editor/screen/contracts-branch').then((module) => ({
    default: module.ContractsBranch,
  })),
);
