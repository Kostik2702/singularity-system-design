import { lazy } from 'react';

// The code of the contracts view (frame, strings, view itself) is loaded at the first entry (FR-125).
export const ContractsBranch = lazy(() =>
  import('@/features/editor/screen/contracts-branch').then((module) => ({
    default: module.ContractsBranch,
  })),
);
